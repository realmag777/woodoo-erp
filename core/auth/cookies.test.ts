import { describe, expect, it } from "vitest";

import {
  enforceSessionCookie,
  preferenceCookieAttributes,
  sessionCookieAttributes,
} from "./cookies";

describe("session cookies", () => {
  it("are httpOnly, SameSite=Lax, path / and Secure only in production", () => {
    expect(sessionCookieAttributes("production")).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
    expect(sessionCookieAttributes("development").secure).toBe(false);
    expect(sessionCookieAttributes("test").secure).toBe(false);
  });

  it("override whatever the library proposes, keeping only the lifetime", () => {
    const expires = new Date("2027-01-01T00:00:00Z");
    expect(
      enforceSessionCookie(
        {
          httpOnly: false,
          sameSite: "none",
          secure: false,
          path: "/api",
          domain: "evil.test",
          maxAge: 400,
          expires,
        },
        "production",
      ),
    ).toEqual({ maxAge: 400, expires, httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  });

  it("keep a deletion (maxAge 0) a deletion", () => {
    expect(enforceSessionCookie({ maxAge: 0 }, "development")).toMatchObject({ maxAge: 0 });
  });
});

describe("preference cookies", () => {
  it("last a year with the same protection", () => {
    expect(preferenceCookieAttributes("production")).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 365 * 24 * 60 * 60,
    });
  });
});
