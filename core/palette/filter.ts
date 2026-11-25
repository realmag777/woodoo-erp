// What the command palette lists for a query (docs/design.md 11.1): the commands whose label
// holds every word typed — case and accents ignored — then the records the server found, in
// palette group order. Plain module, shared with the browser.
import { paletteGroups, type PaletteGroup, type PaletteItem, type PaletteRecord } from "./types";

/** A group of the palette list (the shape the autocomplete takes). */
export interface PaletteListGroup {
  readonly [key: string]: unknown;
  readonly value: PaletteGroup;
  readonly items: PaletteItem[];
}

/** Case- and accent-insensitive text for matching ("Configuración" ~ "configuracion"). */
export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

/** The commands whose label contains every word of `query` (all of them for an empty query). */
export function filterCommands(items: readonly PaletteItem[], query: string): PaletteItem[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...items];
  return items.filter((item) => {
    const label = foldText(item.label);
    return words.every((word) => label.includes(word));
  });
}

/** Records of the server search as palette items (the server already matched them). */
export function recordItems(records: readonly PaletteRecord[]): PaletteItem[] {
  return records.map((record) => ({
    id: `record:${record.subject}:${record.id}`,
    group: "records",
    label: record.title,
    hint: record.model,
    run: { kind: "navigate", href: record.href },
  }));
}

/** Items in palette group order, empty groups left out. */
export function groupItems(items: readonly PaletteItem[]): PaletteListGroup[] {
  return paletteGroups
    .map((group) => ({ value: group, items: items.filter((item) => item.group === group) }))
    .filter((group) => group.items.length > 0);
}
