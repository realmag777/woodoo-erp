// Result shapes of the record form and undo actions, shared by the server logic
// (record-actions.ts) and the client components (no server code here).

export interface SaveFormState {
  readonly status: "idle" | "saved" | "unchanged" | "error";
  readonly operationId?: string | null;
  readonly formError?: string;
  /** Localized messages by field key. */
  readonly fieldErrors?: Readonly<Record<string, readonly string[]>>;
  /** The new record's id, when the save created one. */
  readonly recordId?: string;
  /** Changes on every completed save, so the form reacts to each one. */
  readonly savedAt?: number;
  /** The record's version after the save, carried by the next save (stale-write check). */
  readonly version?: string;
  /** The save was refused because someone saved the record meanwhile: the form offers a reload. */
  readonly stale?: boolean;
}

export const initialSaveState: SaveFormState = { status: "idle" };

export interface UndoChangeView {
  readonly field: string;
  /** The value now. */
  readonly current: string;
  /** The value the undo writes back. */
  readonly restored: string;
}

export interface UndoPreviewView {
  readonly status: "ready" | "refused" | "nothing";
  readonly message?: string;
  readonly token?: string;
  readonly count?: number;
  readonly expiresAt?: string;
  readonly items?: readonly {
    readonly title: string;
    /** A record the undo adds (an opposite stock move): its values, not a restore. */
    readonly added?: boolean;
    /** A record the operation created, which the undo removes: named, without values. */
    readonly removed?: boolean;
    readonly changes: readonly UndoChangeView[];
  }[];
  /** Records changed after the operation that the undo overwrites (DIRECTRICES 3.6). */
  readonly overwrites?: readonly { readonly title: string; readonly fields: readonly string[] }[];
  /**
   * What the undo does or cannot do besides the values (the preview's side effects), e.g. ended
   * sessions that a reactivation does not bring back.
   */
  readonly notes?: readonly string[];
}

/**
 * An undo that only deletes what the operation created, or only adds opposite records (a stock
 * move), with nothing changed since: it overwrites nothing, so the warning that it does would only
 * scare (round 2, D1 review, P03).
 */
export function overwritesNothing(view: UndoPreviewView): boolean {
  const items = view.items ?? [];
  if (items.length === 0 || (view.overwrites?.length ?? 0) > 0) return false;
  return items.every((item) => item.removed) || items.every((item) => item.added);
}

/** What deleting a record from its page answers: its operation (for the Undo), or why not. */
export type DeleteState =
  | { readonly status: "deleted"; readonly operationId: string }
  | { readonly status: "error"; readonly message: string };

/** A record an applied undo wrote, with its version after it (core/views/record/written.ts). */
export interface WrittenRecordView {
  readonly subject: string;
  readonly id: string;
  /** `create` for a compensating record (e.g. an opposite stock move). */
  readonly action: "create" | "update" | "delete" | "restore" | "cancel";
  readonly version?: string;
}

export interface ApplyUndoState {
  readonly status: "applied" | "error";
  readonly message: string;
  /**
   * The records the undo wrote (applied only): what the page shows can follow at once — a form's
   * version, a board's card — before the refresh lands, so the next save is not refused as stale.
   */
  readonly records?: readonly WrittenRecordView[];
}
