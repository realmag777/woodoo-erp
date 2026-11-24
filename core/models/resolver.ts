// The schema resolver (DIRECTRICES 1.6, 11.2): the effective schema of a model for one actor —
// its code definition, plus its active custom fields from a CustomFieldSource, minus what the
// actor may not see or do. Every surface (list, record, form, filters, CSV; later REST, OpenAPI
// and MCP) reads models only through it. Cached per actor object (one per request); custom
// field changes invalidate through `invalidate` (2.5 calls it).
import type { Actor } from "../db";
import type { FieldDef, ResolvedField } from "../fields/types";
import { RecordError } from "../records/errors";
import type { RequiredLevel } from "../permissions/types";

import { canCreate, canDelete, idColumnOf, pageSizesOf, type ModelRegistry } from "./registry";
import type { FormSection, ModelDefinition, ModelFieldDef, SortDirection } from "./types";

/** A custom field as its source delivers it (2.5: from the metadata table). */
export type CustomFieldDef = FieldDef & { readonly key: string };

/** Port: where custom field definitions come from. 2.4 ships an empty source. */
export interface CustomFieldSource {
  /** Active (not archived) custom fields of a model, in their configured order. */
  fieldsOf(subject: string): Promise<readonly CustomFieldDef[]>;
  /** Forget cached definitions (all models when `subject` is omitted). */
  invalidate?(subject?: string): void;
}

export const emptyCustomFieldSource: CustomFieldSource = { fieldsOf: async () => [] };

export interface ModelAccess {
  readonly read: boolean;
  readonly create: boolean;
  readonly update: boolean;
  readonly delete: boolean;
  readonly export: boolean;
}

export interface ModelSchema {
  readonly subject: string;
  readonly table: string;
  readonly idColumn: string;
  readonly label: ModelDefinition["label"];
  readonly titleField: string;
  readonly statusField: string | undefined;
  readonly softDelete: boolean;
  readonly recordPath: string | undefined;
  /** Every field the actor may see: built-in first, then custom (11.2). */
  readonly fields: readonly ResolvedField[];
  readonly list: {
    readonly columns: readonly ResolvedField[];
    readonly defaultSort: { readonly field: string; readonly direction: SortDirection };
    readonly pageSizes: readonly number[];
  };
  /** Form sections; custom fields follow in their own section (design.md 11.4). */
  readonly form: readonly FormSection[];
  readonly custom: readonly ResolvedField[];
  readonly search: readonly ResolvedField[];
  readonly filters: readonly ResolvedField[];
  /** What the actor may do on this model. */
  readonly access: ModelAccess;
  field(key: string): ResolvedField | undefined;
}

/** i18n key of the section that holds custom fields. */
export const CUSTOM_SECTION_TITLE = "views.form.customSection";

type Can = (actor: Actor, subject: string, level: RequiredLevel) => Promise<boolean>;

export interface SchemaResolverDeps {
  readonly models: ModelRegistry;
  readonly customFields: CustomFieldSource;
  readonly can: Can;
  /** False for a model of a disabled module (1.7). Default: every model is available. */
  readonly isAvailable?: (subject: string) => boolean;
}

export interface SchemaResolver {
  /** The effective schema of `subject` for `actor`. RecordError `unknown_subject` otherwise. */
  getModelSchema(subject: string, actor: Actor): Promise<ModelSchema>;
  /** Drops cached custom fields (2.5 calls it after a field change). */
  invalidate(subject?: string): void;
}

function resolveCustom(field: CustomFieldDef): ResolvedField {
  return {
    ...field,
    storage: { kind: "custom", key: field.key },
    custom: true,
    writable: !field.readOnly,
  } as ResolvedField;
}

export function createSchemaResolver({
  models,
  customFields,
  can,
  isAvailable = () => true,
}: SchemaResolverDeps): SchemaResolver {
  const cache = new WeakMap<Actor, Map<string, Promise<ModelSchema>>>();
  let generation = 0;

  async function build(definition: ModelDefinition, actor: Actor): Promise<ModelSchema> {
    const subject = definition.subject;
    const [read, write, remove, custom] = await Promise.all([
      can(actor, subject, "read"),
      can(actor, subject, "write"),
      can(actor, subject, "delete"),
      customFields.fieldsOf(subject),
    ]);

    const builtin = models.builtinFields(subject);
    const hidden = new Set<string>();
    await Promise.all(
      Object.entries(definition.fields).map(async ([key, def]: [string, ModelFieldDef]) => {
        if (def.visibleTo && !(await can(actor, def.visibleTo.subject, def.visibleTo.level))) {
          hidden.add(key);
        }
      }),
    );
    const builtinKeys = new Set(builtin.map((field) => field.key));
    // A custom field never shadows a built-in one (2.5 refuses such keys at creation).
    const customFieldsResolved = custom
      .filter((field) => !builtinKeys.has(field.key))
      .map(resolveCustom);
    const fields = [...builtin.filter((field) => !hidden.has(field.key)), ...customFieldsResolved];
    const byKey = new Map(fields.map((field) => [field.key, field]));
    const pick = (keys: readonly string[]) =>
      keys.map((key) => byKey.get(key)).filter((field): field is ResolvedField => !!field);
    const visible = (keys: readonly string[]) => keys.filter((key) => byKey.has(key));

    const sections: FormSection[] = definition.form.sections
      .map((section) => ({
        ...section,
        rows: section.rows.map(visible).filter((row) => row.length > 0),
      }))
      .filter((section) => section.rows.length > 0);
    if (customFieldsResolved.length > 0) {
      sections.push({
        title: CUSTOM_SECTION_TITLE,
        rows: customFieldsResolved.map((field) => [field.key]),
      });
    }

    const sortField = byKey.has(definition.list.defaultSort.field)
      ? definition.list.defaultSort
      : { field: definition.titleField, direction: "asc" as const };

    return {
      subject,
      table: definition.table,
      idColumn: idColumnOf(definition),
      label: definition.label,
      titleField: definition.titleField,
      statusField: definition.statusField,
      softDelete: definition.softDelete,
      recordPath: definition.recordPath,
      fields,
      list: {
        columns: pick(definition.list.columns),
        defaultSort: sortField,
        pageSizes: pageSizesOf(definition),
      },
      form: sections,
      custom: customFieldsResolved,
      search: pick(definition.search),
      filters: pick(definition.filters),
      access: {
        read,
        create: write && canCreate(definition),
        update: write && fields.some((field) => field.writable),
        delete: remove && canDelete(definition),
        export: read,
      },
      field: (key) => byKey.get(key),
    };
  }

  return {
    getModelSchema(subject, actor) {
      const definition = models.get(subject);
      if (!definition || !isAvailable(subject))
        return Promise.reject(new RecordError("unknown_subject", { subject }));
      let perActor = cache.get(actor);
      if (!perActor) {
        perActor = new Map();
        cache.set(actor, perActor);
      }
      const key = `${generation}:${subject}`;
      const cached = perActor.get(key);
      if (cached) return cached;
      const schema = build(definition, actor);
      perActor.set(key, schema);
      schema.catch(() => perActor.delete(key));
      return schema;
    },
    invalidate(subject) {
      // Schemas cached for a running request are rebuilt on their next use.
      generation += 1;
      customFields.invalidate?.(subject);
    },
  };
}
