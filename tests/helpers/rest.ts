// A REST client for tests (DIRECTRICES 10, 8.1): requests handed to the handler behind /api/v1
// (core/rest/http.ts) — the code the route runs — with the test's engine.
import type { Engine } from "@/core/engine";
import { handleRestRequest } from "@/core/rest/http";
import { modules } from "@/modules";

import { testIp } from "./mcp";

export const REST_BASE = "http://127.0.0.1:3300/api/v1";

export interface RestAnswer {
  readonly status: number;
  readonly headers: Headers;
  // Parsed JSON body.
  readonly body: Record<string, unknown> & {
    data?: unknown;
    meta?: Record<string, unknown>;
    error?: { code: string; message: string; details?: { field: string; message: string }[] };
  };
}

export interface RestOptions {
  readonly key?: string;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly ip?: string;
}

/** A REST client bound to an engine (and a manifest list, default the real modules). */
export function restClient(engine: Engine, manifests = modules) {
  return async function call(
    method: string,
    path: string,
    options: RestOptions = {},
  ): Promise<RestAnswer> {
    const response = await handleRestRequest(
      new Request(`${REST_BASE}${path}`, {
        method,
        headers: {
          "x-forwarded-for": options.ip ?? testIp(),
          ...(options.key ? { authorization: `Bearer ${options.key}` } : {}),
          ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
          ...options.headers,
        },
        ...(options.body !== undefined
          ? { body: typeof options.body === "string" ? options.body : JSON.stringify(options.body) }
          : {}),
      }),
      { engine: async () => engine, manifests },
    );
    const text = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body: text ? (JSON.parse(text) as RestAnswer["body"]) : {},
    };
  };
}
