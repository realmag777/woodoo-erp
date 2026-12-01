// Model definitions (DIRECTRICES 1.6): one declaration per model — fields, list, form, search,
// filters, permissions — from which the core builds the list and record pages, filters, CSV
// export, the record service adapter and (stages 7–8) the MCP tools and REST endpoints.
import type { FormatContext } from "../fields/registry";
import type { FieldDef } from "../fields/types";
import type { PermissionLevel, RequiredLevel, Role } from "../permissions/types";
import type {
  AdapterRecord,
  FieldIssue,
  FieldValues,
  UndoStrategy,
  UndoStrategyContext,
} from "../records/adapter";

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

export type ModelFieldDef = FieldDef & {
  readonly visibleTo?: FieldVisibility;
  /**
   * Written only by the module's own actions (e.g. an order's status, whose moves reserve stock):
   * read-only on every generic surface — forms, the record service, change sets, bulk, MCP, REST
   * — and writable only by a save with `internal` or by a change set of the module's own kind
   * (or an undo).
   */
  readonly serviceOnly?: boolean;
  /** Left out of the CSV export (a column that repeats another one, e.g. an invoice's number). */
  readonly csv?: false;
};

/** What a data column's check returns: the normalised value, or problems as i18n keys. */
export type DataColumnCheck =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly issues: readonly FieldIssue[] };

/**
 * A column of the model that is not a field: a structured value (JSONB) or a reference that the
 * model's own pages write through the record service — e.g. the company's tax rates or its logo.
 * `parse` validates it on every write (server side, DIRECTRICES 2.5); `describe` shows it in the
 * undo preview. It is never listed, filtered, searched, exported, nor part of the generic form,
 * so REST and MCP (built from the fields) do not expose it either.
 */
export interface DataColumnDef {
  /** i18n key of its name in undo previews. */
  readonly label: string;
  /**
   * An image column (core/storage/record-images.ts, built by `imageColumn`): it holds the object
   * name of an uploaded image in a private bucket; the record page shows an image card with
   * upload and removal, `list.thumbnail` may show it, and /api/images serves it to readers.
   */
  readonly image?: ImageColumnSpec;
  /** Stored as JSONB (true) or as text. */
  readonly json: boolean;
  /**
   * `current`: the stored value of the record being updated (undefined for a new record), for
   * rules about what may change.
   */
  parse(value: unknown, current?: unknown): DataColumnCheck;
  describe(value: unknown, context: FormatContext): string;
}

/** A stored column that is not a field, in history: labelled and formatted, or hidden. */
export type HistoryColumnDef =
  "hidden" | { readonly label: string; readonly format: "text" | "datetime" };

/** Where an image column's uploads live and how large they may be (DIRECTRICES 14.5). */
export interface ImageColumnSpec {
  /** A private Storage bucket (no policy for anon or authenticated). */
  readonly bucket: string;
  /** Folder of the random object names inside the bucket, e.g. `products`. */
  readonly folder: string;
  readonly maxBytes: number;
}

