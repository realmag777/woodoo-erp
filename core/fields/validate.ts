// Value validation per field type (DIRECTRICES 2.5, 11.3): one Zod schema builder for built-in
// and custom fields, used by the server (record service, every write) and by the browser (form
// fields on blur). Issue messages are keys of the `validation` namespace; their parameters come
// from the field definition (fieldIssue), so a message can say "at most 120 characters".
//
// Zod Mini: this module ships to the browser (see core/lib/zod.ts).
import "@/core/lib/zod";
import * as z from "zod/mini";

import { isSpanishTaxId, normalizeTaxId } from "./tax-id";
import type { FieldDef } from "./types";

/** The validation keys this module emits (all in messages/*.json → validation). */
export const validationKeys = [
  "required",
  "tooShort",
  "tooLong",
  "tooSmall",
  "tooBig",
  "invalidNumber",
  "tooManyDecimals",
  "invalidEmail",
  "invalidPhone",
  "invalidTaxId",
  "invalidDate",
  "invalidDateTime",
  "invalidChoice",
  "tooManyItems",
  "invalid",
] as const;
export type ValidationKey = (typeof validationKeys)[number];

/** What validation needs of a field: its definition and key. */
export type ValueField = FieldDef & { readonly key: string };

/** Default maximum lengths of text types. */
export const textLimits = { text: 200, longtext: 10_000, email: 254, phone: 40 } as const;
export const TAG_MAX_LENGTH = 40;
export const TAGS_MAX_ITEMS = 20;
const NUMBER_PRECISION = 12;
const NUMBER_SCALE = 2;

const phonePattern = /^\+?[0-9 ().-]{3,40}$/;
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

const issue = (key: ValidationKey) => ({ error: key });

function decimals(value: number): number {
  if (Number.isInteger(value)) return 0;
  const text = String(value);
  const exponent = /e-(\d+)$/.exec(text);
  if (exponent) return Number(exponent[1]);
  return text.split(".")[1]?.length ?? 0;
}

