// Typed data-service errors; messages are i18n keys (DIRECTRICES 2.5, 4.1).
import { CoreError, type ErrorParams } from "../errors";

export const dataErrorMessageKeys = {
  invalid_query: "errors.data.invalidQuery",
} as const;

export type DataErrorCode = keyof typeof dataErrorMessageKeys;

export class DataError extends CoreError<DataErrorCode> {
  constructor(code: DataErrorCode, params: ErrorParams = {}, options?: ErrorOptions) {
    super(code, dataErrorMessageKeys[code], params, options);
  }
}
