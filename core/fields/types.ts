// Field definitions (DIRECTRICES 1.6, 11): how a model declares a field, and the resolved form
// every surface reads. Built-in fields come from code (defineModel); custom fields (2.5) come
// from metadata and resolve to the same shape, so they share every behaviour of their type.

export const fieldTypeNames = [
  "text",
  "longtext",
  "email",
  "phone",
  "number",
  "money",
  "percent",
  "date",
  "datetime",
  "boolean",
  "choice",
  "multichoice",
  "relation",
  "tags",
] as const;

export type FieldTypeName = (typeof fieldTypeNames)[number];

/**
 * A label: an i18n key (built-in fields, from the translation files) or text per language
 * (custom fields, from metadata — 11.4).
 */
export type LabelSource = string | Readonly<Record<string, string>>;

/** Tone of a status choice; one of the status palettes of docs/design.md 6.4. */
export const statusTones = [
  "draft",
  "sent",
  "confirmed",
  "partially-delivered",
  "delivered",
  "issued",
  "paid",
  "overdue",
  "cancelled",
] as const;
export type StatusTone = (typeof statusTones)[number];

export function isStatusTone(value: unknown): value is StatusTone {
  return typeof value === "string" && (statusTones as readonly string[]).includes(value);
}

export interface ChoiceOption {
  /** Stored value: ^[A-Za-z0-9_-]{1,40}$ (custom fields: lower case only). */
  readonly value: string;
  readonly label: LabelSource;
  /** Badge colour when the field is the model's status field. */
  readonly tone?: StatusTone;
  /** The source's default (an option source's own default, e.g. the company's general VAT). */
  readonly isDefault?: boolean;
}

interface BaseFieldDef {
  readonly label: LabelSource;
  readonly help?: LabelSource;
  readonly required?: boolean;
  /** Shown, never written through forms, REST or MCP (e.g. a value owned by another system). */
  readonly readOnly?: boolean;
  /**
   * What a new record's form starts with (user testing P, C07, J14): a value, or `$first` (the
   * first option offered), `$me` (a relation to people: the signed-in person), `$default` (a
   * choice from an option source: the source's default). Only a preset of the form: the person
   * can change it, and the server validates it like any input.
   */
  readonly initial?: string | boolean;
  /** Table column; default: the field key. */
  readonly column?: string;
  /**
   * Read-only SQL expression over the table row (alias `t`), written in code only — never from
   * metadata or input. E.g. `app.user_email(t.user_id)`.
   */
  readonly expression?: string;
}

/** Named formats of a text field, checked by the field type registry (server and browser). */
export const textFormats = ["es_tax_id"] as const;
export type TextFormat = (typeof textFormats)[number];

export interface TextFieldDef extends BaseFieldDef {
  readonly type: "text" | "longtext" | "email" | "phone";
  readonly min?: number;
  readonly max?: number;
  /**
   * `es_tax_id`: a Spanish NIF / NIE / CIF with its check character (core/fields/tax-id.ts),
   * stored normalised (upper case, no separators). Text fields only.
   */
  readonly format?: TextFormat;
  /**
   * The value is the id of a record of the model whose subject the sibling field `reference`
   * holds (a stock move's source document): shown by that record's title, read as the actor,
   * and in lists as "<model> <title>" linked to its page (core/views/reference.ts).
   */
  readonly reference?: string;
}

export interface NumberFieldDef extends BaseFieldDef {
  readonly type: "number";
  /** Total digits (numeric precision); default 12. */
  readonly precision?: number;
  /** Digits after the decimal point (numeric scale); default 2. */
  readonly scale?: number;
  readonly min?: number;
  readonly max?: number;
  /**
   * The sibling choice field holding the value's unit (a product's "ud", "kg"): shown after the
   * number in lists ("22 ud").
   */
  readonly unitField?: string;
}

