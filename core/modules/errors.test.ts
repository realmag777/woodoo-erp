import { describe, expect, it } from "vitest";

import { getMessages, locales } from "@/messages";

import { ModuleError, moduleErrorMessageKeys } from "./errors";
import { conflictKinds } from "./validate";

// Resolves a dotted key such as "errors.modules.notFound" in a messages object.
function lookup(messages: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );
}

// Error keys of the core outside the module registry.
const otherCoreErrorKeys = ["errors.hooks.invalidPriority", "errors.slots.invalidName"];

describe("core error messages", () => {
  it.each(locales)("has a translation for every error key in %s", (locale) => {
    const messages = getMessages(locale);
    for (const key of [...Object.values(moduleErrorMessageKeys), ...otherCoreErrorKeys]) {
      expect(typeof lookup(messages, key), key).toBe("string");
    }
  });

  it.each(locales)("translates every conflict kind in %s instead of showing its code", (locale) => {
    const conflict = String(lookup(getMessages(locale), "errors.modules.conflict"));
    // An ICU select over {kind}: one case with a non-empty label per kind, plus "other".
    expect(conflict).toContain("{kind, select,");
    for (const kind of [...conflictKinds, "other"]) {
      expect(conflict, kind).toMatch(new RegExp(String.raw`\b${kind} \{[^{}]+\}`));
    }
  });

  it("builds a ModuleError with code, i18n key and parameters", () => {
    const error = new ModuleError("module_not_found", { module: "sales" });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ModuleError");
    expect(error.code).toBe("module_not_found");
    expect(error.messageKey).toBe("errors.modules.notFound");
    expect(error.params).toEqual({ module: "sales" });
    expect(error.message).toBe('errors.modules.notFound {"module":"sales"}');
  });
});
