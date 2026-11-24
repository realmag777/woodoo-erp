// Typed permission errors. Messages are i18n keys in messages/*.json (DIRECTRICES 4.1).
import { CoreError, type ErrorParams } from "../errors";

export const permissionErrorMessageKeys = {
  forbidden: "errors.permissions.forbidden",
  invalid_input: "errors.permissions.invalidInput",
  permission_defaults_invalid: "errors.permissions.defaultsInvalid",
} as const;

export type PermissionErrorCode = keyof typeof permissionErrorMessageKeys;

export class PermissionError extends CoreError<PermissionErrorCode> {
  constructor(code: PermissionErrorCode, params: ErrorParams = {}, options?: ErrorOptions) {
    super(code, permissionErrorMessageKeys[code], params, options);
  }
}
