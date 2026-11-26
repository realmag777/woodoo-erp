// What the bulk editor (docs/design.md 3, 11.7; DIRECTRICES 13) and the server say to each other:
// pages of grid rows, a preview request — pending cell edits, or an operation on a selection by
// hand or by filter — the server's preview, the apply report and the operation history. Plain
// data, shared by the server logic (service.ts) and the client components.
import type { BulkOperation } from "../../changes/bulk-ops";
import type { WrittenRecordView } from "../save-state";

/** One record as the grid shows it: values by field key (canonical), its version. */
export interface GridRow {
  readonly id: string;
  readonly version: string;
  readonly title: string;
  readonly values: Readonly<Record<string, unknown>>;
}

/** A page of the grid (rows in the list's order from `offset`). */
export interface GridPage {
  readonly offset: number;
  readonly rows: readonly GridRow[];
  /** Records matching the filter. */
  readonly total: number;
  /** Titles of related records by id (relation cells). */
  readonly titles: Readonly<Record<string, string>>;
}

/** Rows per page the grid loads as it scrolls (the data service's page limit). */
export const GRID_PAGE_SIZE = 200;

/** At most this many records in one bulk change (the change-set engine's own limit). */
export const BULK_MAX_RECORDS = 10_000;

/** Custom fields the column chooser adds to the grid, at most (docs/design.md 3.2). */
export const MAX_CUSTOM_COLUMNS = 2;

/** Records whose count must be typed to confirm (docs/design.md 3.7). */
export const TYPED_COUNT_FROM = 51;

/** A selection: by hand (ids), or every record matching the filter (decided on the server). */
export type BulkSelection =
  | { readonly kind: "ids"; readonly ids: readonly string[] }
  | {
      readonly kind: "filter";
      /** The list's search params (q, filters): the server finds the records. */
      readonly query: string;
    };

/** A pending cell edit: the record, the version it was loaded with, new values by field key. */
export interface PendingEdit {
  readonly id: string;
  readonly version: string;
  readonly values: Readonly<Record<string, unknown>>;
}

export type BulkPreviewRequest =
  | { readonly subject: string; readonly mode: "edits"; readonly edits: readonly PendingEdit[] }
  | {
      readonly subject: string;
      readonly mode: "operation";
      readonly selection: BulkSelection;
      /** Versions of the selected rows the grid had loaded ("changed since loaded"). */
      readonly versions: Readonly<Record<string, string>>;
      readonly operation: BulkOperation;
    };

export interface PreviewChangeView {
  readonly field: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
  /** For numbers and money: the difference, signed and formatted ("+0,99 €"). */
  readonly delta?: string;
}

export interface PreviewRecordView {
  readonly id: string;
  readonly title: string;
  /** Written by someone else since the grid loaded it: `before` is the current value. */
  readonly changedSinceLoaded: boolean;
  readonly changes: readonly PreviewChangeView[];
}

export interface ExcludedRecordView {
  readonly id: string | null;
  readonly title: string;
  readonly reason: string;
}

export interface BulkPreviewView {
  readonly status: "ready" | "empty" | "error";
  readonly message?: string;
  readonly token?: string;
  /** Applicable records: apply needs exactly this number. */
  readonly count: number;
  readonly changes: number;
  readonly expiresAt?: string;
  readonly records: readonly PreviewRecordView[];
  readonly excluded: readonly ExcludedRecordView[];
  /** How many of `records` changed since loaded. */
  readonly changedSinceLoaded: number;
  /** An error a new preview resolves (the records changed, the confirmation is spent). */
  readonly refresh?: boolean;
}

export interface BulkApplyView {
  readonly status: "applied" | "partial" | "failed" | "error";
  readonly message: string;
  /** The error is resolved by a new preview (records changed since it, confirmation spent). */
  readonly refresh?: boolean;
  readonly applied: number;
  readonly batches: number;
  readonly failed: readonly ExcludedRecordView[];
  readonly notAttempted: number;
  readonly operationId?: string;
  /** What the apply wrote, with the new versions (the grid follows at once). */
  readonly records?: readonly WrittenRecordView[];
}

export interface BulkHistoryRow {
  readonly id: string;
  /** ISO instant. */
  readonly at: string;
  readonly when: string;
  readonly who: string;
  readonly actorType: string;
  readonly summary: string;
  readonly records: number;
  readonly status: string;
  readonly statusKey: "applied" | "partial" | "failed" | "undone" | "applying";
  /** The operation may be undone by this person now. */
  readonly undoable: boolean;
}

export interface BulkHistoryView {
  readonly rows: readonly BulkHistoryRow[];
  readonly page: number;
  readonly hasMore: boolean;
}
