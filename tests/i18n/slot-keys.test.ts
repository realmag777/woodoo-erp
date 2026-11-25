// The i18n keys of UI slot entries, palette commands and module timeline entries exist in every
// language (DIRECTRICES 4.2):
// read from the slot registry and the `palette.commands` filter of the real engine — the core's
// entries and every module's — not from a list here, so a new Settings section, menu entry or
// palette command is covered the day it is registered. A core key is in messages/*.json; a
// module's is `<module id>.<key>` in its own catalog (modules/<id>/i18n).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { Actor } from "@/core/db";
import { createEngine } from "@/core/engine";
import { createHooks, createMemoryOutbox } from "@/core/hooks";
import { createMemoryModuleStateStore } from "@/core/modules";
import {
  collectCommands,
  commandOwner,
  registerCorePaletteCommands,
} from "@/core/palette/commands";
import type { PaletteCommand } from "@/core/palette/types";
import { createSlots, slotsWithKeys, slotsWithLinks, type SlotEntry } from "@/core/slots";
import { checkModuleEntries, ownedEntries, type ModuleEntry } from "@/core/timeline/module-entries";
import en from "@/messages/en.json";
import es from "@/messages/es.json";
import { modules } from "@/modules";

const root = join(import.meta.dirname, "..", "..");
const locales = ["es", "en"] as const;
const core = { es, en } as const;
const someone: Actor = { kind: "human", userId: "00000000-0000-4000-8000-000000000001" };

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

/** The languages where `owner`'s key is missing or empty (a module's: in its own catalog). */
function missingIn(owner: string, key: string): string[] {
  return locales.filter((locale) => {
    const value =
      owner === "core"
        ? lookup(core[locale], key)
        : key.startsWith(`${owner}.`)
          ? lookup(moduleCatalog(owner, locale), key.slice(owner.length + 1))
          : undefined;
    return typeof value !== "string" || value.trim() === "";
  });
}

/** The keys of `entries` missing in some language, as "<locale> <owner> <slot>: <key>". */
function missingKeys(entries: readonly SlotEntry[]): string[] {
  return entries.flatMap((entry) =>
    (entry.i18nKeys ?? []).flatMap((key) =>
      missingIn(entry.owner, key).map((locale) => `${locale} ${entry.owner} ${entry.slot}: ${key}`),
    ),
  );
}

/** Labels of palette commands missing in some language, as "<locale> <id>: <key>". */
function missingCommandKeys(commands: readonly PaletteCommand[]): string[] {
  return commands.flatMap((command) =>
    missingIn(commandOwner(command), command.label).map(
      (locale) => `${locale} ${command.id}: ${command.label}`,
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
    // The core's menu items at least (Panel, Settings), each listing its label.
    const menu = entries.filter((entry) => entry.slot === "app.menu");
    expect(menu.length).toBeGreaterThanOrEqual(2);
    for (const entry of menu) expect(entry.i18nKeys).toContain(entry.link?.label);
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

  it("refuses an entry of a keyed slot without its keys, and a menu entry without a link", () => {
    const slots = createSlots({ permissions: { can: () => true } });
    expect(slotsWithKeys).toEqual(["settings.sections", "app.menu"]);
    expect(slotsWithLinks).toEqual(["app.menu"]);
    for (const slot of slotsWithKeys) {
      expect(() => slots.registerSlot(slot, () => null)).toThrow(
        expect.objectContaining({ code: "slot_keys_required" }),
      );
    }
    expect(() =>
      slots.registerSlot("app.menu", () => null, { i18nKeys: ["shell.menu.settings"] }),
    ).toThrow(expect.objectContaining({ code: "slot_link_invalid" }));
    slots.registerSlot("settings.sections", () => null, { i18nKeys: ["settings.title"] });
    slots.registerSlot("app.menu", () => null, {
      i18nKeys: ["shell.menu.settings"],
      link: { href: "/settings", label: "shell.menu.settings" },
    });
    slots.registerSlot("app.topbar", () => null);
    expect(slots.listEntries().map((entry) => [entry.slot, entry.i18nKeys])).toEqual([
      ["settings.sections", ["settings.title"]],
      ["app.menu", ["shell.menu.settings"]],
      ["app.topbar", undefined],
    ]);
  });
});

describe("i18n keys of palette commands", () => {
  it("exist in every language for every command of the filter", async () => {
    const engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    const commands = await collectCommands(engine.modules.hooks, someone);
    // The core's at least: 8 Settings sections, 3 themes, 2 languages, sign out.
    expect(commands.length).toBeGreaterThanOrEqual(14);
    expect(missingCommandKeys(commands)).toEqual([]);
  });

  it("would catch a missing label of the core or of a module", async () => {
    const hooks = createHooks({ outbox: createMemoryOutbox() });
    registerCorePaletteCommands(hooks);
    hooks.forOwner("ventas").addFilter("palette.commands", (commands) => [
      ...commands,
      {
        id: "ventas.new",
        group: "actions",
        label: "ventas.palette.new",
        run: { kind: "signOut" },
      },
    ]);
    const commands = await collectCommands(hooks, someone);
    expect(missingCommandKeys(commands)).toEqual([
      "es ventas.new: ventas.palette.new",
      "en ventas.new: ventas.palette.new",
    ]);
    const nope: PaletteCommand = {
      id: "core.x",
      group: "actions",
      label: "shell.palette.commands.nope",
      run: { kind: "signOut" },
    };
    expect(missingCommandKeys([nope])).toHaveLength(2);
  });
});

describe("i18n keys of module timeline entries", () => {
  const target = { model: "core.user", recordId: someone.userId };

  /** Summary keys of entries missing in some language, as "<locale> <id>: <key>". */
  function missingEntryKeys(entries: readonly ModuleEntry[]): string[] {
    return entries.flatMap((entry) =>
      missingIn(entry.owner, entry.summaryKey).map(
        (locale) => `${locale} ${entry.id}: ${entry.summaryKey}`,
      ),
    );
  }

  it("exist in every language for every entry of the filter", async () => {
    const engine = await createEngine(modules, { moduleState: createMemoryModuleStateStore() });
    const entries = checkModuleEntries(
      ownedEntries(await engine.modules.hooks.traceFilters("timeline.entries", [], target)),
    );
    expect(missingEntryKeys(entries)).toEqual([]);
  });

  it("would catch a missing summary of a module", async () => {
    const hooks = createHooks({ outbox: createMemoryOutbox() });
    hooks.forOwner("ventas").addFilter("timeline.entries", (entries) => [
      ...entries,
      {
        id: "ventas.quote-sent-1",
        at: "2026-11-25T10:00:00Z",
        kind: "quote_sent",
        summaryKey: "ventas.timeline.quoteSent",
      },
    ]);
    const entries = checkModuleEntries(
      ownedEntries(await hooks.traceFilters("timeline.entries", [], target)),
    );
    expect(missingEntryKeys(entries)).toEqual([
      "es ventas.quote-sent-1: ventas.timeline.quoteSent",
      "en ventas.quote-sent-1: ventas.timeline.quoteSent",
    ]);
  });
});
