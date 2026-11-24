// The JSON Schema of a model for the signed-in person (DIRECTRICES 1.6, 11.2): the same
// generator OpenAPI (stage 8) and the MCP tools (stage 7) use, built per request from the schema
// resolver, so custom fields appear and disappear without a deploy. Refused before anything is
// built when the person may not read the model.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { modelJsonSchema, type JsonSchemaMode } from "../models/json-schema";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";

import type { ViewContext } from "./format";

const log = logger.child({ area: "model-schema" });
const modes: readonly JsonSchemaMode[] = ["read", "create", "update"];

function jsonError(status: number, code: string, message: string): Response {
  return Response.json(
    { error: { code, message } },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function modelSchemaResponse(
  engine: Engine,
  actor: Actor,
  subject: string,
  params: URLSearchParams,
  context: ViewContext,
): Promise<Response> {
  const requested = params.get("mode") ?? "read";
  const mode = modes.find((candidate) => candidate === requested);
  if (!mode) return jsonError(400, "invalid_query", context.t("errors.data.invalidQuery"));
  try {
    const schema = await engine.resolver.getModelSchema(subject, actor);
    if (!schema.access.read) throw new PermissionError("forbidden", { subject, level: "read" });
    return Response.json(modelJsonSchema(schema, mode, context.label), {
      headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) {
    if (error instanceof PermissionError) {
      return jsonError(403, "forbidden", context.t("errors.permissions.forbidden"));
    }
    if (error instanceof RecordError) {
      return jsonError(404, "not_found", context.t("errors.records.notFound"));
    }
    log.error("model schema failed", { subject, error });
    return jsonError(500, "server_error", context.t("views.errors.generic"));
  }
}
