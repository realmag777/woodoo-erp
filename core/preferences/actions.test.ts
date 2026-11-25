// Theme and guest-language cookies: written only for a same-origin request with a known value,
// always with the preference cookie policy (httpOnly, SameSite=Lax, one year).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ headers: new Headers(), set: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: async () => mocks.headers,
  cookies: async () => ({ set: mocks.set }),
}));

import { setDensityAction, setLocaleAction, setSidebarAction, setThemeAction } from "./actions";

const sameOrigin = () => new Headers({ host: "127.0.0.1:3300", origin: "http://127.0.0.1:3300" });
const crossSite = () => new Headers({ host: "127.0.0.1:3300", origin: "https://evil.test" });
const ONE_YEAR = 365 * 24 * 60 * 60;

function form(name: string, value: string | Blob): FormData {
  const data = new FormData();
  data.set(name, value);
  return data;
}

describe("preference actions", () => {
  beforeEach(() => {
    mocks.set.mockClear();
    mocks.headers = sameOrigin();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["light", "dark", "system"])("stores the theme %s", async (theme) => {
    await setThemeAction(form("theme", theme));
    expect(mocks.set).toHaveBeenCalledWith("woodoo_theme", theme, {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: ONE_YEAR,
    });
  });

  it("marks the cookie Secure in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await setThemeAction(form("theme", "dark"));
    expect(mocks.set).toHaveBeenCalledWith(
      "woodoo_theme",
      "dark",
      expect.objectContaining({ secure: true }),
    );
  });

  it.each(["collapsed", "expanded"])("stores the sidebar state %s", async (state) => {
    await setSidebarAction(form("sidebar", state));
    expect(mocks.set).toHaveBeenCalledWith(
      "woodoo_sidebar",
      state,
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/", maxAge: ONE_YEAR }),
    );
  });

  it.each(["compact", "comfortable"])("stores the list density %s", async (density) => {
    await setDensityAction(form("density", density));
    expect(mocks.set).toHaveBeenCalledWith(
      "woodoo_density",
      density,
      expect.objectContaining({ httpOnly: true, sameSite: "lax", path: "/", maxAge: ONE_YEAR }),
    );
  });

  it.each(["en", "es"])("stores the guest language %s", async (locale) => {
    await setLocaleAction(form("locale", locale));
    expect(mocks.set).toHaveBeenCalledWith(
      "woodoo_locale",
      locale,
      expect.objectContaining({ httpOnly: true, maxAge: ONE_YEAR }),
    );
  });

  it.each([
    ["an unknown theme", () => setThemeAction(form("theme", "neon"))],
    ["a file as theme", () => setThemeAction(form("theme", new Blob(["dark"])))],
    ["no theme", () => setThemeAction(new FormData())],
    ["an unknown language", () => setLocaleAction(form("locale", "ru"))],
    ["no language", () => setLocaleAction(new FormData())],
    ["an unknown sidebar state", () => setSidebarAction(form("sidebar", "wide"))],
    ["no sidebar state", () => setSidebarAction(new FormData())],
    ["an unknown density", () => setDensityAction(form("density", "dense"))],
    ["no density", () => setDensityAction(new FormData())],
  ])("ignores %s", async (_case, run) => {
    await run();
    expect(mocks.set).not.toHaveBeenCalled();
  });

  it.each([
    ["theme", () => setThemeAction(form("theme", "dark"))],
    ["language", () => setLocaleAction(form("locale", "en"))],
    ["sidebar", () => setSidebarAction(form("sidebar", "collapsed"))],
    ["density", () => setDensityAction(form("density", "compact"))],
  ])("ignores a %s change sent from another site", async (_case, run) => {
    mocks.headers = crossSite();
    await run();
    expect(mocks.set).not.toHaveBeenCalled();
  });
});
