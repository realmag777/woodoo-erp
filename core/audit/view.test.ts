import { describe, expect, it } from "vitest";

import type { Actor } from "../db";

import {
  actorText,
  auditHref,
  kindLabel,
  statusLabel,
  summaryFieldLabels,
  summaryText,
  undoAvailable,
} from "./view";

const catalog: Record<string, string> = {
  "operations.summary.updated": "Registro actualizado",
  "operations.summary.created": "Registro creado",
  "operations.summary.deleted": "Registro eliminado",
  "operations.summary.moduleEnabled": "Módulo {module} activado",
  "audit.actorTypes.system": "Sistema",
  "audit.unknownPerson": "Persona desconocida",
  "audit.keyOf": "{key} (de {person})",
  "audit.kinds.save": "Guardado",
  "audit.statuses.undone": "deshecha",
  "views.bulk.summary": "Cambio masivo: {fields}",
  "operations.summary.hiddenFields": "campos que no puedes ver",
};

const context = {
  t: (key: string, params?: Record<string, string | number>) =>
    (catalog[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name])),
};

describe("audit rows in words", () => {
  it("says the operation's stored summary, with its parameters", () => {
    expect(
      summaryText(
        {
          action: "update",
          summary: { key: "operations.summary.moduleEnabled", params: { module: "crm", x: {} } },
        },
        context,
      ),
    ).toBe("Módulo crm activado");
  });

  it("names the summary's fields in the viewer's language, only those the viewer sees", () => {
    const schema = {
      field: (key: string) =>
        ({ price: { label: "inv.price" }, stock: { label: "inv.stock" } })[key] as never,
    };
    const labels = { en: { "inv.price": "Sale price", "inv.stock": "Minimum stock" } };
    const viewer = {
      label: (key: unknown) =>
        typeof key === "string" ? (labels.en[key as keyof typeof labels.en] ?? key) : "",
    };
    const row = (fields: unknown) => ({
      action: "update" as const,
      summary: { key: "views.bulk.summary", fields },
    });
    const label = summaryFieldLabels(schema, viewer);
    expect(summaryText(row(["price", "stock"]), context, label)).toBe(
      "Cambio masivo: Sale price, Minimum stock",
    );
    // `cost` is not in the viewer's schema (visibleTo): never named.
    expect(summaryText(row(["price", "cost"]), context, label)).toBe("Cambio masivo: Sale price");
    expect(summaryText(row(["cost", 7]), context, label)).toBe(
      "Cambio masivo: campos que no puedes ver",
    );
    // No model to read labels from (a disabled module): nothing is named.
    expect(summaryText(row(["price"]), context, summaryFieldLabels(null, viewer))).toBe(
      "Cambio masivo: campos que no puedes ver",
    );
    expect(summaryText(row(["price"]), context)).toBe("Cambio masivo: campos que no puedes ver");
    // An older row with the labels as text keeps them.
    expect(
      summaryText(
        { action: "update", summary: { key: "views.bulk.summary", params: { fields: "Coste" } } },
        context,
        label,
      ),
    ).toBe("Cambio masivo: Coste");
  });

  it("falls back to what happened when the summary is missing, unknown or malformed", () => {
    expect(summaryText({ action: "insert", summary: null }, context)).toBe("Registro creado");
    expect(summaryText({ action: "delete", summary: { key: "nope.missing" } }, context)).toBe(
      "Registro eliminado",
    );
    expect(summaryText({ action: "update", summary: { key: "Not a key!" } }, context)).toBe(
      "Registro actualizado",
    );
    const throwing = {
      t: (key: string) => {
        if (key.startsWith("broken")) throw new Error("bad message");
        return context.t(key);
      },
    };
    expect(summaryText({ action: "update", summary: { key: "broken.key" } }, throwing)).toBe(
      "Registro actualizado",
    );
  });

  it("names the actor: a person, a key and its owner, the system", () => {
    const people = new Map([["u1", "Ana"]]);
    expect(actorText({ actorType: "human", userId: "u1", keyName: null }, people, context)).toBe(
      "Ana",
    );
    expect(actorText({ actorType: "human", userId: "u2", keyName: null }, people, context)).toBe(
      "Persona desconocida",
    );
    expect(
      actorText({ actorType: "agent", userId: "u1", keyName: "claude" }, people, context),
    ).toBe("claude (de Ana)");
    expect(
      actorText({ actorType: "integration", userId: null, keyName: null }, people, context),
    ).toBe("— (de Persona desconocida)");
    expect(actorText({ actorType: "system", userId: null, keyName: null }, people, context)).toBe(
      "Sistema",
    );
  });

  it("labels known kinds and statuses, and shows unknown ones as they are", () => {
    expect(kindLabel("save", context)).toBe("Guardado");
    expect(kindLabel("crm_merge", context)).toBe("crm_merge");
    // A module's kind from the module's catalog.
    const withModule = {
      t: (key: string) => (key === "inventory.kinds.inventory_adjust" ? "Ajuste" : key),
    };
    expect(kindLabel("inventory_adjust", withModule)).toBe("Ajuste");
    expect(statusLabel("undone", context)).toBe("deshecha");
    expect(statusLabel("weird", context)).toBeNull();
    expect(statusLabel(null, context)).toBeNull();
  });
});