export interface ModelDefinition {
  /** `<module>.<model>`, e.g. `crm.contact` (permissions, audit, operations, events). */
  readonly subject: string;
  /** Schema-qualified table, e.g. `app.crm_contacts`; alias `t` in generated SQL. */
  readonly table: string;
  /** Primary key column (uuid); default `id`. */
  readonly idColumn?: string;
  /**
   * i18n keys of the model's names; `create`: what making a new one is called ("Nuevo
   * presupuesto" for an order, which starts as a quotation), for the create page and "New".
   */
  readonly label: { readonly singular: string; readonly plural: string; readonly create?: string };
  /** Machine plural for REST paths (`crm/contacts`); default `<model>s`. */
  readonly plural?: string;
  /** Built-in fields by key (^[a-z][a-z0-9_]{0,39}$), in display order. */
  readonly fields: Readonly<Record<string, ModelFieldDef>>;
  readonly list: {
    readonly columns: readonly string[];
    readonly defaultSort: { readonly field: string; readonly direction: SortDirection };
    /** Default [25, 50, 100]; the first is the default page size (max 200). */
    readonly pageSizes?: readonly number[];
    /** An image data column shown as a small thumbnail before the first column. */
    readonly thumbnail?: string;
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
  /**
   * What the generic surfaces may do. Default: create true, update true, delete = softDelete.
   * `update: false` makes the model append-only (e.g. stock moves, DIRECTRICES 3.5): a written
   * record never changes — no update policy or grant in the database, read-only forms, the
   * record service and change sets refuse updates — so its undo compensates (`undoStrategy`).
   * `create: false` leaves creation to the module's own services (`WriteContext.insert` with
   * `internal`).
   */
  readonly operations?: {
    readonly create?: boolean;
    readonly update?: boolean;
    readonly delete?: boolean;
  };
  /** Default level per role (admin always has `delete`). Synced to the role permissions. */
  readonly permissions?: Readonly<Partial<Record<Exclude<Role, "admin">, PermissionLevel>>>;
  /** May access keys (MCP, REST) be granted this model? Default true (2.6). */
  readonly keyAccess?: boolean;
  /**
   * Written only through its own core service (a module toggle, a role override), which keeps
   * rules the generic paths do not know: forms, change-set previews (MCP, REST, bulk) and the
   * generic record service refuse it; the service saves with `{ internal: true }`. Undo of
   * the service's operations works as for any model.
   */
  readonly serviceWrites?: boolean;
  /**
   * The command palette finds its records by the model's `search` fields and shows their title
   * (docs/design.md 11.1): only for actors who may read the model, under RLS. Needs `recordPath`.
   */
  readonly paletteSearch?: boolean;
  /**
   * The path of the model's bulk editor (a module page on the core's BulkEditorPage): its list's
   * selection bar opens the selection there for people with write and the `bulk` right.
   */
  readonly bulkEditorPath?: string;
  /** Base path of the model's pages: list at the path, record at `<path>/<id>`. */
  readonly recordPath?: string;
  /** Columns that are not fields (see DataColumnDef), by column name. */
  readonly dataColumns?: Readonly<Record<string, DataColumnDef>>;
  /**
   * Other stored columns as history shows them (record timeline, audit page and CSV, undo
   * previews): a label (i18n key) and how the value reads, or `hidden` for bookkeeping people
   * never need (a number's sequence parts, a line's position). A column named nowhere is shown
   * by its key and marked unknown.
   */
  readonly historyColumns?: Readonly<Record<string, HistoryColumnDef>>;
  /**
   * Fields a person may change on their own record — the record whose id is their user id —
   * without write on the model: the record service's `saveOwn`, operation kind `profile_self`
   * (core.user only: the database allows that kind on no other subject).
   */
  readonly selfEdit?: { readonly fields: readonly string[] };
  /**
   * Refusals the database names by constraint (a check or a guard trigger raising with
   * `constraint = '<module>_…'`), with the message people, MCP and REST get — under `field` when
   * one field is at fault (e.g. `crm_deals_lost_reason` → the lost reason). Keys of the module's
   * own catalog.
   */
  readonly constraintMessages?: Readonly<
    Record<string, { readonly messageKey: string; readonly field?: string }>
  >;
  /** An i18n key when a record may no longer change (issued invoice, 9.2). */
  readonly lockedReason?: (record: AdapterRecord) => string | null;
  /**
   * An i18n key when a record's form is read-only although the module's own actions still move it
   * (a confirmed order: only its status changes, through its actions). The record page shows the
   * form read-only with the reason; the database refuses other writes (the module's guard).
   */
  readonly formLockedReason?: (record: AdapterRecord) => string | null;
  /**
   * The order in which records this model writes are created in one transaction (e.g. a stock
   * move's product): an undo writes its compensating records sorted by it, so two concurrent
   * writers take their per-key locks in the same order and never deadlock. Field-keyed values.
   */
  readonly writeOrder?: (values: Readonly<Record<string, unknown>>) => string;
  readonly undoStrategy?: (
    record: AdapterRecord,
    before: FieldValues,
    after: FieldValues,
    context: UndoStrategyContext,
  ) => UndoStrategy;
}
