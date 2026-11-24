import { describe, expect, it } from "vitest";

import { loginPathFor, safeNextPath } from "./next-path";

describe("safeNextPath", () => {
  it.each([
    ["/", "/"],
    ["/contacts", "/contacts"],
    ["/contacts?page=2&q=ana#top", "/contacts?page=2&q=ana#top"],
    ["/a/../b", "/b"],
    ["/%2F%2Fevil.test", "/%2F%2Fevil.test"],
  ])("keeps the same-origin path %j", (value, expected) => {
    expect(safeNextPath(value)).toBe(expected);
  });

  it.each([
    ["https://evil.test"],
    ["http://evil.test/path"],
    ["//evil.test"],
    ["///evil.test"],
    ["/\\evil.test"],
    ["\\\\evil.test"],
    ["/x\\y"],
    // Dot segments that normalise into a protocol-relative "//host".
    ["/.//evil.test"],
    ["/%2e//evil.test"],
    ["/%2E//evil.test/phish"],
    ["/x/..//evil.test"],
    ["/..//evil.test"],
    ["/a/b/../..//evil.test?x=1"],
    ["/\tevil"],
    ["/\nSet-Cookie: x"],
    ["javascript:alert(1)"],
    ["data:text/html,x"],
    ["evil.test"],
    [""],
    [" /contacts"],
    ["/login"],
    ["/login?next=/x"],
    ["/forgot-password"],
    ["/reset-password?token_hash=x"],
    ["/" + "a".repeat(2048)],
  ])("refuses %j", (value) => {
    expect(safeNextPath(value)).toBe("/");
  });

  it.each([[undefined], [null], [42], [["/x"]], [{}]])("refuses a non-string %j", (value) => {
    expect(safeNextPath(value)).toBe("/");
  });

  it("uses the given fallback", () => {
    expect(safeNextPath("https://evil.test", "/home")).toBe("/home");
  });
});

describe("loginPathFor", () => {
  it("adds the encoded path as next", () => {
    expect(loginPathFor("/contacts?page=2")).toBe("/login?next=%2Fcontacts%3Fpage%3D2");
  });

  it("omits next for the home page and for unsafe values", () => {
    expect(loginPathFor("/")).toBe("/login");
    expect(loginPathFor("//evil.test")).toBe("/login");
    expect(loginPathFor(null)).toBe("/login");
  });
});
