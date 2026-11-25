// Tax rates and invoice series of the company (DIRECTRICES 9.1, 9.2): their shapes and rules,
// shared by the server (the `core.settings` model validates every write with them) and by the
// Settings pages in the browser. The database checks the same shapes (app.valid_tax_rates,
// app.valid_invoice_series). Problems are i18n keys with the path of the value they concern.
//
// Zod Mini: this module ships to the browser (see core/lib/zod.ts).
import "@/core/lib/zod";
import * as z from "zod/mini";

import type { FieldIssue } from "../records/adapter";

export const MAX_TAX_RATES = 20;
export const MAX_INVOICE_SERIES = 20;
export const LABEL_MAX_LENGTH = 80;
/** Languages per label (mirrored by app.valid_label). */
export const LABEL_MAX_LANGUAGES = 10;
export const PREFIX_MAX_LENGTH = 24;

/** A label as text per language (2-letter codes), like custom field labels (DIRECTRICES 11.4). */
export type TextByLanguage = Readonly<Record<string, string>>;

export interface TaxRate {
  readonly id: string;
  readonly label: TextByLanguage;
  /** Basis points: 2100 = 21 %. */
  readonly rate_bp: number;
  readonly default: boolean;
}

export interface InvoiceSeries {
  /** "F": the series' code, unique. */
  readonly code: string;
  /** "F{YYYY}-": text before the number; {YYYY} and {YY} become the year. */
  readonly prefix: string;
  /** Digits of the number: 4 → 0001. */
  readonly padding: number;
  /** A series of rectifying invoices (DIRECTRICES 9.2). */
  readonly rectifying: boolean;
  readonly active: boolean;
  /** Next number per year, kept by invoicing (stage 6); never set from Settings. */
  readonly next_number: Readonly<Record<string, number>>;
}

export type RuleCheck<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] };

const rateIdPattern = /^[a-z0-9_-]{1,40}$/;
const languagePattern = /^[a-z]{2}$/;
const codePattern = /^[A-Z][A-Z0-9]{0,3}$/;
const prefixPattern = /^(?:[A-Z0-9/-]|\{YYYY\}|\{YY\}){0,12}$/;
const yearPattern = /^\d{4}$/;

const issue = (field: string, key: string, params?: FieldIssue["params"]): FieldIssue => ({
  field,
  messageKey: `settings.errors.${key}`,
  ...(params ? { params } : {}),
});

const labelSchema = z.record(z.string().check(z.regex(languagePattern)), z.string());

const taxRateSchema = z.object({
  id: z.string().check(z.regex(rateIdPattern)),
  label: labelSchema,
  rate_bp: z.number(),
  default: z.boolean(),
});

const seriesSchema = z.object({
  code: z.string(),
  prefix: z.string(),
  padding: z.number(),
  rectifying: z.boolean(),
  active: z.boolean(),
  next_number: z.optional(z.record(z.string(), z.number())),
});

