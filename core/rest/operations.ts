// Previewed changes through REST (DIRECTRICES 13.1, 3.6, 10.2): `POST /api/v1/bulk/preview` (one
// operation on many records), `POST /api/v1/actions/<name>` (a module action such as confirming an
// order, the module's MCP tool previews), `POST /api/v1/operations/<id>/undo` (the undo of an
// operation) — each answers a preview with a token and the exact count — and
// `POST /api/v1/operations/apply` `{ token, count }`, the one endpoint that commits a preview.
import "server-only";

import { z } from "zod";

import type { PreviewResult, UndoPreviewResult } from "../changes/types";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import { previewBulk } from "../gateway/bulk";
import { previewContent } from "../gateway/preview";
import { can } from "../permissions/can";
import type { ViewContext } from "../views/format";

import { RestError } from "./errors";

export interface OperationRequest {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly body: unknown;
}

/** A preview as REST answers it: the token and exact count `operations/apply` needs. */
export async function previewResponse(
  engine: Engine,
  actor: Actor,
  preview: PreviewResult | UndoPreviewResult,
  context: ViewContext,
  extra: { meta?: Record<string, unknown>; summary?: unknown } = {},
): Promise<Response> {
  const content = await previewContent(engine, actor, preview, context);
  return Response.json({
    data: {
      token: content.token,
      count: content.count,
      expires_at: content.expiresAt,
      items: content.records,
      excluded: content.excluded,
      side_effects: content.sideEffects,
      ...(content.overwrites.length > 0 ? { later_changes_overwritten: content.overwrites } : {}),
      ...(extra.summary === undefined ? {} : { summary: extra.summary }),
    },
    meta: { status: content.ready ? "preview" : "nothing_to_apply", ...extra.meta },
  });
}

/** The models the actor may change in bulk: write and `bulk`, generic writes only. */
async function bulkModels(engine: Engine, actor: Actor, subjects: readonly string[]) {
  if (!(await can(actor, "bulk", "write"))) return [];
  const models: string[] = [];
  for (const subject of subjects) {
    if (engine.models.get(subject)?.serviceWrites) continue;
    const schema = await engine.resolver.getModelSchema(subject, actor).catch(() => null);
    if (schema?.access.update) models.push(subject);
  }
  return models;
}

/** `POST /api/v1/bulk/preview`. */
export async function bulkPreview(
  input: OperationRequest,
  subjects: readonly string[],
): Promise<Response> {
  const models = await bulkModels(input.engine, input.actor, subjects);
  if (models.length === 0) throw new RestError("forbidden");
  const outcome = await previewBulk(input.engine, input.actor, input.context, models, input.body);
  const meta = { model: outcome.model, matched: outcome.matched, skipped: outcome.skipped };
  if (outcome.kind === "nothing") {
    return Response.json({
      data: { token: null, count: 0, expires_at: null, items: [], excluded: [], side_effects: [] },
      meta: { status: "nothing_to_apply", ...meta },
    });
  }
  return previewResponse(input.engine, input.actor, outcome.preview, input.context, { meta });
}

const applyBody = z.strictObject({
  token: z.string().max(200),
  count: z.int().min(1).max(1_000_000),
});

/** `POST /api/v1/operations/apply`: a wrong count, a used, expired or foreign token is refused. */
export async function applyPreview(input: OperationRequest): Promise<Response> {
  const args = applyBody.parse(input.body);
  const result = await input.engine.changes.apply(input.actor, args.token, args.count);
  return Response.json({
    data: {
      status: result.status,
      operation_id: result.operationId,
      applied: result.applied,
      ...(result.undoOf ? { undo_of: result.undoOf } : {}),
      written: result.written.map((item) => ({
        model: item.subject,
        id: item.id,
        action: item.action,
      })),
      failed: result.failed.map((item) => ({
        index: item.index,
        id: item.id,
        message: input.context.t(item.reason),
      })),
      not_attempted: result.notAttempted,
      changed_since_preview: result.changedSincePreview,
    },
  });
}

/** `POST /api/v1/operations/<id>/undo`: the preview of the undo (needs the `undo` capability). */
export async function undoPreview(input: OperationRequest, operationId: string): Promise<Response> {
  if (!z.uuid().safeParse(operationId).success) throw new RestError("not_found");
  if (!(await can(input.actor, "undo", "write"))) throw new RestError("forbidden");
  const preview = await input.engine.changes.previewUndo(input.actor, operationId);
  return previewResponse(input.engine, input.actor, preview, input.context, {
    meta: { undo_of: operationId },
  });
}
