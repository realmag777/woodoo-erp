// Custom field definitions: input validation (DIRECTRICES 2.5, 11.3, 11.4), the stored form
// (columns of app.core_custom_fields, as the audit log keeps them) and the field definition the
// schema resolver merges into a model (11.2). Server only: full Zod.
import { z } from "zod";

import { checkValue, isEmptyValue } from "../fields/validate";
import type { FieldDef } from "../fields/types";
import { defaultLocale, locales } from "../i18n/config";
import type { CustomFieldDef } from "../models/resolver";
import { modelSubjectPattern, SUBJECT_MAX_LENGTH } from "../models/subject";
import type { FieldIssue, ValidationMode, ValidationResult } from "../records/adapter";

import {
  choiceTypes,
  customFieldKeyPattern,
  customFieldTypes,
  HELP_MAX,
  LABEL_MAX,
  OPTIONS_MAX,
  optionValuePattern,
  reservedCustomFieldKeys,
  type CustomFieldDefinition,
  type CustomFieldOption,
  type CustomFieldType,
  type LocalizedText,
} from "./types";

/** Stored columns of a definition, as the adapter reads them and the audit log stores them. */
// A type alias (not an interface), so rows of this shape fit Record<string, unknown>.
export type DefinitionColumns = {
  readonly subject: string;
  readonly key: string;
  readonly type: CustomFieldType;
  readonly labels: LocalizedText;
  readonly help: LocalizedText;
  readonly required: boolean;
  readonly default_value: unknown;
  readonly options: readonly CustomFieldOption[];
  readonly show_in_list: boolean;
  readonly searchable: boolean;
  readonly position: number;
  readonly archived_at: string | null;
  readonly deleted_at: string | null;
};

export const definitionColumns = [
  "subject",
  "key",
  "type",
  "labels",
  "help",
  "required",
  "default_value",
  "options",
  "show_in_list",
  "searchable",
  "position",
  "archived_at",
  "deleted_at",
] as const satisfies readonly (keyof DefinitionColumns)[];

/** Columns a change may set (subject and key never change after creation). */
const changeableColumns = definitionColumns.filter(
  (column) => column !== "subject" && column !== "key",
);

const language = z.enum(locales);
const localized = (max: number) => z.partialRecord(language, z.string().max(max * 2));
const instant = z
  .string()
  .max(40)
  .refine((value) => !Number.isNaN(Date.parse(value)), "instant")
  .nullable();

const columnSchemas = {
  type: z.enum(customFieldTypes),
  labels: localized(LABEL_MAX),
  help: localized(HELP_MAX),
  required: z.boolean(),
  default_value: z.unknown(),
  options: z
    .array(z.strictObject({ value: z.string().max(80), labels: localized(LABEL_MAX) }))
    .max(OPTIONS_MAX),
  show_in_list: z.boolean(),
  searchable: z.boolean(),
  position: z.number().int().min(0).max(100_000),
  archived_at: instant,
  deleted_at: instant,
};

const createSchema = z.strictObject({
  subject: z.string().max(SUBJECT_MAX_LENGTH).regex(modelSubjectPattern),
  key: z.string().max(80),
  type: columnSchemas.type,
  labels: columnSchemas.labels,
  help: columnSchemas.help.optional(),
  required: columnSchemas.required.optional(),
  default_value: columnSchemas.default_value.optional(),
  options: columnSchemas.options.optional(),
  show_in_list: columnSchemas.show_in_list.optional(),
  searchable: columnSchemas.searchable.optional(),
  position: columnSchemas.position.optional(),
});

const updateSchema = z.strictObject(columnSchemas).partial();

/** Text per language: trimmed, empty languages left out. */
function cleanText(text: Readonly<Partial<Record<string, string>>> | undefined): LocalizedText {
  return Object.fromEntries(
    Object.entries(text ?? {})
      .map(([code, value]) => [code, (value ?? "").trim()] as const)
      .filter(([, value]) => value !== ""),
  );
}

/** The field definition of the schema resolver (labels per language fall back, 11.4). */
export function toFieldDef(definition: {
  readonly key: string;
  readonly type: CustomFieldType;
  readonly labels: LocalizedText;
  readonly help: LocalizedText;
  readonly required: boolean;
  readonly defaultValue?: unknown;
  readonly options: readonly CustomFieldOption[];
  readonly showInList?: boolean;
  readonly searchable?: boolean;
}): CustomFieldDef {
  const base = {
    key: definition.key,
    label: definition.labels,
    ...(Object.keys(definition.help).length > 0 ? { help: definition.help } : {}),
    required: definition.required,
    showInList: definition.showInList ?? false,
    searchable: definition.searchable ?? false,
    ...(definition.defaultValue !== undefined && definition.defaultValue !== null
      ? { defaultValue: definition.defaultValue }
      : {}),
  };
  switch (definition.type) {
    case "choice":
    case "multichoice":
      return {
        ...base,
        type: definition.type,
        options: definition.options.map((option) => ({
          value: option.value,
          label: option.labels,
        })),
      };
    case "money":
      // The company currency arrives with Settings (2.6); EUR until then.
      return { ...base, type: "money", currency: "EUR" };
    default:
      return { ...base, type: definition.type } as CustomFieldDef;
  }
}

