// The HTTP side of /api/mcp (DIRECTRICES 6.1, 2.6, 14.3, 2.5): Streamable HTTP, stateless, JSON
// answers. Before anything else: `Authorization: Bearer wd_mcp_…` verified as an MCP key (a
// REST key, a revoked or expired key, or a key of a deactivated owner is refused the same way),
// failed attempts counted per client IP, and requests counted per key. Every call then runs as the
// key's actor (agent), so RLS applies with key ∩ role. Errors are JSON-RPC objects with a stable
// `data.code`, never a stack trace.
import "server-only";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { clientIp } from "../auth/request";
import type { Actor } from "../db";
import type { Engine } from "../engine";
import { verifyKey } from "../keys";
import { logger } from "../logger";
import type { ModuleManifest } from "../modules";
import { rateLimit } from "../rate-limit";

import { KEY_REQUESTS_PER_MINUTE } from "./core-tools";
import { createMcpServer } from "./server";
import { mcpTextContext } from "./text";

/** Failed authentications per client IP and window (14.3). */
export const FAILED_AUTH_LIMIT = { max: 20, windowSeconds: 300 } as const;
/** Largest request body read (1 MB): tool arguments are small. */
const MAX_BODY_BYTES = 1_000_000;

/** JSON-RPC error codes of the gateway (server-defined range). */
export const rpcCodes = {
  unauthorized: -32001,
  rate_limited: -32002,
  method_not_allowed: -32003,
  payload_too_large: -32004,
  parse_error: -32700,
  batch_not_supported: -32600,
  internal_error: -32603,
} as const;

export type GatewayErrorCode = keyof typeof rpcCodes;

const messages: Record<GatewayErrorCode, string> = {
  unauthorized: "Missing or invalid MCP access key. Send Authorization: Bearer wd_mcp_…",
  rate_limited: "Too many requests. Wait a minute and try again.",
  method_not_allowed: "Use POST: this MCP endpoint is stateless (no SSE stream, no sessions).",
  payload_too_large: "The request body is too large (1 MB at most).",
  parse_error: "The request body is not valid JSON.",
  batch_not_supported:
    "JSON-RPC batches are not supported (MCP 2025-06-18): send one request per POST.",
  internal_error: "The server could not handle the request. Try again later.",
};

const statuses: Record<GatewayErrorCode, number> = {
  unauthorized: 401,
  rate_limited: 429,
  method_not_allowed: 405,
  payload_too_large: 413,
  parse_error: 400,
  batch_not_supported: 400,
  internal_error: 500,
};

/** The one error shape of the endpoint: a JSON-RPC error with a stable `data.code`. */
export function rpcError(code: GatewayErrorCode, headers: Record<string, string> = {}): Response {
  return Response.json(
    {
      jsonrpc: "2.0",
      error: { code: rpcCodes[code], message: messages[code], data: { code } },
      id: null,
    },
    { status: statuses[code], headers: { "Cache-Control": "no-store", ...headers } },
  );
}

/** The bearer token of the request, or null. */
export function bearerToken(request: Request): string | null {
  const match = /^Bearer\s+(\S{1,200})$/i.exec(request.headers.get("authorization")?.trim() ?? "");
  return match?.[1] ?? null;
}

type Authentication = { readonly actor: Actor } | { readonly refused: Response };

async function authenticate(request: Request): Promise<Authentication> {
  const token = bearerToken(request);
  const actor = token ? await verifyKey(token, "mcp") : null;
  if (!actor || actor.kind !== "agent") {
    const ip = clientIp(request.headers);
    const allowed = await rateLimit(
      `mcp:auth-failed:ip:${ip}`,
      FAILED_AUTH_LIMIT.max,
      FAILED_AUTH_LIMIT.windowSeconds,
    );
    return {
      refused: allowed
        ? rpcError("unauthorized", { "WWW-Authenticate": 'Bearer realm="woodoo-mcp"' })
        : rpcError("rate_limited", { "Retry-After": String(FAILED_AUTH_LIMIT.windowSeconds) }),
    };
  }
  if (!(await rateLimit(`mcp:key:${actor.keyId}`, KEY_REQUESTS_PER_MINUTE, 60))) {
    return { refused: rpcError("rate_limited", { "Retry-After": "60" }) };
  }
  return { actor };
}

/**
 * The JSON-RPC message of the request: at most MAX_BODY_BYTES, valid JSON, and one message — a
 * batch (an array) is refused, so every call counts against the rate limit.
 */
async function readMessage(
  request: Request,
): Promise<{ readonly body: unknown } | { readonly refused: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return { refused: rpcError("payload_too_large") };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
    return { refused: rpcError("payload_too_large") };
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { refused: rpcError("parse_error") };
  }
  if (Array.isArray(body)) return { refused: rpcError("batch_not_supported") };
  return { body };
}

export interface McpHttpDeps {
  readonly engine: () => Promise<Engine>;
  readonly manifests: readonly ModuleManifest[];
}

/** Answers one request to /api/mcp. */
export async function handleMcpRequest(request: Request, deps: McpHttpDeps): Promise<Response> {
  if (request.method !== "POST") return rpcError("method_not_allowed", { Allow: "POST" });
  try {
    const auth = await authenticate(request);
    if ("refused" in auth) return auth.refused;
    const message = await readMessage(request);
    if ("refused" in message) return message.refused;
    const server = createMcpServer({
      engine: await deps.engine(),
      actor: auth.actor,
      manifests: deps.manifests,
      context: mcpTextContext(deps.manifests),
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      // Stateless: no session ids, no in-memory state between requests (6.1).
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_BODY_BYTES,
    });
    await server.connect(transport);
    try {
      const response = await transport.handleRequest(request, { parsedBody: message.body });
      response.headers.set("Cache-Control", "no-store");
      return response;
    } finally {
      await server.close();
    }
  } catch (error) {
    // Ids and the error class only; never the request body or its headers (14.9).
    logger.error("mcp request failed", { error });
    return rpcError("internal_error");
  }
}
