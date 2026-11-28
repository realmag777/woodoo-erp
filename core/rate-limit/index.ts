// Rate limiting in Postgres (DIRECTRICES 10.7, 14.3): fixed windows counted by
// app.rate_limit_hit, callable before authentication. Used by sign-in and password reset
// (2.2b) and later by access keys.
import "server-only";

import { createHash } from "node:crypto";

import { z } from "zod";

import { withAnonymous } from "../db";

const inputSchema = z.object({
  bucket: z.string().min(1).max(500),
  max: z.int().min(1).max(1_000_000),
  windowSeconds: z.int().min(1).max(86_400),
});

/**
 * Counts one hit on `bucket` and returns whether it is within `max` hits per window of
 * `windowSeconds`. Give each limit its own bucket name, e.g. `signin:ip:<ip>`. The bucket is
 * stored only as a sha256, so e-mail addresses and IPs used in names are not kept in clear.
 */
export async function rateLimit(
  bucket: string,
  max: number,
  windowSeconds: number,
): Promise<boolean> {
  const input = inputSchema.parse({ bucket, max, windowSeconds });
  const hashed = rateLimitBucketHash(input.bucket);
  const [row] = await withAnonymous(
    (tx) => tx<{ allowed: boolean }[]>`
      select app.rate_limit_hit(${hashed}, ${input.max}, ${input.windowSeconds}) as allowed
    `,
  );
  return row?.allowed === true;
}

/** The stored bucket name for `bucket` (tests and maintenance). */
export function rateLimitBucketHash(bucket: string): string {
  return createHash("sha256").update(bucket, "utf8").digest("hex");
}

export interface RateLimitState {
  readonly allowed: boolean;
  /** Hits left in the window (0 at the limit). */
  readonly remaining: number;
  /** Seconds until the current window ends. */
  readonly resetSeconds: number;
}

/**
 * Like `rateLimit`, and also says how many hits are left and when the window ends — for the
 * REST API's `RateLimit-*` headers (10.7). Same sliding window and buckets (app.rate_limit_take).
 */
export async function rateLimitState(
  bucket: string,
  max: number,
  windowSeconds: number,
): Promise<RateLimitState> {
  const input = inputSchema.parse({ bucket, max, windowSeconds });
  const hashed = rateLimitBucketHash(input.bucket);
  const [row] = await withAnonymous(
    (tx) => tx<{ allowed: boolean; remaining: number; reset_seconds: number }[]>`
      select allowed, remaining, reset_seconds
      from app.rate_limit_take(${hashed}, ${input.max}, ${input.windowSeconds})
    `,
  );
  return {
    allowed: row?.allowed === true,
    remaining: row?.remaining ?? 0,
    resetSeconds: row?.reset_seconds ?? input.windowSeconds,
  };
}
