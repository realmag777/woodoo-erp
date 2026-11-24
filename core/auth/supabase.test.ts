// The request-bound auth client: it reads and writes the session cookies of the Next.js cookie
// store, and a read-only store (server component render) does not break the request.
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CookieAdapter, CookieToSet } from "./supabase-client";

const store = vi.hoisted(() => ({
  getAll: vi.fn(() => [{ name: "sb-x-auth-token", value: "v", path: "/" }]),
  set: vi.fn(),
}));
vi.mock("next/headers", () => ({ cookies: async () => store }));

const createAuthClientWith = vi.hoisted(() =>
  vi.fn<(adapter: CookieAdapter) => unknown>(() => ({ auth: {} })),
);
vi.mock("./supabase-client", () => ({ createAuthClientWith }));

import { createAuthClient } from "./supabase";

const cookie: CookieToSet = {
  name: "sb-x-auth-token",
  value: "new",
  options: { httpOnly: true, sameSite: "lax", secure: false, path: "/", maxAge: 60 },
};

async function boundAdapter(): Promise<CookieAdapter> {
  await createAuthClient();
  const adapter = createAuthClientWith.mock.calls.at(-1)?.[0];
  if (!adapter) throw new Error("no client created");
  return adapter;
}

describe("createAuthClient", () => {
  beforeEach(() => {
    store.set.mockReset();
    createAuthClientWith.mockClear();
  });

  it("returns the client built over the request's cookies", async () => {
    expect(await createAuthClient()).toEqual({ auth: {} });
  });

  it("passes only name and value of each cookie to the library", async () => {
    const adapter = await boundAdapter();
    expect(adapter.getAll()).toEqual([{ name: "sb-x-auth-token", value: "v" }]);
  });

  it("writes refreshed cookies with the options the factory enforced", async () => {
    const adapter = await boundAdapter();
    adapter.setAll([cookie], {});
    expect(store.set).toHaveBeenCalledWith(cookie.name, cookie.value, cookie.options);
  });

  it("ignores the write where cookies are read-only (server component render)", async () => {
    store.set.mockImplementation(() => {
      throw new Error("Cookies can only be modified in a Server Action or Route Handler");
    });
    const adapter = await boundAdapter();
    expect(() => adapter.setAll([cookie], {})).not.toThrow();
  });
});
