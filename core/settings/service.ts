// Company settings (DIRECTRICES 1.9, 3.6, 9.1, 9.2): read the single row as the actor (every
// signed-in person may), and the writes of the Taxes and Invoice series pages. Every write goes
// through the record service — one operation, audited, undoable — after an early check of the
// `settings` capability; RLS checks it again with write on `core.settings`.
import "server-only";

import { z } from "zod";

import { withActor, type Actor } from "../db";
import type { Engine } from "../engine";
import { isLocale, type Locale } from "../i18n/config";
import { can, requirePermission } from "../permissions/can";
import { RecordError } from "../records/errors";
import type { SaveResult } from "../records/service";

import { SETTINGS_SUBJECT } from "./model";
import {
  checkInvoiceSeries,
  sameSeriesCounters,
  seriesCountersOf,
  type InvoiceSeries,
  type SeriesCounters,
  type TaxRate,
} from "./rules";

export interface CompanySettings {
  readonly id: string;
  readonly companyName: string;
  readonly currency: string;
  readonly defaultLanguage: Locale;
  readonly logoPath: string | null;
  readonly taxRates: readonly TaxRate[];
  readonly invoiceSeries: readonly InvoiceSeries[];
}

interface SettingsRow {
  id: string;
  company_name: string;
  currency: string;
  default_language: string;
  logo_path: string | null;
  tax_rates: TaxRate[];
  invoice_series: InvoiceSeries[];
}

/** The settings row as `actor` sees it (every signed-in person reads it). */
export async function readSettings(actor: Actor): Promise<CompanySettings> {
  const [row] = await withActor(
    actor,
    (tx) => tx<SettingsRow[]>`
      select id, company_name, currency, default_language, logo_path, tax_rates, invoice_series
      from app.core_settings
      where singleton
    `,
  );
  // The migration creates the row; without it the database is not migrated.
  if (!row) throw new RecordError("not_found", { subject: SETTINGS_SUBJECT });
  return {
    id: row.id,
    companyName: row.company_name,
    currency: row.currency,
    defaultLanguage: isLocale(row.default_language) ? row.default_language : "es",
    logoPath: row.logo_path,
    taxRates: row.tax_rates,
    invoiceSeries: row.invoice_series,
  };
}

/** May `actor` change Settings (the `settings` capability and write on `core.settings`)? */
export async function canChangeSettings(actor: Actor): Promise<boolean> {
  const [capability, model] = await Promise.all([
    can(actor, "settings", "write"),
    can(actor, SETTINGS_SUBJECT, "write"),
  ]);
  return capability && model;
}

/** Throws PermissionError unless `actor` may change Settings (capability and model write). */
export async function requireSettingsWrite(actor: Actor): Promise<void> {
  await requirePermission(actor, "settings", "write");
  await requirePermission(actor, SETTINGS_SUBJECT, "write");
}

/** Saves the whole list of tax rates (validated by the model: core/settings/rules.ts). */
export async function saveTaxRates(
  engine: Engine,
  actor: Actor,
  rates: unknown,
): Promise<SaveResult> {
  await requireSettingsWrite(actor);
  const { id } = await readSettings(actor);
  return engine.records.save(actor, SETTINGS_SUBJECT, { id, values: { tax_rates: rates } });
}

/** The i18n key of a save refused because the series changed since the page loaded them. */
export const SERIES_RELOADED_KEY = "settings.errors.seriesReloaded";

const countersSchema = z.record(
  z.string().max(4),
  z.record(z.string().max(4), z.number().int().positive()),
);

function seriesReloaded(): RecordError {
  return new RecordError(
    "invalid",
    { subject: SETTINGS_SUBJECT },
    { issues: [{ field: "invoice_series", messageKey: SERIES_RELOADED_KEY }] },
  );
}

/** A refusal of the counter rules: a counter moved between our read and our write. */
function isCounterRefusal(error: unknown): boolean {
  return (
    error instanceof RecordError &&
    error.issues.some(
      (issue) =>
        issue.messageKey === "settings.errors.countersFixed" ||
        issue.messageKey === "settings.errors.seriesCounters",
    )
  );
}

/**
 * Saves the whole list of invoice series. Counters (`next_number`) are never taken from the
 * input: each series keeps its current ones (invoicing moves them, stage 6), and a series that
 * has numbered invoices cannot be removed — deactivate it instead (DIRECTRICES 9.2). `loaded`
 * is the counters the page showed (seriesCountersOf): when invoicing numbered something since,
 * the page's view of which series are numbered is stale, and the save is refused with
 * SERIES_RELOADED_KEY, so the page reloads the series instead of failing on counters the person
 * never touched.
 */
export async function saveInvoiceSeries(
  engine: Engine,
  actor: Actor,
  series: unknown,
  loaded?: unknown,
): Promise<SaveResult> {
  await requireSettingsWrite(actor);
  const check = checkInvoiceSeries(series);
  if (!check.ok) {
    throw new RecordError("invalid", { subject: SETTINGS_SUBJECT }, { issues: check.issues });
  }
  const seen = loaded === undefined ? null : countersSchema.safeParse(loaded);
  if (seen && !seen.success) throw seriesReloaded();
  const current = await readSettings(actor);
  const stored: SeriesCounters = seriesCountersOf(current.invoiceSeries);
  if (seen && !sameSeriesCounters(seen.data, stored)) throw seriesReloaded();
  // Each series keeps its own counters; the model refuses any change to them and the removal of
  // a numbered series (core/settings/rules.ts checkCountersKept).
  const merged = check.value.map((item) => ({ ...item, next_number: stored[item.code] ?? {} }));
  try {
    return await engine.records.save(actor, SETTINGS_SUBJECT, {
      id: current.id,
      values: { invoice_series: merged },
    });
  } catch (error) {
    // Counters moved between the read above and the write: the same stale view.
    if (seen && isCounterRefusal(error)) throw seriesReloaded();
    throw error;
  }
}
