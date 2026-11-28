// Shapes of the MCP gateway (DIRECTRICES 6): the tools a module contributes through the filter
// `mcp.tools`, and what a tool answers. Tool names, titles and descriptions are English: they
// are read by the AI client, not shown to people (stage 7 simplification).
import type { PreviewResult } from "../changes/types";
import type { Actor } from "../db/actor";
import type { Engine } from "../engine";
import type { Permission } from "../permissions/types";

/** MCP tool names: letters, digits, "_" and "-" only — no dots (DIRECTRICES 6.2). */
export const MCP_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/;

/** A JSON Schema of a tool's arguments (always an object). */
export interface JsonSchemaObject {
  readonly type: "object";
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
  readonly [keyword: string]: unknown;
}

/** Who calls a tool and with which engine. */
export interface McpToolContext {
  readonly engine: Engine;
  readonly actor: Actor;
}

/**
 * What a tool answers: records (always returned marked as untrusted data, 14.6) or the preview
 * of a write (the gateway adds the confirmation step, 6.3). `meta` holds plain facts the tool
 * states itself (counts, ids), never record content.
 */
export type McpToolOutput =
  | {
      readonly kind: "data";
      readonly data: unknown;
      readonly meta?: Readonly<Record<string, string | number | boolean | null>>;
    }
  | {
      readonly kind: "preview";
      readonly preview: PreviewResult;
      readonly meta?: Readonly<Record<string, string | number | boolean | null>>;
      /** The change in the tool's own words (lines, totals): returned inside `data`. */
      readonly summary?: unknown;
    };

/** An MCP tool a module contributes through the `mcp.tools` filter (DIRECTRICES 6.2). */
export interface McpToolDefinition {
  /** Matches MCP_TOOL_NAME and is declared in the owner's manifest `mcpTools`. */
  readonly name: string;
  /** Short English title. */
  readonly title?: string;
  /** English: what it does, what it changes, its limits (6.5). */
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  /** Checked with app.can (key ∩ role); the key must also name the tool in its map. */
  readonly permission?: Permission;
  /** A write tool only previews: it must answer `kind: "preview"` (6.3). */
  readonly write: boolean;
  /**
   * Rights the action needs besides `permission` (on its own and other modules' models, e.g. read
   * on the products and stock moves inventory touches when an order is confirmed): a key without
   * one of them is refused before the preview, with a message that names it, instead of failing
   * later (carried over from 8a).
   */
  readonly needs?: readonly Permission[];
  run(context: McpToolContext, input: Readonly<Record<string, unknown>>): Promise<McpToolOutput>;
}
