// Model definitions are checked with Zod when the model registry is built (DIRECTRICES 1.6, 2.5):
// shape, names, and every reference — list columns, form rows, search, filters, title, status,
// sort — must name a field of the model, with a type that supports the use.
import { z } from "zod";

import { CoreError } from "../errors";
import { fieldTypes } from "../fields/registry";
import { optionSources, statusTones, textFormats } from "../fields/types";
import { permissionLevels, roles } from "../permissions/types";

import { modelSubjectPattern, SUBJECT_MAX_LENGTH } from "./subject";
import type { ModelDefinition } from "./types";

export class ModelDefinitionError extends CoreError<"model_definition_invalid"> {
  constructor(subject: string, issues: readonly string[]) {
    super("model_definition_invalid", "errors.models.definitionInvalid", { subject, issues });
  }
}

export const fieldKeyPattern = /^[a-z][a-z0-9_]{0,39}$/;
const identifierPattern = /^[a-z_][a-z0-9_]*$/;
const tablePattern = /^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;
const i18nKey = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/);
const label = z.union([
  i18nKey,
  z.record(z.string().regex(/^[a-z]{2}$/), z.string().min(1).max(120)),
]);
const fieldKey = z.string().regex(fieldKeyPattern);
// Columns the engine manages itself; a field may not claim them.
const reservedKeys = new Set(["id", "custom", "deleted_at", "created_by", "updated_by"]);

const bounds = { min: z.number().optional(), max: z.number().optional() };

const base = {
  label,
  help: label.optional(),
  required: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  column: z.string().regex(identifierPattern).optional(),
  // Code-defined SQL, never from input; kept to a conservative character set.
  expression: z
    .string()
    .regex(/^[a-z0-9_.(), ]+$/)
    .max(200)
    .optional(),
  serviceOnly: z.boolean().optional(),
  csv: z.literal(false).optional(),
  initial: z.union([z.boolean(), z.string().regex(/^\$?[A-Za-z0-9_-]{1,40}$/)]).optional(),
  visibleTo: z
    .strictObject({
      subject: z.string().max(SUBJECT_MAX_LENGTH),
      level: z.enum(["read", "write", "delete"]),
    })
    .optional(),
};

const option = z.strictObject({
  // Code-defined values may use capitals (ISO codes such as "EUR"); custom fields keep lower case.
  value: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
  label,
  tone: z.enum(statusTones).optional(),
});

const fieldSchema = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.enum(["text", "longtext", "email", "phone"]),
    min: z.number().int().min(0).optional(),
    max: z.number().int().min(1).max(100_000).optional(),
    format: z.enum(textFormats).optional(),
    reference: fieldKey.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("number"),
    precision: z.number().int().min(1).max(18).optional(),
    scale: z.number().int().min(0).max(6).optional(),
    unitField: fieldKey.optional(),
    ...bounds,
  }),
  z.strictObject({
    ...base,
    type: z.literal("money"),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    ...bounds,
  }),
  z.strictObject({
    ...base,
    type: z.literal("percent"),
    scale: z.number().int().min(0).max(6).optional(),
    ...bounds,
  }),
  z.strictObject({ ...base, type: z.enum(["date", "datetime"]) }),
  z.strictObject({ ...base, type: z.literal("boolean") }),
  z.strictObject({
    ...base,
    type: z.enum(["choice", "multichoice"]),
    options: z
      .array(option)
      .refine((list) => new Set(list.map((o) => o.value)).size === list.length, "duplicate option"),
    optionsFrom: z.enum(optionSources).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("relation"),
    target: z.string().regex(modelSubjectPattern),
    where: z
      .record(fieldKey, z.string().regex(/^[A-Za-z0-9_-]{1,40}$/))
      .refine((value) => Object.keys(value).length > 0, "empty")
      .optional(),
    narrowBy: z.strictObject({ field: fieldKey, target: fieldKey }).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("tags"),
    maxItems: z.number().int().min(1).max(100).optional(),
  }),
]);

const levelByRole = z.partialRecord(
  z.enum(roles.filter((role) => role !== "admin") as [string, ...string[]]),
  z.enum(permissionLevels),
);