/** A label without empty languages, trimmed; null when no language has text. */
function cleanLabel(label: Readonly<Record<string, string>>): Record<string, string> | null {
  const entries = Object.entries(label)
    .map(([language, text]) => [language, text.trim()] as const)
    .filter(([, text]) => text !== "");
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

/** Checks a list of tax rates: 1–20, unique ids, a label, 0–100 % in basis points, one default. */
export function checkTaxRates(value: unknown): RuleCheck<TaxRate[]> {
  const parsed = z.safeParse(z.array(taxRateSchema), value);
  if (!parsed.success) return { ok: false, issues: [issue("tax_rates", "invalid")] };
  const rates = parsed.data;
  const issues: FieldIssue[] = [];
  if (rates.length === 0) issues.push(issue("tax_rates", "taxRatesEmpty"));
  if (rates.length > MAX_TAX_RATES) {
    issues.push(issue("tax_rates", "taxRatesTooMany", { max: MAX_TAX_RATES }));
  }
  const clean: TaxRate[] = [];
  const ids = new Set<string>();
  rates.forEach((rate, index) => {
    const at = (field: string) => `tax_rates.${index}.${field}`;
    if (ids.has(rate.id)) issues.push(issue(at("id"), "duplicateId"));
    ids.add(rate.id);
    const label = cleanLabel(rate.label);
    if (!label) issues.push(issue(at("label"), "labelRequired"));
    else if (Object.keys(label).length > LABEL_MAX_LANGUAGES) {
      issues.push(issue(at("label"), "labelTooManyLanguages", { max: LABEL_MAX_LANGUAGES }));
    } else if (Object.values(label).some((text) => text.length > LABEL_MAX_LENGTH)) {
      issues.push(issue(at("label"), "labelTooLong", { max: LABEL_MAX_LENGTH }));
    }
    if (!Number.isInteger(rate.rate_bp) || rate.rate_bp < 0 || rate.rate_bp > 10_000) {
      issues.push(issue(at("rate_bp"), "rateOutOfRange"));
    }
    clean.push({ id: rate.id, label: label ?? {}, rate_bp: rate.rate_bp, default: rate.default });
  });
  if (rates.length > 0 && rates.filter((rate) => rate.default).length !== 1) {
    issues.push(issue("tax_rates", "oneDefaultRate"));
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: clean };
}

/**
 * Checks a list of invoice series: 1–20, codes unique (1–4 capitals and digits), a prefix of
 * capitals, digits, "-", "/" and the {YYYY} / {YY} year tokens, padding 1–8, and at least one
 * active ordinary (non-rectifying) series. `next_number` keeps its shape: {"<year>": n ≥ 1}.
 */
export function checkInvoiceSeries(value: unknown): RuleCheck<InvoiceSeries[]> {
  const parsed = z.safeParse(z.array(seriesSchema), value);
  if (!parsed.success) return { ok: false, issues: [issue("invoice_series", "invalid")] };
  const list = parsed.data;
  const issues: FieldIssue[] = [];
  if (list.length === 0) issues.push(issue("invoice_series", "seriesEmpty"));
  if (list.length > MAX_INVOICE_SERIES) {
    issues.push(issue("invoice_series", "seriesTooMany", { max: MAX_INVOICE_SERIES }));
  }
  const codes = new Set<string>();
  const clean: InvoiceSeries[] = list.map((series, index) => {
    const at = (field: string) => `invoice_series.${index}.${field}`;
    const code = series.code.trim().toUpperCase();
    const prefix = series.prefix.trim();
    if (!codePattern.test(code)) issues.push(issue(at("code"), "codeInvalid"));
    else if (codes.has(code)) issues.push(issue(at("code"), "codeTaken"));
    codes.add(code);
    if (!prefixPattern.test(prefix) || prefix.length > PREFIX_MAX_LENGTH) {
      issues.push(issue(at("prefix"), "prefixInvalid"));
    }
    if (!Number.isInteger(series.padding) || series.padding < 1 || series.padding > 8) {
      issues.push(issue(at("padding"), "paddingOutOfRange", { min: 1, max: 8 }));
    }
    const counters = series.next_number ?? {};
    const countersValid = Object.entries(counters).every(
      ([year, next]) => yearPattern.test(year) && Number.isInteger(next) && next >= 1,
    );
    if (!countersValid) issues.push(issue(at("next_number"), "invalid"));
    return {
      code,
      prefix,
      padding: series.padding,
      rectifying: series.rectifying,
      active: series.active,
      next_number: counters,
    };
  });
  if (list.length > 0 && !clean.some((series) => series.active && !series.rectifying)) {
    issues.push(issue("invoice_series", "seriesNoActive"));
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: clean };
}

/**
 * Invoice counters (`next_number`) never change through Settings or any generic write: only
 * invoicing moves them (stage 6), and a raised counter would leave a gap in the numbering (9.2).
 * Compared with the stored series (`current`, none for a new record): every series keeps its
 * counters exactly, a new series starts without any, and a series that has numbered invoices
 * stays (deactivate it instead).
 */
export function checkCountersKept(next: readonly InvoiceSeries[], current: unknown): FieldIssue[] {
  const stored = new Map(
    (Array.isArray(current) ? (current as InvoiceSeries[]) : []).map((item) => [item.code, item]),
  );
  const issues: FieldIssue[] = [];
  next.forEach((series, index) => {
    const kept = stored.get(series.code)?.next_number ?? {};
    if (!sameCounters(series.next_number, kept)) {
      issues.push(issue(`invoice_series.${index}.next_number`, "countersFixed"));
    }
  });
  for (const series of stored.values()) {
    const numbered = Object.keys(series.next_number ?? {}).length > 0;
    if (numbered && !next.some((item) => item.code === series.code)) {
      issues.push(issue("invoice_series", "seriesNumbered", { code: series.code }));
    }
  }
  return issues;
}

function sameCounters(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => a[key] === b[key]);
}

/** The counters of every series, by code: what a page saw when it loaded the series. */
export type SeriesCounters = Readonly<Record<string, Readonly<Record<string, number>>>>;

export function seriesCountersOf(series: readonly InvoiceSeries[]): SeriesCounters {
  return Object.fromEntries(series.map((item) => [item.code, item.next_number]));
}

/** Whether two counter snapshots name the same series with the same counters. */
export function sameSeriesCounters(a: SeriesCounters, b: SeriesCounters): boolean {
  const codes = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...codes].every((code) => {
    const left = a[code];
    const right = b[code];
    return left !== undefined && right !== undefined && sameCounters(left, right);
  });
}

/** The number a series gives `number` in `year`: F{YYYY}- with padding 4 → "F2026-0001". */
export function formatInvoiceNumber(
  series: Pick<InvoiceSeries, "prefix" | "padding">,
  year: number,
  number: number,
): string {
  const prefix = series.prefix
    .replaceAll("{YYYY}", String(year).padStart(4, "0"))
    .replaceAll("{YY}", String(year % 100).padStart(2, "0"));
  return `${prefix}${String(number).padStart(series.padding, "0")}`;
}

/** Percentage of a rate in basis points: 2100 → 21. */
export function percentOf(rateBp: number): number {
  return rateBp / 100;
}

/** Basis points of a percentage typed by a person: 21 → 2100, 5.5 → 550; null if not exact. */
export function basisPointsOf(percent: number): number | null {
  const bp = Math.round(percent * 100);
  return Number.isFinite(percent) && Math.abs(bp - percent * 100) < 1e-6 ? bp : null;
}
