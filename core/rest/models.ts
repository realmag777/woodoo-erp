// The generated REST endpoints of the models (DIRECTRICES 10.2, 10.9, 1.9): for every enabled model
// a key may carry, `GET /api/v1/<module>/<plural>` (list), `GET …/<id>`, `POST` (create),
// `PATCH …/<id>` (only the fields given), `DELETE …/<id>` (soft). Reads through the data service,
// writes through the record service — the same paths as the web forms — so validation, `visibleTo`
// and `serviceOnly` fields, RLS (key ∩ role), the audit (actor `integration` + key name) and the
// operation history apply unchanged. A single-record write applies directly as one operation
// (10.2), undoable with POST /api/v1/operations/<id>/undo → apply.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { fieldTypes } from "../fields/registry";
import { unknownFieldsRefusal } from "../gateway/fields";
import { centsFilters } from "../gateway/money";
import type { FilterOperator } from "../fields/types";
import { toolModels } from "../mcp/model-tools";
import { canCreate, canDelete, canUpdate } from "../models/registry";
import type { ModelSchema } from "../models/resolver";
import { parseModelSubject, restPath } from "../models/subject";
import type { ModelDefinition } from "../models/types";
import type { RecordRow } from "../data/service";
import type { ViewContext } from "../views/format";

import { RestError } from "./errors";
import { linkHeader, listInputOf } from "./query";

/** The REST path of a model: `crm.contact` → `crm/contacts` (the definition's `plural`). */
export function modelPath(definition: ModelDefinition): string {
  return restPath(
    definition.subject,
    definition.plural ?? `${parseModelSubject(definition.subject).model}s`,
  );
}

/** Models with REST endpoints by path (never the ones no key may carry, 2.6). */
export function restModels(engine: Engine): Map<string, ModelDefinition> {
  return new Map(toolModels(engine).map((definition) => [modelPath(definition), definition]));
}

/** What the generic endpoints may do on a model at all (whoever asks). */
export function genericWrites(definition: ModelDefinition) {
  const generic = !definition.serviceWrites;
  return {
    create: generic && canCreate(definition),
    update: generic && canUpdate(definition),
    delete: generic && canDelete(definition),
  };
}

/** A record as the API returns it: its id and its visible fields by key. */
export function flatRecord(row: Pick<RecordRow, "id" | "values">): Record<string, unknown> {
  return { id: row.id, ...row.values };
}

const versionTag = /^(?:W\/)?"?([0-9]{1,20})"?$/;

/** The `If-Match` version, when given (the stale-write check: 409 when the record changed). */
function expectedVersion(request: Request): string | undefined {
  const header = request.headers.get("if-match");
  if (header === null) return undefined;
  const match = versionTag.exec(header.trim());
  if (!match) {
    throw new RestError("validation_failed", undefined, [
      { field: "If-Match", message: 'the version from ETag, e.g. "1764000000000000"' },
    ]);
  }
  return match[1];
}

/** Every key of the body must be a field the actor sees (the OpenAPI document lists them). */
function checkKeys(schema: ModelSchema, values: Record<string, unknown>, context: ViewContext) {
  const refusal = unknownFieldsRefusal(schema, values, context);
  if (refusal) throw new RestError("validation_failed", refusal.message, refusal.issues);
}

function objectBody(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new RestError("validation_failed", "The body must be a JSON object of field values.");
  }
  return body as Record<string, unknown>;
}

export interface ModelRequest {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly definition: ModelDefinition;
  readonly request: Request;
  readonly url: URL;
  readonly body: unknown;
}

type Level = "read" | "create" | "update" | "delete";

async function allowed(
  { engine, actor, definition }: ModelRequest,
  level: Level,
): Promise<ModelSchema> {
  if (level !== "read" && !genericWrites(definition)[level]) {
    throw new RestError("method_not_allowed");
  }
  const schema = await engine.resolver.getModelSchema(definition.subject, actor);
  if (!schema.access[level]) throw new RestError("forbidden");
  return schema;
}

async function readBack(input: ModelRequest, id: string): Promise<Record<string, unknown>> {
  const found = await input.engine.data.get(input.actor, input.definition.subject, id);
  return found ? flatRecord(found.record) : { id };
}

/** The operator of `filter[field]=value`: equality as the field type offers it. */
function plainOperator(schema: ModelSchema, key: string): FilterOperator {
  const field = schema.field(key);
  const operators = field ? fieldTypes[field.type].operators : [];
  return (["eq", "in", "any"] as const).find((operator) => operators.includes(operator)) ?? "eq";
}

/** `GET /api/v1/<model>`. */
export async function listRecords(input: ModelRequest): Promise<Response> {
  const schema = await allowed(input, "read");
  const parsed = listInputOf(input.url.searchParams, (key) => plainOperator(schema, key));
  // Money filters in integer cents, as the answers (round 2 L03).
  const query = { ...parsed, filters: centsFilters(schema, parsed.filters ?? []) };
  const result = await input.engine.data.list(
    input.actor,
    input.definition.subject,
    query,
    "strict",
  );
  return Response.json(
    {
      data: result.rows.map(flatRecord),
      meta: { total: result.total, page: query.page, per_page: query.pageSize },
    },
    { headers: { Link: linkHeader(input.url, query.page, query.pageSize, result.total) } },
  );
}

/** `GET /api/v1/<model>/<id>`: 404 for an id the key cannot see (IDOR) or a deleted record. */
export async function getRecord(input: ModelRequest, id: string): Promise<Response> {
  await allowed(input, "read");
  const found = await input.engine.data.get(input.actor, input.definition.subject, id);
  if (!found) throw new RestError("not_found");
  return Response.json(
    { data: flatRecord(found.record), meta: { version: found.record.version } },
    { headers: { ETag: `"${found.record.version}"` } },
  );
}

/** `POST /api/v1/<model>`: one operation, answered 201 with the record and the operation id. */
export async function createRecord(input: ModelRequest): Promise<Response> {
  const schema = await allowed(input, "create");
  const values = objectBody(input.body);
  checkKeys(schema, values, input.context);
  const saved = await input.engine.records.save(input.actor, input.definition.subject, {
    values,
  });
  const id = saved.record.id;
  return Response.json(
    { data: await readBack(input, id), meta: { operation_id: saved.operationId } },
    { status: 201, headers: { Location: `/api/v1/${modelPath(input.definition)}/${id}` } },
  );
}

/** `PATCH /api/v1/<model>/<id>`: only the fields given; `If-Match` refuses a stale write. */
export async function updateRecord(input: ModelRequest, id: string): Promise<Response> {
  const schema = await allowed(input, "update");
  const values = objectBody(input.body);
  checkKeys(schema, values, input.context);
  const version = expectedVersion(input.request);
  const saved = await input.engine.records.save(input.actor, input.definition.subject, {
    id,
    values,
    ...(version ? { expectedVersion: version } : {}),
  });
  return Response.json({
    data: await readBack(input, id),
    meta: { operation_id: saved.operationId, changed: saved.changed },
  });
}

/** `DELETE /api/v1/<model>/<id>`: a soft delete, undoable. */
export async function deleteRecord(input: ModelRequest, id: string): Promise<Response> {
  await allowed(input, "delete");
  const removed = await input.engine.records.remove(input.actor, input.definition.subject, id);
  return Response.json({
    data: { id: removed.record.id, deleted: true },
    meta: { operation_id: removed.operationId },
  });
}
