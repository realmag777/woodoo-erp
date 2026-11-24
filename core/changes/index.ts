// The change-set engine: preview → token + exact count → apply in batches → undo (DIRECTRICES
// 6.3, 6.4, 13).
export {
  BATCH_SIZE,
  createChangeEngine,
  type ChangeEngine,
  type ChangeEngineDeps,
  type ServicePlanInput,
} from "./engine";
export type { PlanRequest } from "./plan";
export {
  ChangeError,
  changeErrorMessageKeys,
  exclusionMessageKeys,
  type ChangeErrorCode,
} from "./errors";
export { MAX_CHANGE_ITEMS, RESERVED_KINDS } from "./schema";
export type {
  ApplyResult,
  ChangeItemInput,
  ChangeSetInput,
  ExcludedItem,
  ExclusionReason,
  FailedItem,
  FieldChange,
  OverwriteWarning,
  PlannedChangeSet,
  PlannedItem,
  PreviewItem,
  PreviewResult,
  UndoPreviewResult,
} from "./types";
