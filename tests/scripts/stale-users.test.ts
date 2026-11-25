// What the Vitest global setup restores and removes (2.6b carry-over): the demo admin is restored
// before anyone else, and only unit-test users (test-<uuid>@woodoo.test) are swept — never a
// demo user, an e2e user or a look-alike address.
import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import seed from "@/supabase/seed-users.json";
import { demoRestoreGroups, staleAfter, unitTestEmailPattern } from "@/tests/helpers/stale-users";

describe("global setup: demo users", () => {
  it("restores the admins first, then everyone else of the seed", () => {
    const groups = demoRestoreGroups();
    expect(groups).toHaveLength(2);
    expect(groups[0]?.every((user) => user.role === "admin")).toBe(true);
    expect(groups[0]?.map((user) => user.email)).toContain("admin@woodoo.test");
    expect(groups[1]?.some((user) => user.role === "admin")).toBe(false);
    expect(groups.flat()).toHaveLength(seed.users.length);
  });

  it("orders any list the same way and leaves out empty groups", () => {
    const users = [
      { email: "b@x.test", role: "sales" },
      { email: "a@x.test", role: "admin" },
      { email: "c@x.test", role: "admin" },
    ];
    expect(demoRestoreGroups(users).map((group) => group.map((user) => user.email))).toEqual([
      ["a@x.test", "c@x.test"],
      ["b@x.test"],
    ]);
    expect(demoRestoreGroups([{ email: "s@x.test", role: "sales" }])).toHaveLength(1);
  });
});

describe("global setup: leftover unit-test users", () => {
  const pattern = new RegExp(unitTestEmailPattern);

  it("match the unit-test helper's addresses only", () => {
    expect(pattern.test(`test-${randomUUID()}@woodoo.test`)).toBe(true);
    for (const email of [
      ...seed.users.map((user) => user.email),
      "e2eab12cd-users-1a2b3c4d@woodoo.test",
      "pwreset-1a2b3c4d@woodoo.test",
      `test-${randomUUID()}@woodoo.test.evil`,
      `test-${randomUUID()}@woodooxtest`,
      `xtest-${randomUUID()}@woodoo.test`,
      "test-1234@woodoo.test",
    ]) {
      expect(pattern.test(email), email).toBe(false);
    }
    expect(staleAfter).toBe("1 hour");
  });
});
