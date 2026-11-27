// An MCP client for tests (DIRECTRICES 6, 8.1): the official SDK client over Streamable HTTP,
// whose fetch hands each request to the gateway's handler (core/mcp/http.ts) — the same code the
// route /api/mcp runs — with the test's engine.
import { randomInt } from "node:crypto";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import type { Engine } from "@/core/engine";
import { handleMcpRequest } from "@/core/mcp/http";
import { modules } from "@/modules";

export const MCP_URL = "http://127.0.0.1:3300/api/mcp";

/** A client IP of its own per test, so failed-auth limits of one test never touch another. */
export function testIp(): string {
  return `10.${randomInt(0, 255)}.${randomInt(0, 255)}.${randomInt(1, 254)}`;
}

export function gateway(engine: Engine, manifests = modules) {
  return (request: Request) => handleMcpRequest(request, { engine: async () => engine, manifests });
}

export async function connectMcp(
  engine: Engine,
  key: string,
  options: { ip?: string; manifests?: typeof modules } = {},
): Promise<Client> {
  const handle = gateway(engine, options.manifests);
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: {
      headers: { Authorization: `Bearer ${key}`, "x-forwarded-for": options.ip ?? testIp() },
    },
    fetch: (url, init) => handle(new Request(url, init)),
  });
  const client = new Client({ name: "woodoo-tests", version: "1.0.0" });
  await client.connect(transport);
  return client;
}

export interface ToolAnswer {
  readonly isError: boolean;
  // Parsed JSON of the tool's text content.
  readonly body: Record<string, unknown> & {
    error?: { code: string; message: string; issues?: { field: string; message: string }[] };
  };
  readonly text: string;
}

export async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolAnswer> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { type: string; text: string }[])[0]?.text ?? "{}";
  return { isError: result.isError === true, body: JSON.parse(text), text };
}

/** A raw JSON-RPC initialize request to the gateway (auth and error-format tests). */
export function initializeRequest(headers: Record<string, string>, method = "POST"): Request {
  return new Request(MCP_URL, {
    method,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...headers,
    },
    ...(method === "POST"
      ? {
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
              protocolVersion: "2025-06-18",
              capabilities: {},
              clientInfo: { name: "woodoo-tests", version: "1.0.0" },
            },
          }),
        }
      : {}),
  });
}
