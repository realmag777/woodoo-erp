// Typed errors of user administration. Messages are i18n keys in messages/*.json (DIRECTRICES
// 2.5, 4.1): the browser gets the localized text, never a message of the Auth server.
import { CoreError, type ErrorParams } from "../errors";

export const usersErrorMessageKeys = {
  rate_limited: "users.errors.rateLimited",
  account_failed: "users.errors.accountFailed",
  email_failed: "users.errors.emailFailed",
  inactive: "users.errors.inactive",
} as const;

export type UsersErrorCode = keyof typeof usersErrorMessageKeys;

export class UsersError extends CoreError<UsersErrorCode> {
  constructor(code: UsersErrorCode, params: ErrorParams = {}, options?: ErrorOptions) {
    super(code, usersErrorMessageKeys[code], params, options);
  }
}
