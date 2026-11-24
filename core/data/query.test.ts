import { describe, expect, it } from "vitest";

import type { Actor } from "../db";
import { coreModels } from "../models/core";
import { createModelRegistry } from "../models/registry";
import { createSchemaResolver, emptyCustomFieldSource } from "../models/resolver";
import { allTypesDefinition } from "@/tests/fixtures/models/all-types";

import { DataError } from "./errors";
import {
  clampPage,
  listInputFromSearchParams,
  pageRange,
  resolveListQuery,
  searchParamsOf,
} from "./query";

const fixture = allTypesDefinition("t_query.all", "app_test.t_query");
const resolver = createSchemaResolver({
  models: createModelRegistry([...coreModels, fixture]),
  customFields: emptyCustomFieldSource,
  can: async () => true,
});
const actor: Actor = { kind: "human", userId: "00000000-0000-4000-8000-000000000001" };
const schema = () => resolver.getModelSchema("t_query.all", actor);

describe("list query from the URL", () => {
  it("reads search, filters, sort and page, and writes them back", () => {
    const params = new URLSearchParams(
      "q=ana&f[stage][in]=draft&f[stage][in]=sent&f[price][gte]=10&sort=price&dir=desc&page=2&size=50&other=1&f[Bad][in]=x&f[x][nope]=1",
    );
    const input = listInputFromSearchParams(params);
    expect(input).toEqual({
      q: "ana",
      filters: [
        { field: "stage", operator: "in", values: ["draft", "sent"] },
        { field: "price", operator: "gte", values: ["10"] },
      ],
      sort: { field: "price", direction: "desc" },
      page: 2,
      pageSize: 50,
    });
    const back = searchParamsOf({
      q: input.q,
      filters: (input.filters ?? []).map((f) => ({
        field: f.field,
        operator: f.operator,
        raw: f.values,
      })),
      sort: input.sort ?? null,
      page: input.page,
      pageSize: input.pageSize,
    });
    expect(listInputFromSearchParams(back)).toEqual(input);
    expect(back.get("dir")).toBe("desc");
    expect(listInputFromSearchParams(new URLSearchParams("page=x&size=-1"))).toMatchObject({
      page: undefined,
      pageSize: undefined,
      sort: null,
    });
  });
});

describe("list query validation", () => {
  it("accepts valid filters and typed values", async () => {
    const query = resolveListQuery(await schema(), {
      q: " ana ",
      filters: [{ field: "price", operator: "gte", values: ["12.5"] }],
      sort: { field: "due", direction: "asc" },
      pageSize: 200,
    });
    expect(query).toMatchObject({
      q: "ana",
      filters: [{ field: "price", operator: "gte", value: 1250, raw: ["12.5"] }],
      sort: { field: "due", direction: "asc" },
      page: 1,
      pageSize: 200,
    });
  });

  it.each([
    [
      "an unknown filter field",
      { filters: [{ field: "secret", operator: "eq" as const, values: ["x"] }] },
    ],
    [
      "a field that is not a filter",
      { filters: [{ field: "phone", operator: "eq" as const, values: ["1"] }] },
    ],
    [
      "an operator the type does not offer",
      { filters: [{ field: "active", operator: "contains" as const, values: ["x"] }] },
    ],
    [
      "an unreadable value",
      { filters: [{ field: "qty", operator: "gte" as const, values: ["lots"] }] },
    ],
    ["sorting by an unknown key", { sort: { field: "password", direction: "asc" as const } }],
    ["sorting by a list type", { sort: { field: "colors", direction: "asc" as const } }],
    ["a page size above 200", { pageSize: 201 }],
    ["a malformed input", { page: 0 }],
  ])("refuses %s in strict mode, drops it in lenient mode", async (_, input) => {
    const s = await schema();
    expect(() => resolveListQuery(s, input)).toThrow(DataError);
    const lenient = resolveListQuery(s, input, "lenient");
    expect(lenient.filters).toEqual([]);
    expect(lenient.sort).toBeNull();
    expect(lenient.pageSize).toBe(25);
  });

  it("keeps only offered page sizes in lenient mode", async () => {
    expect(resolveListQuery(await schema(), { pageSize: 30 }, "lenient").pageSize).toBe(25);
    expect(resolveListQuery(await schema(), { pageSize: 30 }).pageSize).toBe(30);
  });
});

describe("pages past the end", () => {
  it("clamps the page to the last page with rows (page 1 when there are none)", () => {
    expect(clampPage({ page: 999, pageSize: 25 }, 5)).toEqual({ page: 1, pageSize: 25 });
    expect(clampPage({ page: 999, pageSize: 25 }, 30)).toEqual({ page: 2, pageSize: 25 });
    expect(clampPage({ page: 3, pageSize: 25 }, 0)).toEqual({ page: 1, pageSize: 25 });
    const inRange = { page: 2, pageSize: 25 };
    expect(clampPage(inRange, 30)).toBe(inRange);
  });

  it("gives the row range of a page, never past its rows", () => {
    expect(pageRange({ page: 1, pageSize: 25 }, 5)).toEqual({ first: 1, last: 5 });
    expect(pageRange({ page: 2, pageSize: 25 }, 5)).toEqual({ first: 26, last: 30 });
    expect(pageRange({ page: 999, pageSize: 25 }, 0)).toEqual({ first: 0, last: 0 });
  });
});

describe("lenient mode keeps the valid parts", () => {
  it("keeps the search when the page is not valid (page → 1, or the maximum when too large)", async () => {
    const s = await schema();
    expect(resolveListQuery(s, { q: "Ruiz", page: 0 }, "lenient")).toMatchObject({
      q: "Ruiz",
      page: 1,
    });
    expect(resolveListQuery(s, { q: "Ruiz", page: 1_000_001 }, "lenient")).toMatchObject({
      q: "Ruiz",
      page: 1_000_000,
    });
    expect(resolveListQuery(s, { q: "Ruiz", page: 1.5 }, "lenient")).toMatchObject({
      q: "Ruiz",
      page: 1,
    });
  });

  it("drops only the invalid filter and keeps the search and the valid filter", async () => {
    const query = resolveListQuery(
      await schema(),
      {
        q: "Ruiz",
        filters: [
          { field: "qty", operator: "gte", values: ["lots"] },
          { field: "stage", operator: "in", values: ["draft"] },
          { field: "secret", operator: "eq", values: ["x"] },
          { field: "stage", operator: "bogus" as never, values: ["x"] },
        ],
      },
      "lenient",
    );
    expect(query.q).toBe("Ruiz");
    expect(query.filters).toEqual([
      { field: "stage", operator: "in", value: ["draft"], raw: ["draft"] },
    ]);
  });

  it("falls back to the default order for an invalid sort and keeps the rest", async () => {
    const s = await schema();
    for (const sort of [
      { field: "password", direction: "asc" as const },
      { field: "name", direction: "up" as never },
    ]) {
      const query = resolveListQuery(
        s,
        {
          q: "Ruiz",
          sort,
          filters: [{ field: "stage", operator: "in", values: ["sent"] }],
          pageSize: 50,
        },
        "lenient",
      );
      expect(query).toMatchObject({
        q: "Ruiz",
        sort: null,
        pageSize: 50,
        filters: [{ field: "stage" }],
      });
    }
  });

  it("cuts an over-long search instead of dropping it", async () => {
    const query = resolveListQuery(await schema(), { q: "x".repeat(250), page: 0 }, "lenient");
    expect(query.q).toHaveLength(200);
  });
});
