// Module endpoints of the REST API (DIRECTRICES 10.2, 1.7, 2.6):
// - routes enabled modules add through the filter `rest.routes`, each checked against the
//   manifest of the module whose callback first returned it — well-formed, the same method and
//   path declared in its `restRoutes`, the path under `/<module id>/`, a name no core tool and no
//   other route takes. Anything else is dropped and logged, so a faulty module never breaks the API;
// - module actions: the modules' MCP tools (`mcp.tools`, already checked the same way) as
//   `POST /api/v1/actions/<name>` with the tool's arguments as the body — they only preview.
// A key uses either only when its map names it (`tools: { name: true }`) and its permission holds.
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { httpMethods, type FilterTrace } from "../hooks";
import { logger } from "../logger";
import { keyAllows, requireActionNeeds, usableModuleTools } from "../mcp/module-tools";
import { coreToolNames, reservedToolNames } from "../mcp/toolset";
import type { McpToolDefinition, McpToolOutput } from "../mcp/types";
import { MCP_TOOL_NAME } from "../mcp/types";
import type { ModuleManifest } from "../modules";
import { can } from "../permissions/can";
import { permissionLevels } from "../permissions/types";
import type { ViewContext } from "../views/format";

import { RestError } from "./errors";
import { previewResponse } from "./operations";
import type { RestRouteDefinition } from "./types";

type Manifests = readonly Pick<ModuleManifest, "id" | "mcpTools" | "restRoutes">[];

const segment = "(?::[a-z][a-z0-9_]*|[a-z0-9][a-z0-9_-]*)";
export const MODULE_ROUTE_PATH = new RegExp(`^/[a-z][a-z0-9_]*(?:/${segment}){1,6}$`);

const routeSchema = z.object({
  method: z.enum(httpMethods),
  path: z.string().max(200).regex(MODULE_ROUTE_PATH),
  name: z.string().regex(MCP_TOOL_NAME),
  description: z.string().min(1).max(4000),
  requestBody: z.looseObject({ type: z.literal("object") }).optional(),
  permission: z
    .strictObject({
      subject: z.string().max(64),
      level: z.enum(permissionLevels).exclude(["none"]),
    })
    .optional(),
  write: z.boolean(),
  run: z.custom<RestRouteDefinition["run"]>((value) => typeof value === "function"),
});

export interface CheckedRoute {
  readonly owner: string;
  readonly route: RestRouteDefinition;
}

/** The routes of the filter's final value that pass the checks, each with its owner. */
export function checkRestRoutes(
  trace: FilterTrace<"rest.routes">,
  manifests: Manifests,
): CheckedRoute[] {
  const owners = new Map<unknown, string>();
  for (const step of trace.steps) {
    for (const route of Array.isArray(step.value) ? step.value : []) {
      if (!owners.has(route)) owners.set(route, step.owner);
    }
  }
  const declared = new Map(
    manifests.map((manifest) => [
      manifest.id,
      new Set((manifest.restRoutes ?? []).map((route) => `${route.method} ${route.path}`)),
    ]),
  );
  const names = new Set<string>(coreToolNames);
  const seen = new Set<string>();
  const kept: CheckedRoute[] = [];
  for (const candidate of Array.isArray(trace.value) ? trace.value : []) {
    const owner = owners.get(candidate) ?? null;
    const label = `${String((candidate as { method?: unknown })?.method).slice(0, 10)} ${String(
      (candidate as { path?: unknown })?.path,
    ).slice(0, 120)}`;
    const drop = (reason: string) =>
      logger.warn("rest route dropped", { owner, route: label, reason });
    if (!owner) {
      drop("no owner");
      continue;
    }
    const parsed = routeSchema.safeParse(candidate);
    if (!parsed.success) {
      drop("malformed");
      continue;
    }
    const { method, path, name } = parsed.data;
    if (!path.startsWith(`/${owner}/`)) {
      drop("not under the module's path");
      continue;
    }
    if (!declared.get(owner)?.has(`${method} ${path}`)) {
      drop("not declared in the manifest");
      continue;
    }
    if (names.has(name) || seen.has(`${method} ${path}`)) {
      drop("name or path taken");
      continue;
    }
    names.add(name);
    seen.add(`${method} ${path}`);
    kept.push({ owner, route: candidate as RestRouteDefinition });
  }
  return kept;
}

