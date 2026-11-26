// Typed record-service errors. Messages are i18n keys in messages/*.json (DIRECTRICES 2.5, 4.1):
// a client sees the key, its params and, for invalid input, the field issues — never SQL or a
// stack trace.
import { CoreError, type ErrorParams } from "../errors";

import type { FieldIssue } from "./adapter";

export const recordErrorMessageKeys = {
  unknown_subject: "errors.records.unknownSubject",
  adapter_invalid: "errors.records.adapterInvalid",
  not_found: "errors.records.notFound",
  invalid: "errors.records.invalid",
  locked: "errors.records.locked",
  conflict: "errors.records.conflict",
  stale: "errors.records.stale",
  unsupported: "errors.records.unsupported",
  outbox_without_transaction: "errors.records.outboxWithoutTransaction",
} as const;

export type RecordErrorCode = keyof typeof recordErrorMessageKeys;

export class RecordError extends CoreError<RecordErrorCode> {
  /** Field problems of an `invalid` error, for the form (i18n keys). */
  readonly issues: readonly FieldIssue[];

  constructor(
    code: RecordErrorCode,
    params: ErrorParams = {},
    options?: ErrorOptions & { issues?: readonly FieldIssue[] },
  ) {
    super(code, recordErrorMessageKeys[code], params, options);
    this.issues = options?.issues ?? [];
  }
}
