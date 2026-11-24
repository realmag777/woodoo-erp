import { describe, expect, it } from "vitest";

import { defaultLocale, isLocale, locales } from "./config";
import { hasOwnChoice, resolveLocale } from "./resolve";

describe("resolveLocale", () => {
  it("prefers the profile over the cookie", () => {
    expect(resolveLocale({ profile: "en", cookie: "es" })).toBe("en");
  });

  it("uses the cookie for guests", () => {
    expect(resolveLocale({ cookie: "en" })).toBe("en");
  });

  it("falls back to Spanish", () => {
    expect(resolveLocale({})).toBe("es");
    expect(defaultLocale).toBe("es");
  });

  it.each([["fr"], ["EN"], [""], ["es-ES"], ["en;q=1"]])(
    "ignores a language without translation files: %j",
    (value) => {
      expect(resolveLocale({ profile: value, cookie: value, system: value })).toBe("es");
    },
  );

  it("uses the Settings default when neither the profile nor the cookie decides", () => {
    expect(resolveLocale({ system: "en" })).toBe("en");
    expect(resolveLocale({ profile: "es", cookie: "en", system: "en" })).toBe("es");
    expect(resolveLocale({ cookie: "es", system: "en" })).toBe("es");
    expect(resolveLocale({ profile: "xx", cookie: "yy", system: "en" })).toBe("en");
    expect(resolveLocale({ system: "fr" })).toBe("es");
  });

  it("knows when the profile or the cookie decides (no need to read Settings)", () => {
    expect(hasOwnChoice({ profile: "en" })).toBe(true);
    expect(hasOwnChoice({ cookie: "es" })).toBe(true);
    expect(hasOwnChoice({ profile: "xx", cookie: null })).toBe(false);
    expect(hasOwnChoice({})).toBe(false);
  });

  it("skips an unknown profile language and uses the cookie", () => {
    expect(resolveLocale({ profile: "de", cookie: "en" })).toBe("en");
  });
});

describe("isLocale", () => {
  it("accepts exactly the enabled languages", () => {
    for (const locale of locales) expect(isLocale(locale)).toBe(true);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale(42)).toBe(false);
  });
});