const definitionSchema = z.strictObject({
  subject: z.string().max(SUBJECT_MAX_LENGTH).regex(modelSubjectPattern),
  table: z.string().regex(tablePattern),
  idColumn: z.string().regex(identifierPattern).optional(),
  label: z.strictObject({ singular: i18nKey, plural: i18nKey, create: i18nKey.optional() }),
  plural: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,63}$/)
    .optional(),
  fields: z.record(fieldKey, fieldSchema),
  list: z.strictObject({
    columns: z.array(fieldKey).min(1),
    defaultSort: z.strictObject({ field: fieldKey, direction: z.enum(["asc", "desc"]) }),
    pageSizes: z.array(z.number().int().min(1).max(200)).min(1).optional(),
    thumbnail: z.string().regex(identifierPattern).optional(),
  }),
  form: z.strictObject({
    sections: z.array(
      z.strictObject({
        title: i18nKey,
        description: i18nKey.optional(),
        rows: z.array(z.array(fieldKey).min(1).max(2)),
      }),
    ),
  }),
  search: z.array(fieldKey),
  filters: z.array(fieldKey),
  titleField: fieldKey,
  statusField: fieldKey.optional(),
  softDelete: z.boolean(),
  operations: z
    .strictObject({
      create: z.boolean().optional(),
      update: z.boolean().optional(),
      delete: z.boolean().optional(),
    })
    .optional(),
  permissions: levelByRole.optional(),
  keyAccess: z.boolean().optional(),
  serviceWrites: z.boolean().optional(),
  paletteSearch: z.boolean().optional(),
  recordPath: z
    .string()
    .regex(/^\/[a-z0-9/_-]*$/)
    .optional(),
  bulkEditorPath: z
    .string()
    .regex(/^\/[a-z0-9/_-]*$/)
    .optional(),
  lockedReason: z
    .custom<ModelDefinition["lockedReason"]>((v) => typeof v === "function")
    .optional(),
  formLockedReason: z
    .custom<ModelDefinition["formLockedReason"]>((v) => typeof v === "function")
    .optional(),
  undoStrategy: z
    .custom<ModelDefinition["undoStrategy"]>((v) => typeof v === "function")
    .optional(),
  writeOrder: z.custom<ModelDefinition["writeOrder"]>((v) => typeof v === "function").optional(),
  historyColumns: z
    .record(
      z.string().regex(identifierPattern),
      z.union([
        z.literal("hidden"),
        z.strictObject({ label: i18nKey, format: z.enum(["text", "datetime"]) }),
      ]),
    )
    .optional(),
  dataColumns: z
    .record(
      z.string().regex(identifierPattern),
      z.strictObject({
        label: i18nKey,
        json: z.boolean(),
        image: z
          .strictObject({
            bucket: z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/),
            folder: z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/),
            maxBytes: z
              .number()
              .int()
              .min(1)
              .max(10 * 1024 * 1024),
          })
          .optional(),
        parse: z.custom<(value: unknown, current?: unknown) => unknown>(
          (v) => typeof v === "function",
        ),
        describe: z.custom<(value: unknown) => unknown>((v) => typeof v === "function"),
      }),
    )
    .optional(),
  selfEdit: z.strictObject({ fields: z.array(fieldKey).min(1) }).optional(),
  constraintMessages: z
    .record(
      z.string().regex(/^[a-z][a-z0-9_]{0,62}$/),
      z.strictObject({ messageKey: i18nKey, field: fieldKey.optional() }),
    )
    .optional(),
});

