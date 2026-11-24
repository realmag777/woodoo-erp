import { describe, expect, it } from "vitest";

import { compile, empty, escapeLike, ident, join, sql, SqlBuildError, trusted } from "./sql";

describe("sql fragments (DIRECTRICES 14.2)", () => {
  it("turns every interpolated value into a numbered parameter", () => {
    const evil = "x'; drop table app.core_profiles; --";
    const { text, values } = compile(sql`select 1 where a = ${evil} and b = ${42} and c = ${null}`);
    expect(text).toBe("select 1 where a = $1 and b = $2 and c = $3");
    expect(values).toEqual([evil, 42, null]);
    expect(text).not.toContain("drop");
  });

  it("nests fragments and keeps the numbering", () => {
    const inner = sql`x = ${"a"}`;
    const { text, values } = compile(
      sql`select ${ident("t", "id")} where ${inner} and y = ${true}`,
    );
    expect(text).toBe('select "t"."id" where x = $1 and y = $2');
    expect(values).toEqual(["a", true]);
  });

  it("quotes identifiers and refuses anything that is not a plain name", () => {
    expect(compile(sql`${ident("app.core_profiles")}`).text).toBe('"app"."core_profiles"');
    for (const bad of ['a"b', "A", "1a", "a b", "a;b", "", "a-b"]) {
      expect(() => ident(bad), bad).toThrow(SqlBuildError);
    }
  });

  it("joins with a separator and falls back on an empty list", () => {
    expect(compile(join([sql`a = ${1}`, sql`b = ${2}`], " and ")).text).toBe("a = $1 and b = $2");
    expect(compile(join([], " and ", sql`true`)).text).toBe("true");
    expect(compile(empty).text).toBe("");
  });

  it("puts trusted code text as is, and dates as ISO parameters", () => {
    const at = new Date("2026-11-24T10:00:00.000Z");
    const { text, values } = compile(sql`${trusted("now()")} > ${at}`);
    expect(text).toBe("now() > $1");
    expect(values).toEqual(["2026-11-24T10:00:00.000Z"]);
  });

  it("refuses lists, objects and non-finite numbers as parameters", () => {
    expect(() => compile(sql`${["a"]}`)).toThrow(SqlBuildError);
    expect(() => compile(sql`${{ a: 1 }}`)).toThrow(SqlBuildError);
    expect(() => compile(sql`${Number.NaN}`)).toThrow(SqlBuildError);
  });

  it("escapes LIKE wildcards", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
  });
});
