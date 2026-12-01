import { describe, expect, it } from "vitest";

import { DataError } from "../data/errors";
import { listInputFromSearchParams, type ListQueryInput } from "../data/query";
import { compile } from "../fields/sql";

import {
  AUDIT_FIRST_DAY,
  AUDIT_LAST_DAY,
  auditConditions,
  auditCountSql,
  auditEntrySql,
  auditPageSql,
  parseEntryId,
  resolveAuditQuery,
  type AuditSqlContext,
} from "./query";

const userA = "11111111-1111-4111-8111-111111111111";
const userB = "22222222-2222-4222-8222-222222222222";
const op = "33333333-3333-4333-8333-333333333333";

const context: AuditSqlContext = {
  timeZone: "Europe/Madrid",
  titleColumns: { "core.user": "display_name", "core.settings": "company_name" },
};

const fromUrl = (query: string) => listInputFromSearchParams(new URLSearchParams(query));
const filter = (field: string, operator: string, ...values: string[]) => ({
  field,
  operator,
  values,
});

describe("audit query: validation", () => {
  it("reads every filter of the page from the URL", () => {
    const query = resolveAuditQuery(
      fromUrl(
        [
          "q=Ana",
          `f[user][in]=${userA}`,
          `f[user][in]=${userB}`,
          "f[subject][in]=core.user",
          "f[actor][in]=human",
          "f[actor][in]=agent",
          "f[kind][in]=save",
          `f[operation][eq]=${op}`,
          "f[time][gte]=2026-11-01",
          "f[time][lte]=2026-11-30",
          "sort=time",
          "dir=asc",
          "page=2",
          "size=50",
        ].join("&"),
      ),
    );
    expect(query).toMatchObject({
      q: "Ana",
      users: [userA, userB],
      subjects: ["core.user"],
      actors: ["human", "agent"],
      kinds: ["save"],
      operation: op,
      from: "2026-11-01",
      to: "2026-11-30",
      direction: "asc",
      page: 2,
      pageSize: 50,
    });
    expect(query.filters).toHaveLength(7);
  });

  it("defaults to the newest first, page 1, 25 rows, no filter", () => {
    expect(resolveAuditQuery({})).toEqual({
      q: "",
      users: [],
      subjects: [],
      actors: [],
      kinds: [],
      operation: null,
      from: null,
      to: null,
      direction: "desc",
      page: 1,
      pageSize: 25,
      filters: [],
    });
  });

  it.each<[string, ListQueryInput]>([
    ["an unknown filter key", { filters: [filter("role", "in", "admin") as never] }],
    ["an operator the key does not take", { filters: [filter("user", "eq", userA) as never] }],
    ["a user that is not a uuid", { filters: [filter("user", "in", "1 or 1=1") as never] }],
    ["a subject with SQL in it", { filters: [filter("subject", "in", "core.user'--") as never] }],
    ["an unknown actor type", { filters: [filter("actor", "in", "robot") as never] }],
    ["a malformed kind", { filters: [filter("kind", "in", "Save Now") as never] }],
    ["two operations", { filters: [filter("operation", "eq", op, userA) as never] }],
    ["an impossible day", { filters: [filter("time", "gte", "2026-02-30") as never] }],
    ["a day in another format", { filters: [filter("time", "gte", "01/11/2026") as never] }],
    ["a day before the range", { filters: [filter("time", "gte", "1999-12-31") as never] }],
    ["a day after the range", { filters: [filter("time", "lte", "2100-01-01") as never] }],
    [
      "a range that starts after it ends",
      {
        filters: [
          filter("time", "gte", "2026-12-01") as never,
          filter("time", "lte", "2026-11-01") as never,
        ],
      },
    ],
    [
      "the same filter twice",
      {
        filters: [filter("actor", "in", "human") as never, filter("actor", "in", "agent") as never],
      },
    ],
    ["an unknown sort key", { sort: { field: "subject", direction: "asc" } }],
    ["a page size not offered", { pageSize: 30 }],
    ["page 0", { page: 0 }],
    ["a too long search", { q: "x".repeat(201) }],
    ["empty values", { filters: [filter("user", "in", " ") as never] }],
    [
      "too many values",
      {
        filters: [
          filter("subject", "in", ...Array.from({ length: 51 }, (_, i) => `m.s${i}`)) as never,
        ],
      },
    ],
  ])("refuses %s in strict mode", (_case, input) => {
    expect(() => resolveAuditQuery(input, "strict")).toThrow(DataError);
  });

  it("accepts the first and the last day of the range", () => {
    const query = resolveAuditQuery({
      filters: [
        filter("time", "gte", AUDIT_FIRST_DAY) as never,
        filter("time", "lte", AUDIT_LAST_DAY) as never,
      ],
    });
    expect([query.from, query.to]).toEqual([AUDIT_FIRST_DAY, AUDIT_LAST_DAY]);
    expect(
      resolveAuditQuery({ filters: [filter("time", "gte", "2026-11-05") as never] }),
    ).toMatchObject({ from: "2026-11-05", to: null });
  });

  it("drops only the bad parts in lenient mode", () => {
    const query = resolveAuditQuery(
      fromUrl(
        [
          "f[role][in]=admin",
          `f[user][in]=${userA}`,
          "f[actor][in]=robot",
          "f[time][gte]=2026-12-01",
          "f[time][lte]=2026-11-01",
          "sort=subject",
          "page=0",
          "size=30",
          `q=${"x".repeat(250)}`,
        ].join("&"),
      ),
      "lenient",
    );
    expect(query).toMatchObject({
      users: [userA],
      actors: [],
      from: null,
      to: null,
      direction: "desc",
      page: 1,
      pageSize: 25,
    });
    expect(query.q).toHaveLength(200);
    expect(query.filters.map((applied) => applied.field)).toEqual(["user"]);
    expect(resolveAuditQuery({ page: 5_000_000 }, "lenient").page).toBe(1_000_000);
  });
});