function references(definition: ModelDefinition): string[] {
  const problems: string[] = [];
  const fields = definition.fields;
  const has = (key: string) => Object.hasOwn(fields, key);
  const check = (
    where: string,
    key: string,
    rule?: (field: (typeof fields)[string]) => boolean,
  ) => {
    if (!has(key)) problems.push(`${where}: unknown field "${key}"`);
    else if (rule && !rule(fields[key] as (typeof fields)[string])) {
      problems.push(`${where}: field "${key}" cannot be used here`);
    }
  };

  for (const key of Object.keys(fields)) {
    if (reservedKeys.has(key)) problems.push(`fields: "${key}" is reserved`);
    const field = fields[key];
    if (field?.expression && !field.readOnly)
      problems.push(`fields.${key}: an expression is read-only`);
    if (field && "format" in field && field.format !== undefined && field.type !== "text")
      problems.push(`fields.${key}: a format belongs to a text field`);
    if (
      (field?.type === "choice" || field?.type === "multichoice") &&
      field.options.length === 0 &&
      !field.optionsFrom
    ) {
      problems.push(`fields.${key}: a choice needs options or optionsFrom`);
    }
  }
  definition.list.columns.forEach((key, i) => check(`list.columns.${i}`, key));
  check("list.defaultSort", definition.list.defaultSort.field, (f) => fieldTypes[f.type].sortable);
  definition.form.sections.forEach((section, s) =>
    section.rows.forEach((row, r) =>
      row.forEach((key) => check(`form.sections.${s}.rows.${r}`, key)),
    ),
  );
  const formKeys = definition.form.sections.flatMap((s) => s.rows.flat());
  if (new Set(formKeys).size !== formKeys.length) problems.push("form: a field appears twice");
  definition.search.forEach((key, i) =>
    check(`search.${i}`, key, (f) => fieldTypes[f.type].searchable),
  );
  definition.filters.forEach((key, i) =>
    check(`filters.${i}`, key, (f) => fieldTypes[f.type].operators.length > 0),
  );
  check("titleField", definition.titleField, (f) => f.type === "text" || f.type === "email");
  for (const [key, field] of Object.entries(fields)) {
    if (field.type === "text" && field.reference !== undefined) {
      check(`fields.${key}.reference`, field.reference, (f) => f.type === "text" && !f.reference);
    }
    if (field.type === "number" && field.unitField !== undefined) {
      check(`fields.${key}.unitField`, field.unitField, (f) => f.type === "choice");
    }
    if (field.type === "relation" && field.narrowBy !== undefined) {
      check(`fields.${key}.narrowBy`, field.narrowBy.field, (f) => f.type === "relation");
    }
  }
  if (definition.statusField)
    check("statusField", definition.statusField, (f) => f.type === "choice");
  if (definition.operations?.delete && !definition.softDelete) {
    problems.push("operations.delete: needs softDelete (hard deletes never happen)");
  }
  // Append-only: a written record never changes, so it is never soft-deleted either, and its
  // undo cannot write values back — it compensates.
  if (definition.operations?.update === false) {
    if (definition.softDelete) problems.push("operations.update: append-only needs no softDelete");
    if (!definition.undoStrategy)
      problems.push("operations.update: append-only needs undoStrategy");
  }
  const thumbnail = definition.list.thumbnail;
  if (thumbnail !== undefined && !definition.dataColumns?.[thumbnail]?.image) {
    problems.push(`list.thumbnail: "${thumbnail}" is not an image data column`);
  }
  const fieldColumns = new Set(Object.entries(fields).map(([key, field]) => field.column ?? key));
  for (const column of Object.keys(definition.dataColumns ?? {})) {
    if (fieldColumns.has(column) || reservedKeys.has(column) || column === "deleted_at") {
      problems.push(`dataColumns: "${column}" is a field or a reserved column`);
    }
  }
  (definition.selfEdit?.fields ?? []).forEach((key, i) =>
    check(`selfEdit.fields.${i}`, key, (f) => !f.readOnly && !f.expression),
  );
  if (definition.paletteSearch && (!definition.recordPath || definition.search.length === 0)) {
    problems.push("paletteSearch: needs recordPath and search fields");
  }
  // A module's database refusals carry its own prefix and keys of its own catalog.
  const owner = definition.subject.split(".")[0] as string;
  for (const [name, message] of Object.entries(definition.constraintMessages ?? {})) {
    if (!name.startsWith(`${owner}_`)) problems.push(`constraintMessages.${name}: not ${owner}_*`);
    if (owner !== "core" && !message.messageKey.startsWith(`${owner}.`)) {
      problems.push(`constraintMessages.${name}: key outside the ${owner} catalog`);
    }
    if (message.field !== undefined) check(`constraintMessages.${name}`, message.field);
  }
  return problems;
}

/**
 * Checks the relations between registered models: every relation field must point at one of
 * them (a model of another module included). Throws ModelDefinitionError for the first model
 * with a problem, listing all of its problems.
 */
export function validateRelationTargets(definitions: readonly ModelDefinition[]): void {
  const bySubject = new Map(definitions.map((definition) => [definition.subject, definition]));
  for (const definition of definitions) {
    const problems: string[] = [];
    for (const [key, field] of Object.entries(definition.fields)) {
      if (field.type !== "relation") continue;
      const target = bySubject.get(field.target);
      if (!target) {
        problems.push(`fields.${key}: relation to unknown model "${field.target}"`);
        continue;
      }
      // `where` names stored choice or text fields of the target.
      for (const name of Object.keys(field.where ?? {})) {
        const other = target.fields[name];
        if (!other || !["choice", "text"].includes(other.type) || other.expression) {
          problems.push(
            `fields.${key}.where: "${name}" is not a choice or text field of the target`,
          );
        }
      }
    }
    if (problems.length > 0) throw new ModelDefinitionError(definition.subject, problems);
  }
}

/** Checks one definition; throws ModelDefinitionError with every problem. */
export function validateModelDefinition(definition: unknown): ModelDefinition {
  const parsed = definitionSchema.safeParse(definition);
  const subject =
    typeof (definition as { subject?: unknown } | null)?.subject === "string"
      ? (definition as { subject: string }).subject
      : "(unknown)";
  if (!parsed.success) {
    throw new ModelDefinitionError(
      subject,
      parsed.error.issues.map((issue) => `${issue.path.join(".") || "(model)"}: ${issue.message}`),
    );
  }
  const problems = references(definition as ModelDefinition);
  if (problems.length > 0) throw new ModelDefinitionError(subject, problems);
  // The original object: it carries functions (lockedReason, undoStrategy) by reference.
  return definition as ModelDefinition;
}