/** Integer cents plus a currency code (DIRECTRICES 3.2). */
export interface MoneyFieldDef extends BaseFieldDef {
  readonly type: "money";
  /** ISO 4217 code; default EUR (company currency arrives in 2.6). */
  readonly currency?: string;
  /** Bounds in cents. */
  readonly min?: number;
  readonly max?: number;
}

/** Percentage points: 21 means 21 %. */
export interface PercentFieldDef extends BaseFieldDef {
  readonly type: "percent";
  readonly scale?: number;
  readonly min?: number;
  readonly max?: number;
}

/** `date`: a calendar day (YYYY-MM-DD). `datetime`: an instant, stored in UTC (3.2). */
export interface TemporalFieldDef extends BaseFieldDef {
  readonly type: "date" | "datetime";
}

export interface BooleanFieldDef extends BaseFieldDef {
  readonly type: "boolean";
}

/**
 * Named lists of options a choice field may take from the data instead of from code: the core
 * loads them per request for the schema (forms, filters, labels) and per write for validation
 * (core/fields/option-sources.ts). `core.tax_rates`: the company's tax rates from Settings (9.1),
 * by id.
 */
export const optionSources = ["core.tax_rates"] as const;
export type OptionSource = (typeof optionSources)[number];

export interface ChoiceFieldDef extends BaseFieldDef {
  readonly type: "choice" | "multichoice";
  /** Code-defined options; empty when they come from `optionsFrom`. */
  readonly options: readonly ChoiceOption[];
  /** Options from a named source instead (built-in fields only). */
  readonly optionsFrom?: OptionSource;
}

/** A link to a record of another model (built-in fields only; custom links are roadmap). */
export interface RelationFieldDef extends BaseFieldDef {
  readonly type: "relation";
  /** Subject of the target model, e.g. `crm.contact`. */
  readonly target: string;
  /**
   * Only target records whose fields hold these values are offered (e.g. `{ kind: "company" }`
   * for a person's company): choice or text fields of the target, written in code. The database
   * keeps the rule for every write path; this narrows what forms and filters offer.
   */
  readonly where?: Readonly<Record<string, string>>;
  /**
   * Only target records whose relation `target` points at the record chosen in this model's
   * sibling relation `field` are offered (an activity's deal among its contact's deals, C08).
   * Narrows what the form offers; not a rule of the data.
   */
  readonly narrowBy?: { readonly field: string; readonly target: string };
}

export interface TagsFieldDef extends BaseFieldDef {
  readonly type: "tags";
  readonly maxItems?: number;
}

export type FieldDef =
  | TextFieldDef
  | NumberFieldDef
  | MoneyFieldDef
  | PercentFieldDef
  | TemporalFieldDef
  | BooleanFieldDef
  | ChoiceFieldDef
  | RelationFieldDef
  | TagsFieldDef;

export type FieldDefOf<T extends FieldTypeName> = Extract<FieldDef, { type: T }>;

/** Where a field's value lives. */
export type FieldStorage =
  | { readonly kind: "column"; readonly column: string }
  /** A key inside the row's `custom` JSONB column (11.1). */
  | { readonly kind: "custom"; readonly key: string }
  | { readonly kind: "expression"; readonly sql: string };

/** A field as every surface sees it: definition, key, storage and write flag. */
export type ResolvedField = FieldDef & {
  readonly key: string;
  readonly storage: FieldStorage;
  /** A custom field (from metadata). */
  readonly custom: boolean;
  /** Writable through forms, REST and MCP. */
  readonly writable: boolean;
  /** Value a new record gets when the caller gives none (custom fields, 2.5). */
  readonly defaultValue?: unknown;
};

/** Filter operators. Each field type offers a subset (the registry says which). */
export const filterOperators = [
  "eq",
  "neq",
  "contains",
  "starts",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "not_in",
  "any",
  "empty",
  "not_empty",
] as const;
export type FilterOperator = (typeof filterOperators)[number];

/** Operators that take no value. */
export const valuelessOperators: readonly FilterOperator[] = ["empty", "not_empty"];

/** Operators that take a list of values. */
export const listOperators: readonly FilterOperator[] = ["in", "not_in", "any"];
