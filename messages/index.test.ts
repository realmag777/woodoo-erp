import { describe, expect, it } from "vitest";

import en from "./en.json";
import es from "./es.json";
import { defaultLocale, getMessages, locales } from "./index";

// Flattens nested messages into [dotted key, value] pairs, e.g. ["home.title", "WooDoo"].
function leaves(value: unknown, prefix = ""): Array<[string, unknown]> {
  if (typeof value !== "object" || value === null) return [[prefix, value]];
  return Object.entries(value).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

const keys = (value: unknown) =>
  leaves(value)
    .map(([key]) => key)
    .sort();

describe("core messages", () => {
  it("uses Spanish as the default locale", () => {
    expect(defaultLocale).toBe("es");
    expect(getMessages()).toEqual(es);
  });

  it("returns the catalog of each enabled locale", () => {
    expect(locales).toEqual(["es", "en"]);
    expect(getMessages("en")).toEqual(en);
  });

  it("has the same keys in every language", () => {
    expect(keys(en)).toEqual(keys(es));
  });

  it.each(locales)("has no empty or non-string values in %s", (locale) => {
    for (const [key, value] of leaves(getMessages(locale))) {
      expect(typeof value, key).toBe("string");
      expect(String(value).trim(), key).not.toBe("");
    }
  });
});