/** Stored columns → definition. */
export function toDefinition(id: string, columns: DefinitionColumns): CustomFieldDefinition {
  return {
    id,
    subject: columns.subject,
    key: columns.key,
    type: columns.type,
    labels: columns.labels,
    help: columns.help,
    required: columns.required,
    defaultValue: columns.default_value,
    options: columns.options,
    showInList: columns.show_in_list,
    searchable: columns.searchable,
    position: columns.position,
    archivedAt: columns.archived_at,
    deletedAt: columns.deleted_at,
  };
}

export interface DefinitionRules {
  /** Keys of the model's built-in fields (a custom field never shadows one). */
  readonly builtinKeys: (subject: string) => ReadonlySet<string> | undefined;
}

const issue = (field: string, key: string): FieldIssue => ({
  field,
  messageKey: `customFields.errors.${key}`,
});

/**
 * Validates a definition write. Input and output use the stored columns, so a planned write
 * checked again at apply passes the same way. "create" needs subject, key, type and labels;
 * "update" is a patch on `current` (whole definition checked after the patch).
 */
export function validateDefinition(
  input: unknown,
  mode: ValidationMode,
  current: DefinitionColumns | undefined,
  rules: DefinitionRules,
): ValidationResult {
  const parsed = (mode === "create" ? createSchema : updateSchema).safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: [
        ...new Set(parsed.error.issues.map((problem) => problem.path.join(".") || "values")),
      ].map((field) => ({ field, messageKey: "validation.invalid" })),
    };
  }
  const patch = parsed.data as Partial<DefinitionColumns>;
  const issues: FieldIssue[] = [];

  const base: DefinitionColumns =
    mode === "create" || !current
      ? {
          subject: "",
          key: "",
          type: "text",
          labels: {},
          help: {},
          required: false,
          default_value: null,
          options: [],
          show_in_list: false,
          searchable: false,
          position: 0,
          archived_at: null,
          deleted_at: null,
        }
      : current;
  const next: Record<string, unknown> = { ...base, ...patch };
  const touched = new Set(Object.keys(patch));

  if ("labels" in patch) next.labels = cleanText(patch.labels);
  if ("help" in patch) next.help = cleanText(patch.help);
  // A new type clears what belonged to the old one, unless the patch sets it again.
  if (mode === "update" && current && patch.type && patch.type !== current.type) {
    if (!("options" in patch)) {
      next.options = choiceTypes.includes(patch.type) ? current.options : [];
      touched.add("options");
    }
    if (!("default_value" in patch)) {
      next.default_value = null;
      touched.add("default_value");
    }
  }

  const type = next.type as CustomFieldType;
  const key = next.key as string;
  if (mode === "create") {
    if (!customFieldKeyPattern.test(key)) issues.push(issue("key", "keyFormat"));
    else if (reservedCustomFieldKeys.includes(key)) issues.push(issue("key", "keyReserved"));
    else if (rules.builtinKeys(next.subject as string)?.has(key))
      issues.push(issue("key", "keyBuiltin"));
  }

  const labels = next.labels as LocalizedText;
  if (!labels[defaultLocale]) issues.push(issue(`labels.${defaultLocale}`, "labelRequired"));
  for (const [code, text] of Object.entries(labels)) {
    if (text.length > LABEL_MAX) issues.push(issue(`labels.${code}`, "labelTooLong"));
  }
  for (const [code, text] of Object.entries(next.help as LocalizedText)) {
    if (text.length > HELP_MAX) issues.push(issue(`help.${code}`, "helpTooLong"));
  }

  if (choiceTypes.includes(type)) {
    const options = (next.options as readonly CustomFieldOption[]).map((option) => ({
      value: option.value.trim(),
      labels: cleanText(option.labels),
    }));
    next.options = options;
    if (options.length === 0) issues.push(issue("options", "optionsRequired"));
    const seen = new Set<string>();
    options.forEach((option, index) => {
      if (!optionValuePattern.test(option.value))
        issues.push(issue(`options.${index}.value`, "optionValue"));
      else if (seen.has(option.value))
        issues.push(issue(`options.${index}.value`, "optionDuplicate"));
      seen.add(option.value);
      if (!option.labels[defaultLocale])
        issues.push(issue(`options.${index}.labels.${defaultLocale}`, "optionLabelRequired"));
    });
  } else if ((next.options as readonly unknown[]).length > 0) {
    next.options = [];
    touched.add("options");
  }

  if (issues.length === 0 && !isEmptyValue(next.default_value)) {
    // The default is a value of the field: the field type registry checks it (11.3).
    const field = { ...toFieldDef({ ...(next as unknown as DefinitionColumns) }), required: false };
    const check = checkValue(field as FieldDef & { key: string }, next.default_value);
    if (!check.ok) issues.push(issue("default_value", "defaultInvalid"));
    else next.default_value = check.value === false ? null : check.value;
  } else if (isEmptyValue(next.default_value)) {
    next.default_value = null;
  }

  if (issues.length > 0) return { ok: false, issues };
  const columns =
    mode === "create"
      ? definitionColumns.filter((column) => column !== "archived_at" && column !== "deleted_at")
      : changeableColumns.filter((column) => touched.has(column));
  return { ok: true, values: Object.fromEntries(columns.map((column) => [column, next[column]])) };
}