/** The checked routes of the enabled modules. */
export async function moduleRoutes(engine: Engine, manifests: Manifests): Promise<CheckedRoute[]> {
  return checkRestRoutes(await engine.modules.hooks.traceFilters("rest.routes", []), manifests);
}

/** The route `method` + path segments stand for, with its parameters; null when none. */
export function matchRoute(
  routes: readonly CheckedRoute[],
  method: string,
  segments: readonly string[],
): { route: RestRouteDefinition; params: Record<string, string> } | null {
  for (const { route } of routes) {
    if (route.method !== method) continue;
    const parts = route.path.slice(1).split("/");
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const matches = parts.every((part, index) => {
      const value = segments[index] as string;
      if (part.startsWith(":")) {
        params[part.slice(1)] = value;
        return value.length > 0 && value.length <= 200;
      }
      return part === value;
    });
    if (matches) return { route, params };
  }
  return null;
}

/** Module routes and actions the actor may use (the OpenAPI document lists them). */
export async function usableRoutes(
  engine: Engine,
  actor: Actor,
  manifests: Manifests,
): Promise<RestRouteDefinition[]> {
  const usable: RestRouteDefinition[] = [];
  for (const { route } of await moduleRoutes(engine, manifests)) {
    if (route.permission && !(await can(actor, route.permission.subject, route.permission.level))) {
      continue;
    }
    if (await keyAllows(actor, route.name)) usable.push(route);
  }
  return usable;
}

/** The module actions (module MCP tools) the actor may use. */
export function usableActions(
  engine: Engine,
  actor: Actor,
  manifests: Manifests,
): Promise<McpToolDefinition[]> {
  return usableModuleTools(engine, actor, manifests, reservedToolNames(engine));
}

export interface ModuleCall {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly manifests: Manifests;
  readonly body: unknown;
}

/** A module's answer as REST sends it: a preview (token + count) or data. */
async function answer(call: ModuleCall, output: McpToolOutput, write: boolean): Promise<Response> {
  if (output.kind === "preview") {
    return previewResponse(call.engine, call.actor, output.preview, call.context, {
      ...(output.meta ? { meta: output.meta } : {}),
      ...(output.summary === undefined ? {} : { summary: output.summary }),
    });
  }
  // A write answers a preview, never data (13.1).
  if (write) throw new Error("a module write did not answer a preview");
  return Response.json({ data: output.data, ...(output.meta ? { meta: output.meta } : {}) });
}

function argumentsOf(body: unknown): Readonly<Record<string, unknown>> {
  if (body === null) return {};
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new RestError("validation_failed", "The body must be a JSON object of arguments.");
  }
  return body as Record<string, unknown>;
}

/** `POST /api/v1/actions/<name>`: an action the key may not use answers 404, like none. */
export async function runAction(call: ModuleCall, name: string): Promise<Response> {
  const action = (await usableActions(call.engine, call.actor, call.manifests)).find(
    (candidate) => candidate.name === name,
  );
  if (!action) throw new RestError("not_found");
  await requireActionNeeds(call.engine, call.actor, action, call.context);
  const output = await action.run(
    { engine: call.engine, actor: call.actor },
    argumentsOf(call.body),
  );
  return answer(call, output, action.write);
}

/** A module route; null when no route matches (the caller answers 404). */
export async function runModuleRoute(
  call: ModuleCall,
  method: string,
  segments: readonly string[],
  query: URLSearchParams,
): Promise<Response | null> {
  const found = matchRoute(await moduleRoutes(call.engine, call.manifests), method, segments);
  if (!found) return null;
  const { route, params } = found;
  const permitted =
    (!route.permission ||
      (await can(call.actor, route.permission.subject, route.permission.level))) &&
    (await keyAllows(call.actor, route.name));
  if (!permitted) throw new RestError("forbidden");
  const output = await route.run(
    { engine: call.engine, actor: call.actor },
    { params, query, body: call.body },
  );
  return answer(call, output, route.write);
}
