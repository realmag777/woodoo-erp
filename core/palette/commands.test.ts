// The palette's command filter (docs/design.md 11.1, DIRECTRICES 1.4, 2.4): the core's commands,
// what a module may add through `palette.commands`, what is dropped (malformed, foreign label,
// off-site link, duplicate, not permitted), translation and group order.
import { describe, expect, it } from "vitest";

import type { Actor } from "../db/actor";
import { createHooks, createMemoryOutbox } from "../hooks";
import { coreSettingsSections } from "../settings/sections";

import {
  collectCommands,
  commandOwner,
  coreCommands,
  isValidCommand,
  registerCorePaletteCommands,
  resolvePaletteCommands,
} from "./commands";
import type { PaletteCommand } from "./types";

const actor: Actor = { kind: "human", userId: "00000000-0000-4000-8000-000000000001" };

function hooksWith(...extra: Array<(commands: readonly PaletteCommand[]) => PaletteCommand[]>) {
  const hooks = createHooks({ outbox: createMemoryOutbox() });
  registerCorePaletteCommands(hooks);
  extra.forEach((callback, index) =>
    hooks.forOwner(`mod${index}`).addFilter("palette.commands", callback),
  );
  return hooks;
}

const translate = (key: string, params?: Readonly<Record<string, string>>) =>
  params ? `${key}(${JSON.stringify(params)})` : key;

const moduleCommand = (patch: Partial<PaletteCommand> = {}): PaletteCommand => ({
  id: "crm.new-contact",
  group: "actions",
  label: "crm.palette.newContact",
  run: { kind: "navigate", href: "/crm/contacts/new" },
  ...patch,
});

describe("core palette commands", () => {
  it("offer the three themes, every language, sign out and every Settings section", () => {
    const commands = coreCommands();
    expect(commands.filter((c) => c.run.kind === "theme").map((c) => c.id)).toEqual([
      "core.theme.light",
      "core.theme.dark",
      "core.theme.system",
    ]);
    expect(commands.filter((c) => c.run.kind === "language")).toEqual([
      expect.objectContaining({ id: "core.language.es", labelParams: { language: "Español" } }),
      expect.objectContaining({ id: "core.language.en", labelParams: { language: "English" } }),
    ]);
    expect(commands.some((c) => c.run.kind === "signOut")).toBe(true);
    const settings = commands.filter((c) => c.group === "settings");
    expect(settings).toHaveLength(coreSettingsSections.length);
    // Each section keeps the permission that shows it in the Settings navigation.
    for (const section of coreSettingsSections) {
      expect(settings).toContainEqual(
        expect.objectContaining({
          label: section.label,
          run: { kind: "navigate", href: section.href },
          ...(section.permission ? { permission: section.permission } : {}),
        }),
      );
    }
    expect(new Set(commands.map((c) => c.id)).size).toBe(commands.length);
    expect(commands.every(isValidCommand)).toBe(true);
  });
});

describe("command checks", () => {
  it.each([
    ["an id without owner", moduleCommand({ id: "nope" })],
    ["an id in capitals", moduleCommand({ id: "Crm.thing" })],
    ["a label of another catalog", moduleCommand({ label: "settings.title" })],
    ["a label that is not a key", moduleCommand({ label: "Crear contacto" })],
    ["the records group", { ...moduleCommand(), group: "records" }],
    ["another origin", moduleCommand({ run: { kind: "navigate", href: "https://evil.test/" } })],
    ["a protocol-relative link", moduleCommand({ run: { kind: "navigate", href: "//evil.test" } })],
    ["a dot-segment link", moduleCommand({ run: { kind: "navigate", href: "/.//evil.test" } })],
    ["a backslash link", moduleCommand({ run: { kind: "navigate", href: "/\\evil.test" } })],
    ["a script link", moduleCommand({ run: { kind: "navigate", href: "javascript:alert(1)" } })],
    ["an unknown run kind", { ...moduleCommand(), run: { kind: "eval", code: "1" } }],
    ["an unknown theme", moduleCommand({ run: { kind: "theme", theme: "neon" as never } })],
    ["an unknown language", moduleCommand({ run: { kind: "language", locale: "ru" as never } })],
    [
      "a permission with level none",
      moduleCommand({ permission: { subject: "crm.contact", level: "none" as never } }),
    ],
    ["an extra property", { ...moduleCommand(), onRun: "x" }],
    ["not an object", "crm.thing"],
  ])("refuse %s", (_case, command) => {
    expect(isValidCommand(command)).toBe(false);
  });

  it("accept a module's own command and name its owner", () => {
    expect(isValidCommand(moduleCommand())).toBe(true);
    expect(commandOwner(moduleCommand())).toBe("crm");
    expect(commandOwner({ id: "core.theme.dark" })).toBe("core");
  });
});

