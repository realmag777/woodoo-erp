// The @supabase/ssr factory: configuration from the environment and the cookie policy forced on
// every cookie the library writes (DIRECTRICES 14.3). The library itself is replaced by a spy
// that records the options it was given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createServerClient = vi.hoisted(() => vi.fn(() => ({ auth: {} })));
vi.mock("@supabase/ssr", () => ({ createServerClient }));

import { createAuthClientWith, type CookieAdapter } from "./supabase-client";

interface SsrCookies {
  getAll(): unknown;
  setAll(list: Array<{ name: string; value: string; options: object }>, headers: object): void;
}

function lastOptions(): { cookieOptions: object; cookies: SsrCookies } {
  const call = createServerClient.mock.calls.at(-1) as unknown[] | undefined;
  return call?.[2] as { cookieOptions: object; cookies: SsrCookies };
}

function adapter() {
  return {
    getAll: vi.fn(() => [{ name: "a", value: "1" }]),
    setAll: vi.fn<CookieAdapter["setAll"]>(),
  };
}

describe("createAuthClientWith", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-value");
    createServerClient.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("creates the client for the configured project", () => {
    createAuthClientWith(adapter());
    expect(createServerClient).toHaveBeenCalledWith(
      "http://127.0.0.1:54321",
      "publishable-value",
      expect.any(Object),
    );
  });

  it.each(["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"])("refuses to start without %s", (name) => {
    vi.stubEnv(name, "");
    expect(() => createAuthClientWith(adapter())).toThrow(/npm run env:local/);
    expect(createServerClient).not.toHaveBeenCalled();
  });

  it("reads cookies from the adapter", () => {
    const store = adapter();
    createAuthClientWith(store);
    expect(lastOptions().cookies.getAll()).toEqual([{ name: "a", value: "1" }]);
  });

  it("sets the session cookie defaults to the policy", () => {
    vi.stubEnv("NODE_ENV", "production");
    createAuthClientWith(adapter());
    expect(lastOptions().cookieOptions).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
  });

  it("forces the policy on every cookie the library writes, keeping only its lifetime", () => {
    const store = adapter();
    createAuthClientWith(store);
    const headers = { "Cache-Control": "private, no-store" };
    lastOptions().cookies.setAll(
      [
        {
          name: "sb-x-auth-token",
          value: "v",
          options: {
            httpOnly: false,
            sameSite: "none",
            path: "/x",
            domain: "evil.test",
            maxAge: 9,
          },
        },
        { name: "sb-x-auth-token.1", value: "", options: {} },
      ],
      headers,
    );
    expect(store.setAll).toHaveBeenCalledWith(
      [
        {
          name: "sb-x-auth-token",
          value: "v",
          options: { maxAge: 9, httpOnly: true, sameSite: "lax", secure: false, path: "/" },
        },
        {
          name: "sb-x-auth-token.1",
          value: "",
          options: { httpOnly: true, sameSite: "lax", secure: false, path: "/" },
        },
      ],
      headers,
    );
  });
});