describe("undo from the audit page", () => {
  const person: Actor = { kind: "human", userId: "u1" };
  const agent: Actor = { kind: "agent", userId: "u1", keyId: "k1", keyName: "k" };
  const base = {
    operationId: "op",
    kind: "save",
    status: "applied",
    undone: false,
    operationUserId: "u2",
    operationKeyId: null,
  };

  it("is offered for a finished operation to whoever holds `undo`", () => {
    expect(undoAvailable(base, person, true)).toBe(true);
    expect(undoAvailable({ ...base, status: "partial" }, person, true)).toBe(true);
    expect(undoAvailable(base, person, false)).toBe(false);
  });

  it("is never offered for an undo, an undone, unfinished or unknown operation", () => {
    expect(undoAvailable({ ...base, kind: "undo" }, person, true)).toBe(false);
    expect(undoAvailable({ ...base, undone: true }, person, true)).toBe(false);
    expect(undoAvailable({ ...base, status: "failed" }, person, true)).toBe(false);
    expect(undoAvailable({ ...base, status: "applying" }, person, true)).toBe(false);
    expect(undoAvailable({ ...base, operationId: null }, person, true)).toBe(false);
    expect(undoAvailable({ ...base, kind: null }, person, true)).toBe(false);
  });

  it("lets a person undo their own profile change without `undo`, nobody else", () => {
    const own = { ...base, kind: "profile_self", operationUserId: "u1" };
    expect(undoAvailable(own, person, false)).toBe(true);
    expect(undoAvailable({ ...own, operationUserId: "u2" }, person, false)).toBe(false);
    expect(undoAvailable({ ...own, operationKeyId: "k1" }, person, false)).toBe(false);
    expect(undoAvailable(own, agent, false)).toBe(false);
  });
});

describe("audit page links", () => {
  it("keeps the query and adds the entry", () => {
    const query = {
      q: "Ana",
      filters: [{ field: "actor" as const, operator: "in", raw: ["human"] }],
      direction: "asc" as const,
      page: 2,
      pageSize: 50,
    };
    const href = auditHref("/settings/audit", query, "42");
    const params = new URL(href, "http://x").searchParams;
    expect(params.get("q")).toBe("Ana");
    expect(params.get("f[actor][in]")).toBe("human");
    expect(params.get("sort")).toBe("time");
    expect(params.get("dir")).toBe("asc");
    expect(params.get("page")).toBe("2");
    expect(params.get("size")).toBe("50");
    expect(params.get("entry")).toBe("42");
    expect(
      auditHref("/settings/audit", { q: "", filters: [], direction: "desc", page: 1, pageSize: 0 }),
    ).toBe("/settings/audit");
  });
});
