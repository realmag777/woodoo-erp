// The undo dialog's overwrite warning (DIRECTRICES 3.6): shown unless the undo only deletes what
// the operation created or only adds opposite records, with nothing changed since (round 2).
import { describe, expect, it } from "vitest";

import { overwritesNothing } from "./save-state";

const removed = { title: "Factura #5C71E310", removed: true, changes: [] };
const added = { title: "Movimiento", added: true, changes: [] };
const restored = { title: "Ana", changes: [{ field: "Ciudad", current: "A", restored: "B" }] };

describe("undo overwrite warning", () => {
  it("is left out when the undo only removes created records or only adds opposite ones", () => {
    expect(overwritesNothing({ status: "ready", items: [removed, removed] })).toBe(true);
    expect(overwritesNothing({ status: "ready", items: [added] })).toBe(true);
  });

  it("stays for restored values, mixed undos, later changes and empty previews", () => {
    expect(overwritesNothing({ status: "ready", items: [restored] })).toBe(false);
    expect(overwritesNothing({ status: "ready", items: [removed, restored] })).toBe(false);
    expect(
      overwritesNothing({
        status: "ready",
        items: [removed],
        overwrites: [{ title: "Línea", fields: ["Cantidad"] }],
      }),
    ).toBe(false);
    expect(overwritesNothing({ status: "ready", items: [] })).toBe(false);
  });
});