describe("audit query: SQL (DIRECTRICES 14.2)", () => {
  const hostile = "'; drop table app.core_audit_log; --";

  it("binds every value as a parameter", () => {
    const query = resolveAuditQuery({
      q: hostile,
      filters: [
        filter("user", "in", userA) as never,
        filter("subject", "in", "core.user") as never,
        filter("actor", "in", "human") as never,
        filter("kind", "in", "save") as never,
        filter("operation", "eq", op) as never,
        filter("time", "gte", "2026-11-01") as never,
        filter("time", "lte", "2026-11-30") as never,
      ],
    });
    const { text, values } = compile(auditPageSql(query, context));
    expect(text).not.toContain("drop table");
    expect(text).not.toContain(userA);
    expect(text).not.toContain("core.user");
    expect(text).not.toContain("2026-11");
    // Word by word (round 2, P01), each one a parameter.
    for (const word of ["';", "drop", "table", String.raw`app.core\_audit\_log;`, "--"]) {
      expect(values).toContain(word);
    }
    expect(values).toContain(JSON.stringify([userA]));
    expect(values).toContain(JSON.stringify(["core.user"]));
    expect(values).toContain(op);
    // The day range in the company's time zone: from the first day's start to the next day
    // after the last one (Madrid is UTC+1 in November).
    expect(values).toContain("2026-10-31T23:00:00.000Z");
    expect(values).toContain("2026-11-30T23:00:00.000Z");
    expect(values).toContain(JSON.stringify(context.titleColumns));
    expect(text).toMatch(
      /order by a\.created_at desc, a\.id desc\s+limit \$\d+::int offset \$\d+::bigint$/,
    );
  });

  it("has no conditions without filters, and sorts oldest first on request", () => {
    expect(compile(auditConditions(resolveAuditQuery({}), context)).text).toBe("true");
    const asc = resolveAuditQuery({ sort: { field: "time", direction: "asc" } });
    expect(compile(auditPageSql(asc, context)).text).toContain(
      "order by a.created_at asc, a.id asc",
    );
  });

  it("counts, pages with a given window, and reads one entry with parameters only", () => {
    const query = resolveAuditQuery({ page: 3, pageSize: 50 });
    expect(compile(auditCountSql(query, context)).text).toMatch(/^select count\(\*\)::int/);
    expect(compile(auditPageSql(query, context)).values.slice(-2)).toEqual([50, 100]);
    expect(compile(auditPageSql(query, context, 500, 1000)).values.slice(-2)).toEqual([500, 1000]);
    const entry = compile(auditEntrySql("42", context));
    expect(entry.text).toContain("where a.id = $2::bigint");
    expect(entry.values).toEqual([JSON.stringify(context.titleColumns), "42"]);
  });

  it("reads entry ids from URLs strictly", () => {
    expect(parseEntryId("42")).toBe("42");
    for (const bad of ["0", "-1", "1e3", "42; select", "", null, 42, "1234567890123456789"]) {
      expect(parseEntryId(bad)).toBeNull();
    }
  });
});
