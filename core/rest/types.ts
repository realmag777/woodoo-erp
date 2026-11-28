// Shapes of the REST API (DIRECTRICES 10): the routes a module contributes through the filter
// `rest.routes`. Descriptions are English (read by developers, like the OpenAPI document).
import type { Actor } from "../db/actor";
import type { Engine } from "../engine";
import type { HttpMethod } from "../hooks/registry";
import type { JsonSchemaObject, McpToolOutput } from "../mcp/types";
import type { Permission } from "../permissions/types";

/** What a module route receives: path parameters, the query and the JSON body (or null). */
export interface RestRouteInput {
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly body: unknown;
}

/**
 * A REST route a module contributes through the `rest.routes` filter (10.2). Checked against the
 * manifest of the module whose callback returned it: the same method and path declared in its
 * `restRoutes`, the path under `/<module id>/`. A key uses it only when its map names the route
 * (`tools: { name: true }`, like a module MCP tool) and `permission` holds (key ∩ role).
 */
export interface RestRouteDefinition {
  readonly method: HttpMethod;
  /** Under /api/v1, starting with "/<module id>/"; `:name` segments are parameters. */
  readonly path: string;
  /** Its name in the key map: letters, digits, "_" and "-" (no dots). */
  readonly name: string;
  /** English: what it does, what it changes, its limits (OpenAPI). */
  readonly description: string;
  /** The JSON Schema of the body, when it takes one (OpenAPI). */
  readonly requestBody?: JsonSchemaObject;
  readonly permission?: Permission;
  /** A write route only previews (13.1): it must answer `kind: "preview"`; apply commits. */
  readonly write: boolean;
  run(
    context: { readonly engine: Engine; readonly actor: Actor },
    input: RestRouteInput,
  ): Promise<McpToolOutput>;
}