describe("resolvePaletteCommands", () => {
  it("drop malformed and duplicate commands, keep the first of an id", async () => {
    const hooks = hooksWith(
      (commands) => [
        ...commands,
        moduleCommand(),
        moduleCommand({ label: "crm.palette.other" }),
        moduleCommand({ id: "crm.bad", run: { kind: "navigate", href: "//evil.test" } }),
        { id: "core.theme.dark", group: "actions", label: "crm.x", run: { kind: "signOut" } },
      ],
      () => "not a list" as never,
    );
    // The second module replaced the list with garbage: nothing survives it.
    expect(await collectCommands(hooks, actor)).toEqual([]);

    const ok = hooksWith((commands) => [
      ...commands,
      moduleCommand(),
      moduleCommand({ label: "crm.palette.other" }),
      moduleCommand({ id: "crm.bad", run: { kind: "navigate", href: "//evil.test" } }),
    ]);
    const collected = await collectCommands(ok, actor);
    expect(collected.filter((c) => c.id === "crm.new-contact")).toEqual([moduleCommand()]);
    expect(collected.some((c) => c.id === "crm.bad")).toBe(false);
    expect(collected).toHaveLength(coreCommands().length + 1);
  });

  it("keep only commands the actor may use, translated, in group order", async () => {
    const hooks = hooksWith((commands) => [
      moduleCommand({ group: "navigation", permission: { subject: "crm.contact", level: "read" } }),
      ...commands,
    ]);
    const granted = new Set(["crm.contact:read", "core.user:read"]);
    const items = await resolvePaletteCommands(
      {
        hooks,
        can: (_actor, { subject, level }) => granted.has(`${subject}:${level}`),
        translate,
      },
      actor,
    );
    const ids = items.map((item) => item.id);
    // Settings sections behind `settings`, `custom_fields` or `modules` are not there.
    expect(ids).toContain("core.settings.users");
    expect(ids).toContain("core.settings.profile");
    expect(ids).not.toContain("core.settings.company");
    expect(ids).not.toContain("core.settings.modules");
    expect(ids).not.toContain("core.settings.custom-fields");
    // Groups in palette order; the module's navigation command first although registered first.
    expect(items[0]?.id).toBe("crm.new-contact");
    const groups = items.map((item) => item.group);
    expect(groups).toEqual([...groups].sort((a, b) => order(a) - order(b)));
    expect(items.find((item) => item.id === "core.language.en")?.label).toBe(
      'shell.palette.commands.language({"language":"English"})',
    );
    expect(items.find((item) => item.id === "core.theme.dark")).toEqual({
      id: "core.theme.dark",
      group: "actions",
      label: "shell.palette.commands.themeDark",
      run: { kind: "theme", theme: "dark" },
    });

    const none = await resolvePaletteCommands({ hooks, can: async () => false, translate }, actor);
    expect(none.map((item) => item.id)).not.toContain("crm.new-contact");
    expect(none.map((item) => item.id)).toContain("core.settings.profile");
  });

  it("skip the commands of a disabled module", async () => {
    const hooks = createHooks({
      outbox: createMemoryOutbox(),
      isEnabled: (owner) => owner !== "crm",
    });
    registerCorePaletteCommands(hooks);
    hooks
      .forOwner("crm")
      .addFilter("palette.commands", (commands) => [...commands, moduleCommand()]);
    const ids = (await collectCommands(hooks, actor)).map((command) => command.id);
    expect(ids).not.toContain("crm.new-contact");
    expect(ids).toContain("core.sign-out");
  });
});

const groupOrder = ["navigation", "settings", "actions", "records"];
function order(group: string): number {
  return groupOrder.indexOf(group);
}
