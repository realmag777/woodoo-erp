// The one error format of the REST API (DIRECTRICES 10.7, 2.5): `{ "error": { "code", "message",
// "details"? } }` with a stable code and its HTTP status; messages in English from the same
// catalogs as the web UI. Never SQL, a stack trace or a value of the request (14.9).
import "server-only";

import { z } from "zod";

import { ChangeError } from "../changes/errors";
import { CoreError } from "../errors";
import { DataError } from "../data/errors";
import { plainParams } from "../gateway/preview";
import { ToolRefusal } from "../gateway/refusal";
import { logger } from "../logger";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { ViewContext } from "../views/format";

/** Stable error codes and their HTTP status (documented in the OpenAPI document). */
export const restErrorStatus = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  conflict: 409,
  locked: 409,
  confirmation_invalid: 409,
  count_mismatch: 409,
  preview_required: 400,
  payload_too_large: 413,
  validation_failed: 422,
  rate_limited: 429,
  internal: 500,
} as const;

export type RestErrorCode = keyof typeof restErrorStatus;
export const restErrorCodes = Object.keys(restErrorStatus) as RestErrorCode[];

const defaultMessages: Record<RestErrorCode, string> = {
  unauthorized:
    "Missing or invalid REST access key. Send Authorization: Bearer wd_rest_… (cookies are " +
    "not accepted).",
  forbidden: "This access key may not do this.",
  not_found: "Not found, or this access key cannot see it.",
  method_not_allowed: "This method is not available on this path.",
  conflict: "The request conflicts with the current state of the record.",
  locked: "The record can no longer change.",
  confirmation_invalid: "The confirmation token is not valid: preview the change again.",
  count_mismatch: "The count does not match the preview.",
  preview_required:
    "Changes to many records go through POST /api/v1/bulk/preview, then " +
    "POST /api/v1/operations/apply with the token and the exact count.",
  payload_too_large: "The request body is too large (1 MB at most).",
  validation_failed: "The request is not valid.",
  rate_limited: "Too many requests. Wait and try again.",
  internal: "The server could not handle the request. Try again later.",
};

export interface RestErrorDetail {
  readonly field: string;
  readonly message: string;
}

export interface RestErrorBody {
  readonly error: {
    readonly code: RestErrorCode;
    readonly message: string;
    readonly details?: readonly RestErrorDetail[];
  };
}

/** A refusal the REST handlers throw themselves. */
export class RestError extends Error {
  constructor(
    readonly code: RestErrorCode,
    message?: string,
    readonly details?: readonly RestErrorDetail[],
    readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(message ?? defaultMessages[code]);
  }
}

/** The JSON response of an error. */
export function errorResponse(
  code: RestErrorCode,
  message: string = defaultMessages[code],
  details?: readonly RestErrorDetail[],
  headers: Readonly<Record<string, string>> = {},
): Response {
  const body: RestErrorBody = {
    error: { code, message, ...(details && details.length > 0 ? { details } : {}) },
  };
  return Response.json(body, {
    status: restErrorStatus[code],
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

const recordCodes: Partial<Record<string, RestErrorCode>> = {
  unknown_subject: "not_found",
  not_found: "not_found",
  invalid: "validation_failed",
  locked: "locked",
  conflict: "conflict",
  stale: "conflict",
  unsupported: "method_not_allowed",
};
const changeCodes: Partial<Record<string, RestErrorCode>> = {
  invalid_change_set: "validation_failed",
  confirmation_invalid: "confirmation_invalid",
  confirmation_used: "confirmation_invalid",
  confirmation_expired: "confirmation_invalid",
  count_mismatch: "count_mismatch",
  stale: "conflict",
  operation_not_found: "not_found",
  undo_of_undo: "conflict",
  already_undone: "conflict",
  not_undoable: "conflict",
  undo_refused: "conflict",
};
const refusalCodes: Partial<Record<string, RestErrorCode>> = {
  forbidden: "forbidden",
  not_found: "not_found",
  unknown_tool: "not_found",
  invalid_input: "validation_failed",
  invalid: "validation_failed",
  too_many: "validation_failed",
  // A filter that is not valid (a money filter in euros instead of cents, round 2).
  invalid_query: "validation_failed",
};

function codeOf(error: CoreError): RestErrorCode | undefined {
  if (error instanceof RecordError) return recordCodes[error.code];
  if (error instanceof ChangeError) return changeCodes[error.code];
  if (error instanceof PermissionError) {
    return error.code === "forbidden"
      ? "forbidden"
      : error.code === "invalid_input"
        ? "validation_failed"
        : undefined;
  }
  if (error instanceof DataError) return "validation_failed";
  return undefined;
}

/** Any error thrown while answering, as the REST error response. */
export function errorFromException(error: unknown, context: ViewContext): Response {
  if (error instanceof RestError) {
    return errorResponse(error.code, error.message, error.details, error.headers);
  }
  if (error instanceof z.ZodError) {
    return errorResponse(
      "validation_failed",
      defaultMessages.validation_failed,
      error.issues.slice(0, 50).map((issue) => ({
        field: issue.path.join(".") || "(body)",
        message: issue.message,
      })),
    );
  }
  if (error instanceof ToolRefusal) {
    const code = refusalCodes[error.code] ?? "internal";
    return errorResponse(code, error.message, error.issues);
  }
  if (error instanceof CoreError) {
    const code = codeOf(error);
    if (code) {
      const params = plainParams(error.params);
      const message =
        error instanceof ChangeError &&
        error.code === "undo_refused" &&
        typeof params.reason === "string"
          ? context.t(params.reason)
          : context.t(error.messageKey, params);
      const details =
        error instanceof RecordError
          ? error.issues.map((issue) => ({
              field: issue.field,
              message: context.t(issue.messageKey, plainParams(issue.params ?? {})),
            }))
          : undefined;
      return errorResponse(code, message, details);
    }
  }
  // Unexpected: logged with its class only; the client gets a generic message.
  logger.error("rest request failed", { error });
  return errorResponse("internal");
}
