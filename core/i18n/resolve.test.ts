import { describe, expect, it } from "vitest";

import { defaultLocale, isLocale, locales } from "./config";
import { resolveLocale } from "./resolve";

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
      expect(resolveLocale({ profile: value, cookie: value })).toBe("es");
    },
  );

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
