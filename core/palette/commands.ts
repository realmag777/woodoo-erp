// The palette's commands (DIRECTRICES 1.4, 5.3; docs/design.md 11.1): the core and every enabled
// module append theirs through the filter `palette.commands`; this file adds the core's own and
// turns the filter's output into what the browser gets — malformed commands dropped, duplicates
// dropped (first wins), commands the actor may not use dropped, labels translated. Pure logic
// with injected ports: the app passes the real hooks, `can` and translator.
import { z } from "zod";

import type { Actor } from "../db/actor";
import type { Hooks } from "../hooks";
import { locales } from "../i18n/config";
import { ownLanguageName } from "../i18n/names";
import type { CoreMessageKey } from "../i18n/keys";
import type { Permission, RequiredLevel } from "../permissions/types";
import { themes } from "../preferences/theme";
import { coreSettingsSections } from "../settings/sections";
import { isOnSitePath } from "../slots/registry";

import { paletteGroups, type PaletteCommand, type PaletteItem } from "./types";

const themeLabels = {
  light: "shell.palette.commands.themeLight",
  dark: "shell.palette.commands.themeDark",
  system: "shell.palette.commands.themeSystem",
} as const satisfies Record<(typeof themes)[number], CoreMessageKey>;

/** The core's commands: theme, language, sign out, and one per Settings section. */
export function coreCommands(): PaletteCommand[] {
  const language: CoreMessageKey = "shell.palette.commands.language";
  const signOut: CoreMessageKey = "shell.palette.commands.signOut";
  return [
    ...coreSettingsSections.map((section): PaletteCommand => ({
      id: `core.settings.${section.id}`,
      group: "settings",
      label: section.label,
      ...(section.permission ? { permission: section.permission } : {}),
      run: { kind: "navigate", href: section.href },
    })),
    ...themes.map((theme): PaletteCommand => ({
      id: `core.theme.${theme}`,
      group: "actions",
      label: themeLabels[theme],
      run: { kind: "theme", theme },
    })),
    ...locales.map((locale): PaletteCommand => ({
      id: `core.language.${locale}`,
      group: "actions",
      label: language,
      labelParams: { language: ownLanguageName(locale) },
      run: { kind: "language", locale },
    })),
    { id: "core.sign-out", group: "actions", label: signOut, run: { kind: "signOut" } },
  ];
}

/** Registers the core's commands as the core (the filter's first callback). */
export function registerCorePaletteCommands(hooks: Hooks): void {
  hooks.addFilter("palette.commands", (commands) => [...commands, ...coreCommands()], 0);
}

const idPattern = /^[a-z][a-z0-9_]*\.[a-z0-9_.-]{1,80}$/;
const keyPattern = /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_-]+)+$/;
const levels = ["read", "write", "delete"] as const satisfies readonly RequiredLevel[];

const runSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("navigate"), href: z.string().refine(isOnSitePath) }),
  z.strictObject({ kind: z.literal("theme"), theme: z.enum(themes) }),
  z.strictObject({ kind: z.literal("language"), locale: z.enum(locales) }),
  z.strictObject({ kind: z.literal("signOut") }),
]);

const commandSchema = z.strictObject({
  id: z.string().regex(idPattern),
  group: z.enum(paletteGroups).exclude(["records"]),
  label: z.string().regex(keyPattern),
  labelParams: z.record(z.string(), z.string().max(200)).optional(),
  permission: z
    .strictObject({ subject: z.string().min(1).max(100), level: z.enum(levels) })
    .optional(),
  run: runSchema,
});

/** The owner of a command: the first part of its id. */
export function commandOwner(command: Pick<PaletteCommand, "id">): string {
  return command.id.split(".")[0] ?? "";
}

/**
 * A well-formed command whose label belongs to its owner: a module's label is a key of its own
 * catalog (`<module id>.…`); a core command's is a core key.
 */
export function isValidCommand(command: unknown): command is PaletteCommand {
  const parsed = commandSchema.safeParse(command);
  if (!parsed.success) return false;
  const owner = commandOwner(parsed.data);
  return owner === "core" || parsed.data.label.startsWith(`${owner}.`);
}

export interface ResolveDeps {
  readonly hooks: Pick<Hooks, "applyFilters">;
  readonly can: (actor: Actor, permission: Permission) => Promise<boolean> | boolean;
  readonly translate: (key: string, params?: Readonly<Record<string, string>>) => string;
}

/** Every command of the filter, checked and deduplicated (no permission check, no translation). */
export async function collectCommands(
  hooks: Pick<Hooks, "applyFilters">,
  actor: Actor,
): Promise<PaletteCommand[]> {
  const raw: readonly unknown[] = await hooks.applyFilters("palette.commands", [], actor);
  const seen = new Set<string>();
  const commands: PaletteCommand[] = [];
  for (const command of Array.isArray(raw) ? raw : []) {
    if (!isValidCommand(command) || seen.has(command.id)) continue;
    seen.add(command.id);
    commands.push(command);
  }
  return commands;
}

/** The commands `actor` may use, translated, in group order (registration order inside). */
export async function resolvePaletteCommands(
  deps: ResolveDeps,
  actor: Actor,
): Promise<PaletteItem[]> {
  const commands = await collectCommands(deps.hooks, actor);
  const allowed = await Promise.all(
    commands.map((command) =>
      command.permission ? deps.can(actor, command.permission) : Promise.resolve(true),
    ),
  );
  const items = commands
    .filter((_, index) => allowed[index] === true)
    .map((command): PaletteItem => ({
      id: command.id,
      group: command.group,
      label: deps.translate(command.label, command.labelParams),
      run: command.run,
    }));
  const order = (item: PaletteItem) => paletteGroups.indexOf(item.group);
  // Array.prototype.sort is stable: registration order stays inside a group.
  return items.sort((a, b) => order(a) - order(b));
}
