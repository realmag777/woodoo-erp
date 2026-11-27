// The MCP server of one request (DIRECTRICES 6.1, 6.2): the official SDK's low-level server with
// two handlers — tools/list and tools/call — over the toolset of the request's actor. Built per
// request (stateless: nothing is kept between requests, so it runs on serverless).
import "server-only";

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import type { ModuleManifest } from "../modules";
import type { ViewContext } from "../views/format";

import { DATA_NOTE, errorAnswer, ToolRefusal, type Answer } from "./answers";
import { createToolset } from "./toolset";

export const MCP_SERVER_NAME = "woodoo";
export const MCP_SERVER_VERSION = "0.1.0";

/** What every client is told on connect (14.6, 6.3). */
export const MCP_INSTRUCTIONS =
  "WooDoo is a small-business ERP. Call `describe` first to see what this key may do. " +
  "Every write tool only previews: show the preview to the user and call `apply` with its " +
  "confirmation_token and count only after the user confirms. " +
  DATA_NOTE;

function result(answer: Answer, isError = false): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(answer, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export interface McpServerDeps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly manifests: readonly Pick<ModuleManifest, "id" | "mcpTools">[];
  readonly context: ViewContext;
}

export function createMcpServer({ engine, actor, manifests, context }: McpServerDeps): Server {
  const server = new Server(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS },
  );
  const toolset = createToolset({ engine, actor, manifests, context });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const tools = await toolset.list();
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema as { type: "object" },
        annotations: {
          title: tool.title,
          readOnlyHint: tool.readOnly,
          destructiveHint: !tool.readOnly,
          idempotentHint: tool.readOnly,
          openWorldHint: false,
        },
      })),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      const tool = await toolset.find(request.params.name);
      // A tool this key may not use answers like one that does not exist (no oracle).
      if (!tool) {
        throw new ToolRefusal(
          "unknown_tool",
          "Unknown tool, or this access key may not use it. Call describe to see the tools.",
        );
      }
      return result(await tool.run(request.params.arguments ?? {}));
    } catch (error) {
      return result(errorAnswer(error, context) as unknown as Answer, true);
    }
  });

  return server;
}
