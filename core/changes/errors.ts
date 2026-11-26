// Typed refusals of the change-set engine (DIRECTRICES 6.3): every way a preview, apply or undo
// can be refused has its own code and i18n key, so the UI, MCP and REST explain it the same way.
import { CoreError, type ErrorParams } from "../errors";

export const changeErrorMessageKeys = {
  invalid_change_set: "errors.changes.invalidChangeSet",
  confirmation_invalid: "errors.changes.confirmationInvalid",
  confirmation_used: "errors.changes.confirmationUsed",
  confirmation_expired: "errors.changes.confirmationExpired",
  count_mismatch: "errors.changes.countMismatch",
  stale: "errors.changes.stale",
  operation_not_found: "errors.changes.operationNotFound",
  undo_of_undo: "errors.changes.undoOfUndo",
  already_undone: "errors.changes.alreadyUndone",
  not_undoable: "errors.changes.notUndoable",
  undo_refused: "errors.changes.undoRefused",
} as const;

export type ChangeErrorCode = keyof typeof changeErrorMessageKeys;

export class ChangeError extends CoreError<ChangeErrorCode> {
  constructor(code: ChangeErrorCode, params: ErrorParams = {}, options?: ErrorOptions) {
    super(code, changeErrorMessageKeys[code], params, options);
  }
}

/** i18n keys of the reasons a requested change is excluded from a preview. */
export const exclusionMessageKeys = {
  not_found: "changes.excluded.notFound",
  deleted: "changes.excluded.deleted",
  locked: "changes.excluded.locked",
  invalid: "changes.excluded.invalid",
  no_change: "changes.excluded.noChange",
} as const;

/** i18n keys of the reasons undo refuses an operation as a whole. */
export const undoRefusalKeys = {
  hardDelete: "changes.undo.hardDelete",
  notSupported: "changes.undo.notSupported",
  recordMissing: "changes.undo.recordMissing",
  nothingLeft: "changes.undo.nothingLeft",
  othersCreation: "changes.undo.othersCreation",
} as const;

/** i18n key of a batch that failed for a reason other than an excluded record. */
export const batchFailedKey = "changes.apply.batchFailed";

/** i18n key of a record a `unchangedOnly` change set found changed since its preview. */
export const changedSincePreviewKey = "changes.excluded.changed";
