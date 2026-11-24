// Model definitions (DIRECTRICES 1.6): one declaration per model — fields, list, form, search,
// filters, permissions — from which the core builds the list and record pages, filters, CSV
// export, the record service adapter and (stages 7–8) the MCP tools and REST endpoints.
import type { FieldDef } from "../fields/types";
import type { PermissionLevel, RequiredLevel, Role } from "../permissions/types";
import type { AdapterRecord, FieldValues, UndoStrategy } from "../records/adapter";

export type SortDirection = "asc" | "desc";

export interface FormSection {
  /** i18n key of the section title (a fieldset legend). */
  readonly title: string;
  readonly description?: string;
  /** Rows of field keys; two keys in a row share it on screens from 768 px (design.md 11.4). */
  readonly rows: readonly (readonly string[])[];
}

/** A field shown only to actors with this permission (e.g. a cost price). */
export interface FieldVisibility {
  readonly subject: string;
  readonly level: RequiredLevel;
}

export type ModelFieldDef = FieldDef & { readonly visibleTo?: FieldVisibility };

export interface ModelDefinition {
  /** `<module>.<model>`, e.g. `crm.contact` (permissions, audit, operations, events). */
  readonly subject: string;
  /** Schema-qualified table, e.g. `app.crm_contacts`; alias `t` in generated SQL. */
  readonly table: string;
  /** Primary key column (uuid); default `id`. */
  readonly idColumn?: string;
  /** i18n keys of the model's names. */
  readonly label: { readonly singular: string; readonly plural: string };
  /** Machine plural for REST paths (`crm/contacts`); default `<model>s`. */
  readonly plural?: string;
  /** Built-in fields by key (^[a-z][a-z0-9_]{0,39}$), in display order. */
  readonly fields: Readonly<Record<string, ModelFieldDef>>;
  readonly list: {
    readonly columns: readonly string[];
    readonly defaultSort: { readonly field: string; readonly direction: SortDirection };
    /** Default [25, 50, 100]; the first is the default page size (max 200). */
    readonly pageSizes?: readonly number[];
  };
  readonly form: { readonly sections: readonly FormSection[] };
  /** Fields of the free-text search. */
  readonly search: readonly string[];
  /** Fields offered as filters. */
  readonly filters: readonly string[];
  /** The field that names a record (headers, previews, relations). */
  readonly titleField: string;
  /** A choice field shown as a status badge. */
  readonly statusField?: string;
  /** Records are soft-deleted (`deleted_at`); hard deletes never happen through the engine. */
  readonly softDelete: boolean;
  /** What the generic surfaces may do. Default: create true, delete = softDelete. */
  readonly operations?: { readonly create?: boolean; readonly delete?: boolean };
  /** Default level per role (admin always has `delete`). Synced to the role permissions. */
  readonly permissions?: Readonly<Partial<Record<Exclude<Role, "admin">, PermissionLevel>>>;
  /** May access keys (MCP, REST) be granted this model? Default true (2.6). */
  readonly keyAccess?: boolean;
  /** Base path of the model's pages: list at the path, record at `<path>/<id>`. */
  readonly recordPath?: string;
  /** An i18n key when a record may no longer change (issued invoice, 9.2). */
  readonly lockedReason?: (record: AdapterRecord) => string | null;
  readonly undoStrategy?: (
    record: AdapterRecord,
    before: FieldValues,
    after: FieldValues,
  ) => UndoStrategy;
}
