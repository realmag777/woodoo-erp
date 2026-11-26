// Record service, operations and the model adapter port (DIRECTRICES 1.9, 3.4, 3.6).
export {
  createAdapterRegistry,
  requireAdapter,
  type AdapterRecord,
  type AdapterSource,
  type FieldIssue,
  type FieldValues,
  type ModelAdapter,
  type UndoStrategy,
  type ValidationContext,
  type ValidationMode,
  type ValidationResult,
} from "./adapter";
export {
  createWriteContext,
  emitRecordSaved,
  isWriteContext,
  type InsertInOperation,
  type InsertOptions,
  type WriteContext,
} from "./context";
export { RecordError, recordErrorMessageKeys, type RecordErrorCode } from "./errors";
export {
  beginOperation,
  finishOperation,
  isOperationKind,
  markUndone,
  readOperation,
  resumeOperation,
  type OperationReport,
  type OperationRow,
  type OperationStart,
  type OperationStatus,
  type OperationSummary,
} from "./operations";
export { createPostgresOutbox } from "./outbox";
export {
  checkVersion,
  createRecordService,
  type RecordService,
  type RecordServiceDeps,
  type InternalInsertInput,
  type OperationInput,
  type OperationResult,
  type RemoveResult,
  type SaveInput,
  type SaveOptions,
  type SaveResult,
} from "./service";
