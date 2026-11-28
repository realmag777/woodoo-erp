// Who calls the REST API (DIRECTRICES 10.3, 10.7, 14.3): `Authorization: Bearer wd_rest_…`
// verified as a REST key → actor `integration` (key name in the audit, 10.4). An MCP key, a
// revoked, expired or disabled key, a key of an inactive owner, or no key at all get the same
// 401 — cookies are never read, so a request carrying only a browser session is refused like one
// without anything (no CSRF surface). Failed attempts are limited per client IP; requests per key,
// with `RateLimit-*` headers on every answer and 429 past the limit.
import "server-only";

import { bearerToken, clientIp } from "../auth/request";
import type { Actor } from "../db";
import { verifyKey } from "../keys";
import { rateLimit, rateLimitState } from "../rate-limit";

import { RestError } from "./errors";

/** Requests per key and minute (DIRECTRICES 10.7). */
export const REST_REQUESTS_PER_MINUTE = 600;
/** Failed authentications per client IP and window (14.3). */
export const REST_FAILED_AUTH_LIMIT = { max: 20, windowSeconds: 300 } as const;

export interface RestCaller {
  readonly actor: Actor;
  /** `RateLimit-*` headers for the answer. */
  readonly headers: Readonly<Record<string, string>>;
}

/** The caller of the request; RestError `unauthorized` or `rate_limited` otherwise. */
export async function authenticateRest(request: Request): Promise<RestCaller> {
  const token = bearerToken(request);
  const actor = token ? await verifyKey(token, "rest") : null;
  if (!actor || actor.kind !== "integration") {
    const allowed = await rateLimit(
      `rest:auth-failed:ip:${clientIp(request.headers)}`,
      REST_FAILED_AUTH_LIMIT.max,
      REST_FAILED_AUTH_LIMIT.windowSeconds,
    );
    if (!allowed) {
      throw new RestError("rate_limited", undefined, undefined, {
        "Retry-After": String(REST_FAILED_AUTH_LIMIT.windowSeconds),
      });
    }
    throw new RestError("unauthorized", undefined, undefined, {
      "WWW-Authenticate": 'Bearer realm="woodoo-rest"',
    });
  }
  const state = await rateLimitState(`rest:key:${actor.keyId}`, REST_REQUESTS_PER_MINUTE, 60);
  const headers = {
    "RateLimit-Limit": String(REST_REQUESTS_PER_MINUTE),
    "RateLimit-Remaining": String(state.remaining),
    "RateLimit-Reset": String(state.resetSeconds),
    "RateLimit-Policy": `${REST_REQUESTS_PER_MINUTE};w=60`,
  };
  if (!state.allowed) {
    throw new RestError("rate_limited", undefined, undefined, {
      ...headers,
      "Retry-After": String(state.resetSeconds),
    });
  }
  return { actor, headers };
}
