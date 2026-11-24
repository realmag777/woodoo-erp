// The session refresh of proxy.ts with the auth client replaced: which requests trigger it and
// where refreshed or cleared cookies go. The real refresh against the local Auth server is in
// tests/integration/auth-supabase.test.ts.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CookieAdapter, CookieToSet } from "./supabase-client";

const getClaims = vi.hoisted(() => vi.fn(async () => ({ data: null, error: null })));
const createAuthClientWith = vi.hoisted(() =>
  vi.fn<(adapter: CookieAdapter) => unknown>(() => ({ auth: { getClaims } })),
);
vi.mock("./supabase-client", () => ({ createAuthClientWith }));

import { hasSessionCookie, refreshSession } from "./proxy-session";

const options = { httpOnly: true, sameSite: "lax", secure: false, path: "/" } as const;

function request(cookie?: string): NextRequest {
  return new NextRequest("http://127.0.0.1:3300/contacts", {
    headers: cookie ? { cookie } : {},
  });
}

function adapterOfLastClient(): CookieAdapter {
  const adapter = createAuthClientWith.mock.calls.at(-1)?.[0];
  if (!adapter) throw new Error("no client created");
  return adapter;
}

describe("hasSessionCookie", () => {
  it.each([
    ["sb-127-auth-token=a", true],
    ["sb-abcdef-auth-token.0=a; sb-abcdef-auth-token.1=b", true],
    ["woodoo_theme=dark", false],
    ["sb--auth-token=a", false],
    ["sb-x-auth-token-code-verifier=a", false],
    ["", false],
  ])("%j → %s", (cookie, expected) => {
    expect(hasSessionCookie(request(cookie))).toBe(expected);
  });
});

describe("refreshSession", () => {
  beforeEach(() => {
    createAuthClientWith.mockClear();
    getClaims.mockReset();
    getClaims.mockResolvedValue({ data: null, error: null });
  });

  it("does nothing for guests: no auth call, no cookies", async () => {
    expect(await refreshSession(request("woodoo_theme=dark"))).toEqual({
      cookies: [],
      headers: {},
      signedIn: false,
    });
    expect(createAuthClientWith).not.toHaveBeenCalled();
  });

  it("lets the auth client see the request's cookies", async () => {
    await refreshSession(request("sb-x-auth-token=old; woodoo_theme=dark"));
    expect(getClaims).toHaveBeenCalledOnce();
    expect(adapterOfLastClient().getAll()).toEqual([
      { name: "sb-x-auth-token", value: "old" },
      { name: "woodoo_theme", value: "dark" },
    ]);
  });

  it("puts refreshed cookies on the request and returns them for the response", async () => {
    const req = request("sb-x-auth-token=old");
    const refreshed: CookieToSet[] = [{ name: "sb-x-auth-token", value: "new", options }];
    getClaims.mockImplementationOnce(async () => {
      adapterOfLastClient().setAll(refreshed, { "Cache-Control": "private, no-store" });
      return { data: { claims: { sub: "user" } }, error: null } as never;
    });

    const result = await refreshSession(req);

    expect(req.cookies.get("sb-x-auth-token")?.value).toBe("new");
    expect(result).toEqual({
      cookies: refreshed,
      headers: { "Cache-Control": "private, no-store" },
      signedIn: true,
    });
  });

  it("is not signed in when the token cannot be verified", async () => {
    getClaims.mockResolvedValueOnce({ data: null, error: new Error("bad") } as never);
    expect((await refreshSession(request("sb-x-auth-token=bad"))).signedIn).toBe(false);
  });

  it("removes cleared cookies from the request (invalid refresh token)", async () => {
    const req = request("sb-x-auth-token.0=a; sb-x-auth-token.1=b");
    const cleared: CookieToSet[] = [
      { name: "sb-x-auth-token.0", value: "", options: { ...options, maxAge: 0 } },
      { name: "sb-x-auth-token.1", value: "", options: { ...options, maxAge: 0 } },
    ];
    getClaims.mockImplementationOnce(async () => {
      adapterOfLastClient().setAll(cleared, {});
      return { data: null, error: null };
    });

    const result = await refreshSession(req);

    expect(req.cookies.has("sb-x-auth-token.0")).toBe(false);
    expect(req.cookies.has("sb-x-auth-token.1")).toBe(false);
    expect(result.cookies).toEqual(cleared);
  });
});
