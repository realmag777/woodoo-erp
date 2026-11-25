// The next-intl request configuration: language from the profile, then the guest cookie, then
// the Settings default, then Spanish; the messages of that language and the company time zone.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessages } from "@/messages";

const mocks = vi.hoisted(() => ({
  user: null as { user: { locale: string } } | null,
  cookie: undefined as string | undefined,
  system: null as string | null,
  systemReads: 0,
}));

vi.mock("next-intl/server", () => ({
  // The real helper only tags the function for Next.js; the test calls it directly.
  getRequestConfig: <F>(fn: F) => fn,
}));
vi.mock("@/core/auth/session", () => ({ getCurrentUser: async () => mocks.user }));
vi.mock("@/core/settings/language", () => ({
  systemDefaultLanguage: async () => {
    mocks.systemReads++;
    return mocks.system;
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "woodoo_locale" && mocks.cookie !== undefined
        ? { name, value: mocks.cookie }
        : undefined,
  }),
}));

import { moduleCatalog, moduleNamespaces, withModuleMessages } from "./module-messages";
import { createRequestConfig } from "./request";

type Resolved = { locale: string; messages: Record<string, unknown>; timeZone: string };
const resolve = createRequestConfig([]) as unknown as () => Promise<Resolved>;

// A module with catalogs in both languages, and one with Spanish only.
const shop = {
  id: "shop",
  name: "shop.module.name",
  version: "1.0.0",
  messages: { es: { menu: { items: "Artículos" } }, en: { menu: { items: "Items" } } },
};
const spanishOnly = { id: "solo", messages: { es: { title: "Solo" } } };

describe("i18n request config", () => {
  beforeEach(() => {
    mocks.user = null;
    mocks.cookie = undefined;
    mocks.system = null;
    mocks.systemReads = 0;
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
    expect(config.messages).toEqual(getMessages("en"));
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

  it("gives a guest without a choice the Settings default language", async () => {
    mocks.system = "en";
    const config = await resolve();
    expect(config.locale).toBe("en");
    expect(config.messages).toEqual(getMessages("en"));
  });

  it("does not read the Settings default when the profile or the cookie decides", async () => {
    mocks.system = "en";
    mocks.user = { user: { locale: "es" } };
    expect((await resolve()).locale).toBe("es");
    mocks.user = null;
    mocks.cookie = "es";
    expect((await resolve()).locale).toBe("es");
    expect(mocks.systemReads).toBe(0);
  });

  it("loads each module's catalog under its id, in the request's language", async () => {
    mocks.cookie = "en";
    const withModules = createRequestConfig([shop]) as unknown as () => Promise<Resolved>;
    const config = await withModules();
    expect(config.messages.shop).toEqual({ menu: { items: "Items" } });
    expect(config.messages.common).toEqual(getMessages("en").common);
  });
});

describe("module catalogs", () => {
  it("fall back to the default language, else to an empty catalog", () => {
    expect(moduleCatalog(spanishOnly, "en")).toEqual({ title: "Solo" });
    expect(moduleCatalog({}, "en")).toEqual({});
  });

  it("refuse a module id that is a core namespace", () => {
    expect(() => withModuleMessages(getMessages("es"), [{ id: "views" }], "es")).toThrow(
      /core message namespace/,
    );
  });

  it("hand the browser the module namespaces only", () => {
    const merged = withModuleMessages(getMessages("es"), [shop], "es");
    expect(moduleNamespaces(merged, [shop, { id: "absent" }])).toEqual({
      shop: { menu: { items: "Artículos" } },
    });
  });
});
