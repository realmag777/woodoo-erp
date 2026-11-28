// Change sets (DIRECTRICES 6.3, 13): what a caller asks to change, what the engine plans after
// reading and validating, and what preview, apply and undo return.
import type { PreviewSideEffect, RecordAction } from "../hooks";
import type { ErrorParams } from "../errors";
import type { FieldIssue } from "../records/adapter";
import type { OperationSummary } from "../records/operations";

/** One requested change. `subject` defaults to the change set's subject. */
export type ChangeItemInput =
  | {
      readonly op: "update";
      readonly subject?: string;
      readonly id: string;
      readonly patch: Readonly<Record<string, unknown>>;
      /** The values the caller saw (grid "before"); differences are flagged, not refused. */
      readonly expected?: Readonly<Record<string, unknown>>;
      /**
       * The record's version the caller saw (`RecordRow.version`): a record written since is
       * flagged `changedSinceLoaded` — the same version the record service's stale-write check
       * compares (a single save refuses; a change set flags, and the preview shows it).
       */
      readonly expectedVersion?: string;
    }
  | {
      readonly op: "create";
      readonly subject?: string;
      readonly values: Readonly<Record<string, unknown>>;
    }
  | { readonly op: "delete"; readonly subject?: string; readonly id: string };

export interface ChangeSetInput {
  readonly subject: string;
  /**
   * Operation kind: `save` (the default for one item) or `bulk` (for more); anything else is
   * refused. A module's own kind goes through `previewPlan` (changes/schema.ts GENERIC_KINDS).
   */
  readonly kind?: string;
  readonly summary?: OperationSummary;
  /**
   * Refuse the apply (`stale`) when any record changed between preview and apply, instead of
   * applying over the change with its current values. For changes computed from the values the
   * preview showed (a bulk "+10 %"), where applying over a colleague's write would lose it.
   */
  readonly unchangedOnly?: boolean;
  readonly items: readonly ChangeItemInput[];
}

/** A write the engine planned: validated, known to change something, stored in the preview. */
export type PlannedItem =
  | {
      readonly op: "update";
      readonly subject: string;
      readonly id: string;
      /** Only the columns that change. */
      readonly patch: Readonly<Record<string, unknown>>;
      /** Values of those columns at preview time (to report changes before apply). */
      readonly before: Readonly<Record<string, unknown>>;
    }
  | {
      readonly op: "create";
      readonly subject: string;
      /** The validated values in stored form (by column). */
      readonly values: Readonly<Record<string, unknown>>;
      /**
       * The new record's id, chosen by a module's own change set (`previewPlan`) so other items
       * of the same set can point at it (an order and its lines). Never from caller input.
       */
      readonly id?: string;
    }
  | { readonly op: "delete"; readonly subject: string; readonly id: string }
  /** Undo: write the operation's before-values back. */
  | {
      readonly op: "restore";
      readonly subject: string;
      readonly id: string;
      readonly values: Readonly<Record<string, unknown>>;
    }
  /** Undo of a create. */
  | { readonly op: "cancel_create"; readonly subject: string; readonly id: string }
  /** Removes custom field values (hard delete of a custom field, DIRECTRICES 11.6). */
  | {
      readonly op: "unset_custom";
      readonly subject: string;
      readonly id: string;
      readonly keys: readonly string[];
    }
  /**
   * Undo of an unset_custom: puts the removed values back (a per-key patch of `custom`), also
   * into a soft-deleted record, which stays deleted.
   */
  | {
      readonly op: "restore_custom";
      readonly subject: string;
      readonly id: string;
      readonly values: { readonly custom: Readonly<Record<string, unknown>> };
    };

export type PlannedOp = PlannedItem["op"];

export interface PlannedChangeSet {
  readonly kind: string;
  readonly subject: string;
  readonly summary: OperationSummary;
  readonly undoOf?: string;
  /** See `ChangeSetInput.unchangedOnly`; stored with the preview (and in its hash). */
  readonly unchangedOnly?: true;
  readonly items: readonly PlannedItem[];
}

export interface FieldChange {
  readonly field: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** One applicable record of a preview. */
export interface PreviewItem {
  /** Position in the requested change set (or in the undo plan). */
  readonly index: number;
  readonly subject: string;
  readonly op: PlannedOp;
  readonly id: string | null;
  readonly title?: string;
  readonly changes: readonly FieldChange[];
  /** The record differs from what the caller saw (`expected`): before-values are current. */
  readonly changedSinceLoaded?: boolean;
}

export type ExclusionReason = "not_found" | "deleted" | "locked" | "invalid" | "no_change";

/** A requested change that is not applicable, with its reason (not counted). */
export interface ExcludedItem {
  readonly index: number;
  readonly subject: string;
  readonly id: string | null;
  readonly reason: ExclusionReason;
  /** i18n key of the reason. */
  readonly messageKey: string;
  readonly params?: ErrorParams;
  readonly issues?: readonly FieldIssue[];
}

export interface PreviewResult {
  readonly previewId: string | null;
  /** The confirmation token, shown once; null when nothing is applicable. */
  readonly token: string | null;
  /** Number of applicable records: apply needs exactly this number. */
  readonly count: number;
  readonly items: readonly PreviewItem[];
  readonly excluded: readonly ExcludedItem[];
  readonly sideEffects: readonly PreviewSideEffect[];
  readonly expiresAt: Date | null;
}

/** A record an undo would overwrite: it changed after the operation (DIRECTRICES 3.6). */
export interface OverwriteWarning {
  readonly subject: string;
  readonly recordId: string;
  readonly title?: string;
  readonly fields: readonly string[];
  readonly operationIds: readonly string[];
}

export interface UndoPreviewResult extends PreviewResult {
  readonly operationId: string;
  readonly overwrites: readonly OverwriteWarning[];
}

export interface FailedItem {
  readonly index: number;
  readonly id: string | null;
  /** i18n key. */
  readonly reason: string;
}

export interface ApplyResult {
  readonly operationId: string;
  readonly status: "applied" | "partial" | "failed";
  /** Records written. */
  readonly applied: number;
  readonly batches: number;
  /** The items of the failed batch (rolled back) — empty unless partial or failed. */
  readonly failed: readonly FailedItem[];
  /** Items after the failed batch, never attempted. */
  readonly notAttempted: number;
  /** Records whose values changed between preview and apply (applied with current values). */
  readonly changedSincePreview: readonly string[];
  /** For an undo: the operation it undid. */
  readonly undoOf?: string;
  /** Per written record: what happened (ids of created records included). */
  readonly written: readonly {
    readonly subject: string;
    readonly id: string;
    readonly action: RecordAction;
    /** The record's version after the write (stale-write check: what the next save carries). */
    readonly version?: string;
  }[];
}
