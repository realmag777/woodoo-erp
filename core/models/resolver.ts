// The schema resolver (DIRECTRICES 1.6, 11.2): the effective schema of a model for one actor —
// its code definition, plus its active custom fields from a CustomFieldSource, minus what the
// actor may not see or do. Every surface (list, record, form, filters, CSV, JSON Schema; later
// REST, OpenAPI and MCP) reads models only through it. Cached per actor object (one per
// request); custom field changes invalidate through `invalidate`.
import type { Actor, Tx } from "../db";
import { fieldTypes } from "../fields/registry";
import { withSourcedOptions } from "../fields/option-sources";
import type { ChoiceOption, FieldDef, OptionSource, ResolvedField } from "../fields/types";
import { RecordError } from "../records/errors";
import type { RequiredLevel } from "../permissions/types";

import {
  canCreate,
  canDelete,
  canUpdate,
  idColumnOf,
  pageSizesOf,
  type ModelRegistry,
} from "./registry";
import type { FormSection, ModelDefinition, ModelFieldDef, SortDirection } from "./types";

/** A custom field as its source delivers it (core/custom-fields: from the metadata table). */
export type CustomFieldDef = FieldDef & {
  readonly key: string;
  /** A column of the list (11.2). */
  readonly showInList?: boolean;
  /** Offered as a filter (and in the free-text search for text types, 11.5). */
  readonly searchable?: boolean;
  /** Value of a new record that gives none. */
  readonly defaultValue?: unknown;
};

/** Port: where custom field definitions come from (core/custom-fields has the Postgres one). */
export interface CustomFieldSource {
  /** Active (not archived) custom fields of a model the actor may read, in configured order. */
  fieldsOf(subject: string, actor: Actor): Promise<readonly CustomFieldDef[]>;
  /** The same inside a transaction that already runs as the actor (validation of a write). */
  fieldsIn?(tx: Tx, subject: string): Promise<readonly CustomFieldDef[]>;
  /** Forget cached definitions (all models when `subject` is omitted). */
  invalidate?(subject?: string): void;
}

export const emptyCustomFieldSource: CustomFieldSource = {
  fieldsOf: async () => [],
  fieldsIn: async () => [],
};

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
    /** An image data column shown as a thumbnail (model definition `list.thumbnail`). */
    readonly thumbnail: string | undefined;
  };
  /** Image data columns of the model (record page image cards, /api/images). */
  readonly images: readonly string[];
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
  /**
   * The options of a named source for the actor (choice fields with `optionsFrom`). Default:
   * none.
   */
  readonly options?: (actor: Actor, source: OptionSource) => Promise<readonly ChoiceOption[]>;
}

export interface SchemaResolver {
  /** The effective schema of `subject` for `actor`. RecordError `unknown_subject` otherwise. */
  getModelSchema(subject: string, actor: Actor): Promise<ModelSchema>;
  /** Drops cached custom fields (2.5 calls it after a field change). */
  invalidate(subject?: string): void;
}

/** A custom field as every surface sees it: its type's definition, stored under its key. */
export function resolveCustomField(field: CustomFieldDef): ResolvedField {
  // The list and filter flags are the resolver's business, not the field's.
  const definition: Record<string, unknown> = { ...field };
  delete definition.showInList;
  delete definition.searchable;
  delete definition.defaultValue;
  const defaultValue = field.defaultValue;
  return {
    ...definition,
    storage: { kind: "custom", key: field.key },
    custom: true,
    writable: !field.readOnly,
    ...(defaultValue !== undefined && defaultValue !== null ? { defaultValue } : {}),
  } as ResolvedField;
}

export function createSchemaResolver({
  models,
  customFields,
  can,
  isAvailable = () => true,
  options = async () => [],
}: SchemaResolverDeps): SchemaResolver {
  const cache = new WeakMap<Actor, Map<string, Promise<ModelSchema>>>();
  let generation = 0;

  async function build(definition: ModelDefinition, actor: Actor): Promise<ModelSchema> {
    const subject = definition.subject;
    const [read, write, remove, custom] = await Promise.all([
      can(actor, subject, "read"),
      can(actor, subject, "write"),
      can(actor, subject, "delete"),
      customFields.fieldsOf(subject, actor),
    ]);

    const builtin = await withSourcedOptions(models.builtinFields(subject), (source) =>
      options(actor, source),
    );
    const hidden = new Set<string>();
    await Promise.all(
      Object.entries(definition.fields).map(async ([key, def]: [string, ModelFieldDef]) => {
        if (def.visibleTo && !(await can(actor, def.visibleTo.subject, def.visibleTo.level))) {
          hidden.add(key);
        }
      }),
    );
    const builtinKeys = new Set(builtin.map((field) => field.key));
    // A custom field never shadows a built-in one (the service refuses such keys at creation).
    const active = custom.filter((field) => !builtinKeys.has(field.key));
    const customFieldsResolved = active.map(resolveCustomField);
    const customKeys = (keep: (field: CustomFieldDef) => boolean) =>
      active.filter(keep).map((field) => field.key);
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
        columns: pick([...definition.list.columns, ...customKeys((f) => f.showInList === true)]),
        defaultSort: sortField,
        pageSizes: pageSizesOf(definition),
        thumbnail: definition.list.thumbnail,
      },
      images: Object.entries(definition.dataColumns ?? {})
        .filter(([, column]) => column.image)
        .map(([column]) => column),
      form: sections,
      custom: customFieldsResolved,
      search: pick([
        ...definition.search,
        ...customKeys((f) => f.searchable === true && fieldTypes[f.type].searchable),
      ]),
      filters: pick([
        ...definition.filters,
        ...customKeys((f) => f.searchable === true && fieldTypes[f.type].operators.length > 0),
      ]),
      access: {
        read,
        create: write && canCreate(definition),
        update: write && canUpdate(definition) && fields.some((field) => field.writable),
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
