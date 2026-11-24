import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { closeDb, withAnonymous } from "@/core/db";
import { rateLimit, rateLimitBucketHash } from "@/core/rate-limit";
import { closeFixtureDb, fixtureDb, skipDb } from "@/tests/helpers/db";

// Postgres rate limiter (DIRECTRICES 10.7, 14.3).
const bucket = (label: string) => `test:${label}:${randomUUID()}`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Milliseconds until the next 1-second window starts, by the database clock (it counts). */
async function untilNextSecond(): Promise<number> {
  const [row] = await fixtureDb()<{ ms: number }[]>`
    select (extract(epoch from clock_timestamp()) * 1000)::float8 as ms
  `;
  return 1000 - ((row?.ms ?? 0) % 1000) + 20;
}

async function windows(name: string) {
  return fixtureDb()<{ window_start: Date; count: number }[]>`
    select window_start, count from app.core_rate_limits
    where bucket = ${rateLimitBucketHash(name)} order by window_start
  `;
}

/**
 * Runs `attempt` with a fresh bucket until all its hits landed in one window (under heavy load
 * a burst can straddle a boundary; the older window is then already cleaned up, so the one row
 * left counts fewer hits than were sent). Returns the bucket and the attempt's result.
 */
async function inOneWindow<T>(
  label: string,
  hits: number,
  attempt: (name: string) => Promise<T>,
): Promise<{ name: string; result: T }> {
  for (let i = 0; i < 5; i++) {
    const name = bucket(label);
    const result = await attempt(name);
    const rows = await windows(name);
    if (rows.length === 1 && rows[0]?.count === hits) return { name, result };
  }
  throw new Error("five bursts in a row straddled a window boundary");
}

describe.skipIf(skipDb)("rate limiter", () => {
  afterAll(async () => {
    await closeFixtureDb();
    await closeDb();
  });

  it("counts concurrent hits exactly", async () => {
    const { result } = await inOneWindow("parallel", 30, (name) =>
      Promise.all(Array.from({ length: 30 }, () => rateLimit(name, 10, 3600))),
    );

    expect(result.filter(Boolean)).toHaveLength(10);
  }, 20_000);

  it("starts a new window after the old one ends and removes the old one", async () => {
    const { name, result } = await inOneWindow("rollover", 3, async (candidate) => {
      await sleep(await untilNextSecond());
      // Concurrent, so the three hits fit in the second that just started.
      return Promise.all([1, 2, 3].map(() => rateLimit(candidate, 2, 1)));
    });
    expect(result.filter(Boolean)).toHaveLength(2);

    await sleep(await untilNextSecond());
    expect(await rateLimit(name, 2, 1)).toBe(true);
    const rows = await windows(name);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.count).toBe(1);
  }, 20_000);

  it("is callable before authentication, as anon", async () => {
    const [row] = await withAnonymous(
      (tx) =>
        tx<{ allowed: boolean; who: string }[]>`
          select app.rate_limit_hit(${rateLimitBucketHash(bucket("anon"))}, 1, 60) as allowed,
            current_user::text as who
        `,
    );
    expect(row).toEqual({ allowed: true, who: "anon" });
  });

  it("stores buckets only as hashes", async () => {
    const name = `signin:email:ana@example.es:${randomUUID()}`;
    await rateLimit(name, 5, 60);
    const [row] = await fixtureDb()<{ n: number }[]>`
      select count(*)::int as n from app.core_rate_limits where bucket like ${"%example.es%"}
    `;
    expect(row?.n).toBe(0);
    expect(await windows(name)).toHaveLength(1);
  });

  it("rejects invalid arguments in the server and in the database", async () => {
    await expect(rateLimit("", 1, 60)).rejects.toThrow();
    await expect(rateLimit("x", 0, 60)).rejects.toThrow();
    await expect(rateLimit("x", 1, 86_401)).rejects.toThrow();
    await expect(rateLimit("x", 1.5, 60)).rejects.toThrow();
    await expect(
      withAnonymous((tx) => tx`select app.rate_limit_hit('x', 1, 0)`),
    ).rejects.toMatchObject({ code: "22023" });
    await expect(
      withAnonymous((tx) => tx`select app.rate_limit_hit('', 1, 60)`),
    ).rejects.toMatchObject({ code: "22023" });
  });
});
