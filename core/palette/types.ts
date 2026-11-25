// Command palette vocabulary (DIRECTRICES 5.3, docs/design.md 11.1), shared by the server (the
// filter `palette.commands`, the record search) and the browser (the palette itself). Plain
// module: no server-only imports.
import type { Locale } from "../i18n/config";
import type { Permission } from "../permissions/types";
import type { Theme } from "../preferences/theme";

/**
 * What running a command does. The browser knows these kinds only, so a command from a module
 * can navigate but never run code of its own in the palette.
 */
export type PaletteRun =
  | { readonly kind: "navigate"; readonly href: string }
  | { readonly kind: "theme"; readonly theme: Theme }
  | { readonly kind: "language"; readonly locale: Locale }
  | { readonly kind: "signOut" };

/** Groups of the palette, in display order (records come from the server search). */
export const paletteGroups = ["navigation", "settings", "actions", "records"] as const;
export type PaletteGroup = (typeof paletteGroups)[number];

/**
 * A command registered through the filter `palette.commands`. `id` is `<owner>.<name>` (the
 * owner is `core` or the module id); `label` is an i18n key — a key of the core catalog for the
 * core, `<module id>.<key>` of the module's own catalog for a module (tests/i18n/slot-keys.test.ts
 * checks both in every language).
 */
export interface PaletteCommand {
  readonly id: string;
  readonly group: Exclude<PaletteGroup, "records">;
  readonly label: string;
  /** Literal values for the label's placeholders (e.g. a language's own name). */
  readonly labelParams?: Readonly<Record<string, string>>;
  /** Shown only to people with this permission. */
  readonly permission?: Permission;
  readonly run: PaletteRun;
}

/** A command as the browser gets it: label translated, permission already checked. */
export interface PaletteItem {
  readonly id: string;
  readonly group: PaletteGroup;
  readonly label: string;
  /** Short text on the right (e.g. the model of a record). */
  readonly hint?: string;
  readonly run: PaletteRun;
}

/** Minimum characters before the record search runs (docs/design.md 11.1). */
export const PALETTE_SEARCH_MIN = 2;
export const PALETTE_SEARCH_MAX = 100;
/** Results per model and in total. */
export const PALETTE_RESULTS_PER_MODEL = 5;
export const PALETTE_RESULTS_MAX = 20;

/** One record found by the palette search. */
export interface PaletteRecord {
  readonly subject: string;
  readonly id: string;
  readonly title: string;
  /** The model's singular label in the active language. */
  readonly model: string;
  readonly href: string;
}

export type PaletteSearchResult =
  | { readonly status: "ok"; readonly records: readonly PaletteRecord[] }
  | { readonly status: "limited" }
  | { readonly status: "error" };