export function isCalendarDate(value: string): boolean {
  const match = datePattern.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function boundChecks(field: { min?: number; max?: number }) {
  return [
    ...(field.min !== undefined ? [z.gte(field.min, issue("tooSmall"))] : []),
    ...(field.max !== undefined ? [z.lte(field.max, issue("tooBig"))] : []),
  ];
}

function unique(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

/** The schema of a present (non-empty) value of `field`. */
function presentSchema(field: ValueField): z.ZodMiniType {
  switch (field.type) {
    case "text":
    case "longtext":
    case "email":
    case "phone": {
      const max = field.max ?? textLimits[field.type];
      const checks = [
        z.trim(),
        z.minLength(1, issue("required")),
        ...(field.min !== undefined ? [z.minLength(field.min, issue("tooShort"))] : []),
        z.maxLength(max, issue("tooLong")),
      ];
      const text = z.string(issue("invalid")).check(...checks);
      if (field.type === "email") return z.pipe(text, z.email(issue("invalidEmail")));
      if (field.type === "phone")
        return z.pipe(text, z.string().check(z.regex(phonePattern, issue("invalidPhone"))));
      if (field.type === "text" && field.format === "es_tax_id") {
        return z.pipe(
          text,
          z
            .string()
            .check(z.overwrite(normalizeTaxId), z.refine(isSpanishTaxId, issue("invalidTaxId"))),
        );
      }
      return text;
    }
    case "number": {
      const precision = field.precision ?? NUMBER_PRECISION;
      const scale = field.scale ?? NUMBER_SCALE;
      const limit = 10 ** (precision - scale);
      return z.number(issue("invalidNumber")).check(
        z.refine((value) => Number.isFinite(value), issue("invalidNumber")),
        z.refine((value) => decimals(value) <= scale, issue("tooManyDecimals")),
        z.refine((value) => Math.abs(value) < limit, issue("tooBig")),
        ...boundChecks(field),
      );
    }
    case "money":
      return z.number(issue("invalidNumber")).check(
        z.refine((value) => Number.isSafeInteger(value), issue("tooManyDecimals")),
        ...boundChecks(field),
      );
    case "percent": {
      const scale = field.scale ?? NUMBER_SCALE;
      return z.number(issue("invalidNumber")).check(
        z.refine(
          (value) => Number.isFinite(value) && Math.abs(value) < 1e6,
          issue("invalidNumber"),
        ),
        z.refine((value) => decimals(value) <= scale, issue("tooManyDecimals")),
        ...boundChecks(field),
      );
    }
    case "date":
      return z.string(issue("invalidDate")).check(z.refine(isCalendarDate, issue("invalidDate")));
    case "datetime":
      return z.string(issue("invalidDate")).check(
        z.refine((value) => !Number.isNaN(Date.parse(value)), issue("invalidDate")),
        z.regex(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/,
          issue("invalidDate"),
        ),
      );
    case "boolean":
      return z.boolean(issue("invalid"));
    case "choice":
      return z
        .string(issue("invalidChoice"))
        .check(
          z.refine((value) => field.options.some((o) => o.value === value), issue("invalidChoice")),
        );
    case "multichoice":
      return z.array(z.string(issue("invalidChoice")), issue("invalidChoice")).check(
        z.refine(
          (values) => values.every((v) => field.options.some((o) => o.value === v)),
          issue("invalidChoice"),
        ),
        z.refine(unique, issue("invalidChoice")),
      );
    case "relation":
      return z
        .string(issue("invalid"))
        .check(
          z.regex(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
            issue("invalid"),
          ),
        );
    case "tags":
      return z
        .array(
          z
            .string(issue("invalid"))
            .check(
              z.trim(),
              z.minLength(1, issue("invalid")),
              z.maxLength(TAG_MAX_LENGTH, issue("tooLong")),
            ),
          issue("invalid"),
        )
        .check(
          z.maxLength(field.maxItems ?? TAGS_MAX_ITEMS, issue("tooManyItems")),
          z.refine(unique, issue("invalid")),
        );
  }
}

/** Empty: what a missing value looks like for the type (null, "", or an empty list). */
export function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

export interface ValueCheck {
  readonly ok: boolean;
  /** The normalised value (trimmed text, null for empty) when ok. */
  readonly value?: unknown;
  readonly key?: ValidationKey;
}

/**
 * Validates one value of `field`. Empty values are null (or [] for list types) and allowed
 * unless the field is required.
 */
export function checkValue(field: ValueField, value: unknown): ValueCheck {
  if (isEmptyValue(value)) {
    if (field.required) return { ok: false, key: "required" };
    const isList = field.type === "multichoice" || field.type === "tags";
    return { ok: true, value: isList ? [] : null };
  }
  const result = z.safeParse(presentSchema(field), value);
  if (result.success) return { ok: true, value: result.data };
  const message = result.error.issues[0]?.message ?? "invalid";
  const key = (validationKeys as readonly string[]).includes(message)
    ? (message as ValidationKey)
    : "invalid";
  return { ok: false, key };
}

/** Parameters of a validation message, from the field's own constraints (13.5). */
export function issueParams(field: ValueField, key: ValidationKey): Record<string, number> {
  switch (key) {
    case "tooShort":
      return "min" in field && field.min !== undefined ? { min: field.min } : {};
    case "tooLong": {
      if (field.type === "tags") return { max: TAG_MAX_LENGTH };
      const max =
        "max" in field && field.max !== undefined
          ? field.max
          : field.type in textLimits
            ? textLimits[field.type as keyof typeof textLimits]
            : 0;
      return { max };
    }
    case "tooSmall":
    case "tooBig": {
      const bound = key === "tooSmall" ? "min" : "max";
      const value = bound in field ? (field as { min?: number; max?: number })[bound] : undefined;
      if (value === undefined) return {};
      return { [bound]: field.type === "money" ? value / 100 : value };
    }
    case "tooManyDecimals":
      return {
        scale:
          field.type === "money"
            ? 2
            : "scale" in field && field.scale !== undefined
              ? field.scale
              : NUMBER_SCALE,
      };
    case "tooManyItems":
      return { max: field.type === "tags" ? (field.maxItems ?? TAGS_MAX_ITEMS) : 0 };
    default:
      return {};
  }
}
