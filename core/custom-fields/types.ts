// Custom fields without code (DIRECTRICES 11, SPEC "Custom fields without code"): names, limits
// and shapes shared by the server (service, adapter, source) and the Settings page in the
// browser. No server code here.

/** Audit, operation and permission subject of the definitions (app.can: `custom_fields`). */
export const CUSTOM_FIELD_SUBJECT = "core.custom_field";

/** The capability that lets a person or a key manage custom fields (2.6). */
export const CUSTOM_FIELDS_CAPABILITY = "custom_fields";

/** Operation kind of every definition change (registered in app.core_operation_kinds). */
export const CUSTOM_FIELD_KIND = "custom_field";

/** Field types at launch (11.5). */
export const customFieldTypes = [
  "text",
  "longtext",
  "number",
  "money",
  "date",
  "boolean",
  "choice",
  "multichoice",
] as const;
export type CustomFieldType = (typeof customFieldTypes)[number];

export const choiceTypes: readonly CustomFieldType[] = ["choice", "multichoice"];

/** Key inside `custom`: unique per model, never reused (mirrored by a check in the table). */
export const customFieldKeyPattern = /^[a-z][a-z0-9_]{1,39}$/;
export const CUSTOM_FIELD_KEY_MAX = 40;

/** Stored value of a choice option; never changes once a record uses it. */
export const optionValuePattern = /^[a-z0-9_-]{1,40}$/;

/** Keys a custom field may not take: columns every model table has, and REST/MCP names. */
export const reservedCustomFieldKeys: readonly string[] = [
  "id",
  "custom",
  "deleted_at",
  "created_at",
  "created_by",
  "updated_at",
  "updated_by",
];

/** Definitions per model, archived ones included (mirrored by app.custom_field_limit()). */
export const MAX_CUSTOM_FIELDS = 50;

export const LABEL_MAX = 120;
export const HELP_MAX = 500;
export const OPTIONS_MAX = 50;

/** Text per language code, e.g. { es: "Talla", en: "Size" }. */
export type LocalizedText = Readonly<Record<string, string>>;

export interface CustomFieldOption {
  readonly value: string;
  readonly labels: LocalizedText;
}

/** A definition as stored (app.core_custom_fields), in camelCase. */
export interface CustomFieldDefinition {
  readonly id: string;
  readonly subject: string;
  readonly key: string;
  readonly type: CustomFieldType;
  readonly labels: LocalizedText;
  readonly help: LocalizedText;
  readonly required: boolean;
  readonly defaultValue: unknown;
  readonly options: readonly CustomFieldOption[];
  readonly showInList: boolean;
  readonly searchable: boolean;
  readonly position: number;
  /** ISO instant, or null while active. */
  readonly archivedAt: string | null;
  /** ISO instant of a hard delete (tombstone), or null. */
  readonly deletedAt: string | null;
}

/** Languages a definition lacks a label for (they fall back to the default language, 11.4). */
export function missingLabelLanguages(
  definition: Pick<CustomFieldDefinition, "labels" | "options">,
  languages: readonly string[],
): string[] {
  const filled = (text: LocalizedText, language: string) => (text[language] ?? "").trim() !== "";
  return languages.filter(
    (language) =>
      !filled(definition.labels, language) ||
      definition.options.some((option) => !filled(option.labels, language)),
  );
}

/** A key proposed from a label: lower case, ASCII, words joined by "_" (the user may edit it). */
export function suggestKey(label: string): string {
  const base = label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "");
  return base.slice(0, CUSTOM_FIELD_KEY_MAX).replace(/_+$/, "");
}
