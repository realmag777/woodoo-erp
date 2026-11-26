import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, it } from "vitest";

import { closeDb, withAnonymous } from "@/core/db";
import { rateLimit, rateLimitBucketHash } from "@/core/rate-limit";
import { closeFixtureDb, fixtureDb, skipDb } from "@/tests/helpers/db";

// Postgres rate limiter (DIRECTRICES 10.7, 14.3): a sliding window (stage 2.6b review).
const bucket = (label: string) => `test:${label}:${randomUUID()}`;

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

  // Concurrent hits on one bucket, more than the limit: every one is counted and exactly the
  // limit gets through. 16 at once (each its own connection through the pooler) proves the
  // same as more, without the Linux container timing out on 30 Docker connections (4a review).
  it("counts concurrent hits exactly", async () => {
    const { result } = await inOneWindow("parallel", 16, (name) =>
      Promise.all(Array.from({ length: 16 }, () => rateLimit(name, 6, 3600))),
    );

    expect(result.filter(Boolean)).toHaveLength(6);
  }, 60_000);

  // The sliding window, at chosen instants (app.rate_limit_hit_at, the database owner only):
  // no test waits for the wall clock. In the past, so its 2-day cleanup touches no live bucket.
  const minute = 60;
  const boundary = Date.parse("2020-01-01T00:00:00Z") / 1000; // a multiple of every window
  const at = (seconds: number) => new Date((boundary + seconds) * 1000);
  async function hitAt(name: string, max: number, window: number, seconds: number) {
    const [row] = await fixtureDb()<{ allowed: boolean }[]>`
      select app.rate_limit_hit_at(${rateLimitBucketHash(name)}, ${max}, ${window}, ${at(seconds)})
        as allowed
    `;
    return row?.allowed === true;
  }
  async function burst(name: string, max: number, window: number, instants: number[]) {
    const results: boolean[] = [];
    for (const seconds of instants) results.push(await hitAt(name, max, window, seconds));
    return results;
  }

  it("lets through the same number of hits wherever a window boundary falls", async () => {
    // Six hits a second apart, max 5 a minute: before, across and after a boundary.
    for (const start of [-30, -3, -1, 0, 10]) {
      const name = bucket(`boundary${start}`);
      const results = await burst(
        name,
        5,
        minute,
        [0, 1, 2, 3, 4, 5].map((i) => start + i),
      );
      expect(results, `burst starting at ${start} s`).toEqual([
        true,
        true,
        true,
        true,
        true,
        false,
      ]);
    }
  });

  it("forgets the previous window gradually, as it slides out", async () => {
    const name = bucket("slide");
    // The previous minute was used up (5 of 5)…
    expect(await burst(name, 5, minute, [-50, -40, -30, -20, -10])).toEqual(Array(5).fill(true));
    // …half a minute later half of it still counts: 2.5 → two more hits, then refused.
    expect(await burst(name, 5, minute, [30, 31, 32])).toEqual([true, true, false]);
  });

  it("starts over after two quiet windows and keeps only the windows still needed", async () => {
    const name = bucket("quiet");
    expect(await burst(name, 2, minute, [0, 1, 2])).toEqual([true, true, false]);
    // Two minutes later the old minute is out of range.
    expect(await burst(name, 2, minute, [125, 126])).toEqual([true, true]);
    const rows = await windows(name);
    expect(rows.map((row) => row.window_start.toISOString())).toEqual([at(120).toISOString()]);
  });

  it("refuses an instant that is missing (the wrapper always passes the clock)", async () => {
    await expect(fixtureDb()`select app.rate_limit_hit_at('x', 1, 60, null)`).rejects.toMatchObject(
      { code: "22023" },
    );
    // Not callable by the app's roles: only app.rate_limit_hit is.
    await expect(
      withAnonymous((tx) => tx`select app.rate_limit_hit_at('x', 1, 60, now())`),
    ).rejects.toMatchObject({ code: "42501" });
  });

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
