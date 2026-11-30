// Bulk operations (DIRECTRICES 13, SPEC "Bulk editor", docs/design.md 3.6): what each one does to
// one record's value — set a value, increase or decrease by an amount or a percentage, round a
// price to an ending, copy one field into another, find and replace in text. Pure functions on
// canonical values (money in integer cents, numbers, text, choices), shared by the server (which
// builds the change set from them) and the browser (which offers only the operations a field
// supports). The result always goes through the model's own validation in the change-set engine:
// a value the field refuses (a negative price) excludes the record with its reason.

/** What an operation needs to know of a field (a resolved or a client field). */
export interface BulkField {
  readonly key: string;
  readonly type: string;
  readonly writable: boolean;
  readonly required?: boolean;
  /** Choice options (by value), to tell whether two choices are compatible. */
  readonly options?: readonly { readonly value: string }[];
  /** A relation's target. */
  readonly target?: string;
  /** Digits after the decimal point of a number or percentage field. */
  readonly scale?: number;
  /** Choices from a source (e.g. the company's tax rates). */
  readonly optionsFrom?: string;
  readonly currency?: string;
}

export const roundingEndings = ["99", "95", "00"] as const;
export type RoundingEnding = (typeof roundingEndings)[number];

export type BulkOperation =
  | { readonly op: "set"; readonly field: string; readonly value: unknown }
  | {
      readonly op: "adjust";
      readonly field: string;
      readonly by: "amount" | "percent";
      /** Signed: negative decreases. An amount is in the field's canonical unit (money: cents). */
      readonly amount: number;
    }
  | { readonly op: "round"; readonly field: string; readonly ending: RoundingEnding }
  | { readonly op: "copy"; readonly from: string; readonly to: string }
  | {
      readonly op: "replace";
      readonly field: string;
      readonly find: string;
      readonly replace: string;
      readonly caseSensitive: boolean;
    };

export type BulkOperationKind = BulkOperation["op"];

const numericTypes = new Set(["number", "money", "percent"]);
const textTypes = new Set(["text", "longtext", "email", "phone"]);

/** The operations a field supports. */
export function operationsFor(field: BulkField): BulkOperationKind[] {
  if (!field.writable) return [];
  const kinds: BulkOperationKind[] = ["set", "copy"];
  if (numericTypes.has(field.type)) kinds.push("adjust");
  if (field.type === "money") kinds.push("round");
  if (textTypes.has(field.type)) kinds.push("replace");
  return kinds;
}

/**
 * Whether a value of `from` may be copied into `to`: the same type, and for choices the same
 * options (or the same source), for relations the same target, for money the same currency.
 * A number never goes into money (cents) or the other way round.
 */
export function compatible(from: BulkField, to: BulkField): boolean {
  if (from.key === to.key || !to.writable) return false;
  if (textTypes.has(from.type) && textTypes.has(to.type)) {
    // Text into text of any kind except into e-mail and phone, which have their own rules.
    return to.type === "text" || to.type === "longtext" || from.type === to.type;
  }
  if (from.type !== to.type) return false;
  switch (from.type) {
    case "choice":
    case "multichoice": {
      if (from.optionsFrom || to.optionsFrom) return from.optionsFrom === to.optionsFrom;
      const mine = (from.options ?? []).map((option) => option.value);
      const theirs = new Set((to.options ?? []).map((option) => option.value));
      return mine.length > 0 && mine.every((value) => theirs.has(value));
    }
    case "relation":
      return from.target !== undefined && from.target === to.target;
    case "money":
      return (from.currency ?? "EUR") === (to.currency ?? "EUR");
    default:
      return true;
  }
}

/**
 * The smallest amount in cents at or above `cents` whose cents end in `ending` (12,34 € → 12,99 €
 * for "99"; 12,99 € stays; 13,00 € → 13,99 €; "00" rounds up to the next whole euro). Prices
 * only go up to their ending, never below what they were (a decision of stage 4b).
 */
export function roundUpToEnding(cents: number, ending: RoundingEnding): number {
  const target = Number(ending);
  const whole = Math.floor(cents / 100);
  const candidate = whole * 100 + target;
  return candidate >= cents ? candidate : candidate + 100;
}

