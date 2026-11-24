// The next-intl request configuration: language from the profile, then the guest cookie, then
// Spanish; the messages of that language and the company time zone.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessages } from "@/messages";

const mocks = vi.hoisted(() => ({
  user: null as { user: { locale: string } } | null,
  cookie: undefined as string | undefined,
}));

vi.mock("next-intl/server", () => ({
  // The real helper only tags the function for Next.js; the test calls it directly.
  getRequestConfig: <F>(fn: F) => fn,
}));
vi.mock("@/core/auth/session", () => ({ getCurrentUser: async () => mocks.user }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "woodoo_locale" && mocks.cookie !== undefined
        ? { name, value: mocks.cookie }
        : undefined,
  }),
}));

import requestConfig from "./request";

const resolve = requestConfig as unknown as () => Promise<{
  locale: string;
  messages: unknown;
  timeZone: string;
}>;

describe("i18n request config", () => {
  beforeEach(() => {
    mocks.user = null;
    mocks.cookie = undefined;
  });

  it("renders a guest without a choice in Spanish, Madrid time", async () => {
    expect(await resolve()).toEqual({
      locale: "es",
      messages: getMessages("es"),
      timeZone: "Europe/Madrid",
    });
  });

  it("uses the guest's language cookie", async () => {
    mocks.cookie = "en";
    const config = await resolve();
    expect(config.locale).toBe("en");
    expect(config.messages).toBe(getMessages("en"));
  });

  it("prefers the signed-in user's profile over the cookie", async () => {
    mocks.user = { user: { locale: "es" } };
    mocks.cookie = "en";
    expect((await resolve()).locale).toBe("es");
  });

  it("falls back to the cookie when the profile names an unknown language", async () => {
    mocks.user = { user: { locale: "xx" } };
    mocks.cookie = "en";
    expect((await resolve()).locale).toBe("en");
  });
});
