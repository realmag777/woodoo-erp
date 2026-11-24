// Typed refusals of the custom field service (DIRECTRICES 2.5, 4.1): a stable code and an i18n
// key, so the Settings page, MCP (stage 7) and REST (stage 8) explain them the same way.
import { CoreError, type ErrorParams } from "../errors";
import type { FieldIssue } from "../records/adapter";

export const customFieldErrorMessageKeys = {
  not_found: "errors.customFields.notFound",
  not_a_model: "errors.customFields.notAModel",
  invalid: "errors.customFields.invalid",
  key_taken: "errors.customFields.keyTaken",
  type_locked: "errors.customFields.typeLocked",
  option_in_use: "errors.customFields.optionInUse",
  not_archived: "errors.customFields.notArchived",
  too_many_values: "errors.customFields.tooManyValues",
  first_or_last: "errors.customFields.firstOrLast",
  no_change: "errors.customFields.noChange",
  too_many_fields: "errors.customFields.tooManyFields",
} as const;

export type CustomFieldErrorCode = keyof typeof customFieldErrorMessageKeys;

export class CustomFieldError extends CoreError<CustomFieldErrorCode> {
  /** Problems per input field of an `invalid` definition (i18n keys). */
  readonly issues: readonly FieldIssue[];

  constructor(
    code: CustomFieldErrorCode,
    params: ErrorParams = {},
    options?: ErrorOptions & { issues?: readonly FieldIssue[] },
  ) {
    super(code, customFieldErrorMessageKeys[code], params, options);
    this.issues = options?.issues ?? [];
  }
}