/** Digits a numeric value keeps after an adjustment: cents are whole, others their scale. */
function rounded(field: BulkField, value: number): number {
  if (field.type === "money") return Math.round(value);
  const factor = 10 ** (field.scale ?? 2);
  return Math.round(value * factor) / factor;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The result of an operation on one record: its new value, or nothing to change. */
export type BulkResult =
  | { readonly change: true; readonly field: string; readonly value: unknown }
  | {
      readonly change: false;
      /** i18n key: why the record is left out, shown in the preview (else silently skipped). */
      readonly reason?: string;
    };

/** A price of 0 is not rounded up to an ending (a decision of stage 4b): it is left out. */
export const zeroPriceReason = "views.bulk.excluded.zeroPrice";

const unchanged: BulkResult = { change: false };

/**
 * What `operation` makes of a record's values (canonical, by field key). Values that do not fit
 * the operation — no value to increase, no text to replace — leave the record unchanged; the
 * engine then excludes it as "no change".
 */
export function applyOperation(
  operation: BulkOperation,
  fields: ReadonlyMap<string, BulkField>,
  values: Readonly<Record<string, unknown>>,
): BulkResult {
  switch (operation.op) {
    case "set":
      return { change: true, field: operation.field, value: operation.value };
    case "adjust": {
      const field = fields.get(operation.field);
      const current = values[operation.field];
      if (!field || typeof current !== "number") return unchanged;
      const next =
        operation.by === "percent"
          ? current * (1 + operation.amount / 100)
          : current + operation.amount;
      return { change: true, field: operation.field, value: rounded(field, next) };
    }
    case "round": {
      const current = values[operation.field];
      if (typeof current !== "number") return unchanged;
      if (Math.round(current) === 0) return { change: false, reason: zeroPriceReason };
      return {
        change: true,
        field: operation.field,
        value: roundUpToEnding(Math.round(current), operation.ending),
      };
    }
    case "copy": {
      const value = values[operation.from];
      return { change: true, field: operation.to, value: value === undefined ? null : value };
    }
    case "replace": {
      const current = values[operation.field];
      if (typeof current !== "string" || operation.find === "") return unchanged;
      const pattern = new RegExp(
        escapeRegExp(operation.find),
        operation.caseSensitive ? "g" : "gi",
      );
      if (!pattern.test(current)) return unchanged;
      pattern.lastIndex = 0;
      return {
        change: true,
        field: operation.field,
        value: current.replace(pattern, () => operation.replace),
      };
    }
  }
}

/** The fields an operation writes (one), for the history's summary. */
export function writtenField(operation: BulkOperation): string {
  return operation.op === "copy" ? operation.to : operation.field;
}

/** A summary as the operation log stores it (core/records/operations: OperationSummary). */
export interface BulkSummary {
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
  readonly fields: readonly string[];
}

const SUMMARY_TEXT_MAX = 40;

function shortText(text: string): string {
  return text.length > SUMMARY_TEXT_MAX ? `${text.slice(0, SUMMARY_TEXT_MAX - 1)}…` : text;
}

/**
 * What an operation did, for the history (user testing L): "Precio de venta +5 %", "Precio de
 * venta redondeado a ,95" — so two operations on one field read differently in history, recent
 * operations and MCP `operations_list`. Field keys, not labels (each viewer reads their own
 * language); amounts as numbers the viewer's language formats.
 */
export function operationSummary(operation: BulkOperation, field?: BulkField): BulkSummary {
  const fields = [writtenField(operation)];
  const key = (name: string) => `views.bulk.summaries.${name}`;
  switch (operation.op) {
    case "set":
      return { key: key("set"), fields };
    case "adjust": {
      const sign = operation.amount < 0 ? "−" : "+";
      const amount = Math.abs(operation.amount);
      if (operation.by === "percent")
        return { key: key("percent"), params: { sign, amount }, fields };
      if (field?.type === "money") {
        return { key: key("money"), params: { sign, amount: amount / 100 }, fields };
      }
      return { key: key("amount"), params: { sign, amount }, fields };
    }
    case "round":
      return { key: key("round"), params: { ending: operation.ending }, fields };
    case "copy":
      return { key: key("copy"), fields };
    case "replace":
      return {
        key: key("replace"),
        params: { find: shortText(operation.find), replace: shortText(operation.replace) },
        fields,
      };
  }
}
