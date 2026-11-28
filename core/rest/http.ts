// The HTTP side of /api/v1 (DIRECTRICES 10): one route handler dispatching to the generated model
// endpoints, the previewed changes, the module actions and routes, and the OpenAPI document.
// Every request but the document is authenticated by a REST key first (core/rest/auth.ts) and
// runs as its actor (integration), so RLS applies with key ∩ role; bodies are JSON objects of at
// most 1 MB. Errors share one JSON format (core/rest/errors.ts); answers are never cached.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { mcpTextContext } from "../mcp/text";
import type { ModuleManifest } from "../modules";
import { bearerToken } from "../auth/request";

import { authenticateRest, type RestCaller } from "./auth";
import { errorFromException, RestError } from "./errors";
import { runAction, runModuleRoute } from "./module-routes";
import {
  createRecord,
  deleteRecord,
  getRecord,
  listRecords,
  restModels,
  updateRecord,
  type ModelRequest,
} from "./models";
import { openApiDocument } from "./openapi";
import { applyPreview, bulkPreview, undoPreview, type OperationRequest } from "./operations";

const MAX_BODY_BYTES = 1_000_000;
const PREFIX = "/api/v1/";

export interface RestHttpDeps {
  readonly engine: () => Promise<Engine>;
  readonly manifests: readonly ModuleManifest[];
}

/** The JSON body of a write (null for GET and DELETE). */
async function readBody(request: Request): Promise<unknown> {
  if (request.method === "GET" || request.method === "DELETE") return null;
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) throw new RestError("payload_too_large");
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw new RestError("payload_too_large");
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new RestError("validation_failed", "The request body is not valid JSON.");
  }
}

/** Path segments under /api/v1 (decoded; an empty or malformed segment answers 404). */
function segmentsOf(url: URL): string[] {
  const rest = url.pathname.startsWith(PREFIX) ? url.pathname.slice(PREFIX.length) : "";
  const parts = rest.replace(/\/+$/, "").split("/");
  return parts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
}

interface Call {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly request: Request;
  readonly url: URL;
  readonly body: unknown;
  readonly segments: readonly string[];
  readonly manifests: readonly ModuleManifest[];
}

const context = (manifests: readonly ModuleManifest[]) => mcpTextContext(manifests);

async function dispatch(call: Call): Promise<Response> {
  const { engine, actor, request, segments, manifests } = call;
  const method = request.method;
  const text = context(manifests);
  const operation: OperationRequest = { engine, actor, context: text, body: call.body };
  const only = (wanted: string) => {
    if (method !== wanted)
      throw new RestError("method_not_allowed", undefined, undefined, { Allow: wanted });
  };
  const [first, second, third, ...more] = segments;

  if (first === "bulk" && second === "preview" && segments.length === 2) {
    only("POST");
    return bulkPreview(
      operation,
      [...restModels(engine).values()].map((definition) => definition.subject),
    );
  }
  if (first === "operations" && second === "apply" && segments.length === 2) {
    only("POST");
    return applyPreview(operation);
  }
  if (first === "operations" && second && third === "undo" && segments.length === 3) {
    only("POST");
    return undoPreview(operation, second);
  }
  if (first === "actions" && second && segments.length === 2) {
    only("POST");
    return runAction({ engine, actor, context: text, manifests, body: call.body }, second);
  }

  const definition = first && second ? restModels(engine).get(`${first}/${second}`) : undefined;
  if (definition && more.length === 0) {
    const model: ModelRequest = {
      engine,
      actor,
      context: text,
      definition,
      request,
      url: call.url,
      body: call.body,
    };
    if (third === undefined) {
      if (method === "GET") return listRecords(model);
      if (method === "POST") return createRecord(model);
      // Many records at once only with a preview (13.1).
      if (method === "PATCH" || method === "DELETE") throw new RestError("preview_required");
      throw new RestError("method_not_allowed", undefined, undefined, { Allow: "GET, POST" });
    }
    if (method === "GET") return getRecord(model, third);
    if (method === "PATCH") return updateRecord(model, third);
    if (method === "DELETE") return deleteRecord(model, third);
    throw new RestError("method_not_allowed", undefined, undefined, {
      Allow: "GET, PATCH, DELETE",
    });
  }

  const routed = await runModuleRoute(
    { engine, actor, context: text, manifests, body: call.body },
    method,
    segments,
    call.url.searchParams,
  );
  if (routed) return routed;
  throw new RestError("not_found");
}

function finish(response: Response, headers: Readonly<Record<string, string>>): Response {
  response.headers.set("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  return response;
}

/** `GET /api/v1/openapi.json`: the key's own view with a key, the public shape without one. */
async function openApi(request: Request, deps: RestHttpDeps): Promise<Response> {
  const engine = await deps.engine();
  const caller = bearerToken(request) ? await authenticateRest(request) : null;
  const document = await openApiDocument(
    engine,
    caller?.actor ?? null,
    deps.manifests,
    context(deps.manifests),
  );
  return finish(Response.json(document), caller?.headers ?? {});
}

/** Answers one request to /api/v1/…. */
export async function handleRestRequest(request: Request, deps: RestHttpDeps): Promise<Response> {
  let caller: RestCaller | null = null;
  try {
    const url = new URL(request.url);
    const segments = segmentsOf(url);
    if (segments.some((segment) => segment === "")) throw new RestError("not_found");
    if (segments.length === 1 && segments[0] === "openapi.json") {
      if (request.method !== "GET") throw new RestError("method_not_allowed");
      return await openApi(request, deps);
    }
    caller = await authenticateRest(request);
    const body = await readBody(request);
    const engine = await deps.engine();
    const response = await dispatch({
      engine,
      actor: caller.actor,
      request,
      url,
      body,
      segments,
      manifests: deps.manifests,
    });
    return finish(response, caller.headers);
  } catch (error) {
    // Ids and the error class only; never the request body or its headers (14.9).
    return finish(errorFromException(error, context(deps.manifests)), caller?.headers ?? {});
  }
}
