// The i18n keys of UI slot entries exist in every language (DIRECTRICES 4.2): read from the slot
// registry of the real engine — the core's entries and every module's — not from a list here, so
// a new Settings section (or any entry that lists its keys) is covered the day it is registered.
// A core entry's keys are in messages/*.json; a module's are `<module id>.<key>` in its own
// catalog (modules/<id>/i18n).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { createEngine } from "@/core/engine";
import { createMemoryModuleStateStore } from "@/core/modules";
import { createSlots, slotsWithKeys, type SlotEntry } from "@/core/slots";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { modules } from "@/modules";

const root = join(import.meta.dirname, "..", "..");
const locales = ["es", "en"] as const;
const core = { es, en } as const;

function lookup(catalog: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    );
}

function moduleCatalog(owner: string, locale: string): unknown {
  const file = join(root, "modules", owner, "i18n", `${locale}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

/** The keys of `entries` missing in some language, as "<locale> <owner> <slot>: <key>". */
function missingKeys(entries: readonly SlotEntry[]): string[] {
  return entries.flatMap((entry) =>
    (entry.i18nKeys ?? []).flatMap((key) =>
      locales
        .filter((locale) => {
          const value =
            entry.owner === "core"
              ? lookup(core[locale], key)
              : key.startsWith(`${entry.owner}.`)
                ? lookup(moduleCatalog(entry.owner, locale), key.slice(entry.owner.length + 1))
                : undefined;
          return typeof value !== "string" || value.trim() === "";
        })
        .map((locale) => `${locale} ${entry.owner} ${entry.slot}: ${key}`),
    ),
  );
}

describe("i18n keys of slot entries", () => {
  it("exist in every language for every registered entry", async () => {
    const engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    const entries = engine.modules.slots.listEntries();
    const sections = entries.filter((entry) => entry.slot === "settings.sections");
    // The core's eight sections at least, each with its label and description.
    expect(sections.length).toBeGreaterThanOrEqual(8);
    for (const entry of sections) expect(entry.i18nKeys?.length, entry.owner).toBe(2);
    expect(missingKeys(entries)).toEqual([]);
  });

  it("would catch a missing key of the core or of a module", () => {
    const entry = (owner: string, key: string): SlotEntry => ({
      slot: "settings.sections",
      owner,
      component: () => null,
      priority: 10,
      i18nKeys: [key],
    });
    expect(missingKeys([entry("core", "settings.sections.taxes.title")])).toEqual([]);
    expect(missingKeys([entry("core", "settings.sections.taxes.nope")])).toEqual([
      "es core settings.sections: settings.sections.taxes.nope",
      "en core settings.sections: settings.sections.taxes.nope",
    ]);
    // A module's key must be in its own namespace and catalog.
    expect(missingKeys([entry("ventas", "ventas.settings.title")])).toHaveLength(2);
    expect(missingKeys([entry("ventas", "settings.sections.taxes.title")])).toHaveLength(2);
  });

  it("refuses an entry of a keyed slot without its keys", () => {
    const slots = createSlots({ permissions: { can: () => true } });
    expect(slotsWithKeys).toContain("settings.sections");
    expect(() => slots.registerSlot("settings.sections", () => null)).toThrow(
      expect.objectContaining({ code: "slot_keys_required" }),
    );
    slots.registerSlot("settings.sections", () => null, { i18nKeys: ["settings.title"] });
    slots.registerSlot("app.menu", () => null);
    expect(slots.listEntries().map((entry) => [entry.slot, entry.i18nKeys])).toEqual([
      ["settings.sections", ["settings.title"]],
      ["app.menu", undefined],
    ]);
  });
});
