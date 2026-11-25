// What the palette lists for a query (docs/design.md 11.1): accent- and case-insensitive matching
// of every word, records added as they come from the server, groups in palette order.
import { describe, expect, it } from "vitest";

import { filterCommands, foldText, groupItems, recordItems } from "./filter";
import type { PaletteItem } from "./types";

const item = (id: string, label: string, group: PaletteItem["group"] = "actions"): PaletteItem => ({
  id,
  group,
  label,
  run: { kind: "navigate", href: "/" },
});

const items = [
  item("a", "Configuración de la empresa", "settings"),
  item("b", "Cambiar al tema oscuro"),
  item("c", "Panel", "navigation"),
  item("d", "Ajustes", "navigation"),
];

describe("foldText", () => {
  it("drops accents and case, keeps ñ's letter", () => {
    expect(foldText("Configuración ÁÉÍÓÚ Ü")).toBe("configuracion aeiou u");
    expect(foldText("España")).toBe("espana");
    expect(foldText("")).toBe("");
  });
});

describe("filterCommands", () => {
  it("lists everything for an empty or blank query", () => {
    expect(filterCommands(items, "")).toEqual(items);
    expect(filterCommands(items, "   ")).toEqual(items);
  });

  it("matches without accents or case, in either direction", () => {
    expect(filterCommands(items, "configuracion").map((i) => i.id)).toEqual(["a"]);
    expect(filterCommands(items, "OSCURO").map((i) => i.id)).toEqual(["b"]);
    expect(filterCommands([item("x", "Tema oscuro")], "Temá").map((i) => i.id)).toEqual(["x"]);
  });

  it("needs every word, in any order", () => {
    expect(filterCommands(items, "empresa config").map((i) => i.id)).toEqual(["a"]);
    expect(filterCommands(items, "tema  cambiar").map((i) => i.id)).toEqual(["b"]);
    expect(filterCommands(items, "tema empresa")).toEqual([]);
  });

  it("finds nothing when no label holds the text", () => {
    expect(filterCommands(items, "qxw")).toEqual([]);
  });
});

describe("recordItems and groupItems", () => {
  it("turn records into navigation items with the model as hint", () => {
    expect(
      recordItems([
        {
          subject: "core.user",
          id: "u1",
          title: "Ana",
          model: "Usuario",
          href: "/settings/users/u1",
        },
      ]),
    ).toEqual([
      {
        id: "record:core.user:u1",
        group: "records",
        label: "Ana",
        hint: "Usuario",
        run: { kind: "navigate", href: "/settings/users/u1" },
      },
    ]);
  });

  it("group in palette order and leave out empty groups", () => {
    const records = recordItems([
      { subject: "core.user", id: "u1", title: "Ana", model: "Usuario", href: "/x/u1" },
    ]);
    const groups = groupItems([...records, ...items]);
    expect(groups.map((group) => [group.value, group.items.map((i) => i.id)])).toEqual([
      ["navigation", ["c", "d"]],
      ["settings", ["a"]],
      ["actions", ["b"]],
      ["records", ["record:core.user:u1"]],
    ]);
    expect(groupItems([])).toEqual([]);
  });
});
