import { describe, expect, it } from "vitest";

import type { ResolvedField } from "../fields/types";
import { createFormatters } from "../i18n/format";
import { resolveBuiltinField } from "../models/registry";
import { resolveCustomField } from "../models/resolver";

import {
  changedFieldLabels,
  describeEntry,
  historyValue,
  isHiddenColumn,
  isSecretColumn,
  rawText,
  visibleChangedFields,
  type DescribeContext,
  type DescribeModel,
} from "./describe";

const context: DescribeContext = {
  formatters: createFormatters("es"),
  label: (label) => (typeof label === "string" ? `«${label}»` : (label.es ?? "")),
  yes: "Sí",
  no: "No",
  deletedLabel: "Eliminado el",
};

const builtin: ResolvedField[] = [
  resolveBuiltinField("name", { type: "text", label: "f.name" }),
  resolveBuiltinField("price", { type: "money", label: "f.price" }),
  resolveBuiltinField("cost", {
    type: "money",
    label: "f.cost",
    visibleTo: { subject: "costs", level: "read" },
  }),
  resolveBuiltinField("status", {
    type: "choice",
    label: "f.status",
    options: [
      { value: "draft", label: "s.draft" },
      { value: "sent", label: "s.sent" },
    ],
  }),
  resolveBuiltinField("due", { type: "date", label: "f.due", column: "due_on" }),
  resolveBuiltinField("owner", { type: "relation", label: "f.owner", target: "core.user" }),
];

const color = resolveCustomField({
  key: "color",
  type: "choice",
  label: { es: "Color", en: "Colour" },
  options: [{ value: "red", label: { es: "Rojo" } }],
});

const model: DescribeModel = {
  builtin,
  // `cost` is hidden from this actor.
  visible: new Set(["name", "price", "status", "due", "owner", "color"]),
  custom: [color],
  dataColumns: {
    tax_rates: {
      label: "d.taxes",
      json: true,
      parse: (value) => ({ ok: true, value }),
      describe: (value) => (Array.isArray(value) ? `${value.length} tipos` : ""),
    },
  },
  idColumn: "id",
};

describe("audit before → after", () => {
  it("labels fields, formats values in the locale and keeps the model's order", () => {
    const rows = describeEntry(
      {
        action: "update",
        before: {
          status: "draft",
          name: "Camiseta",
          price: 1250,
          due_on: "2026-11-05",
          tax_rates: [1],
          custom: { color: "red" },
        },
        after: {
          status: "sent",
          name: "Camiseta azul",
          price: 1599,
          due_on: "2026-11-30",
          tax_rates: [1, 2],
          custom: {},
        },
        changedFields: ["status", "price", "name", "due_on", "tax_rates", "custom"],
      },
      model,
      context,
    );
    expect(rows).toEqual([
      expect.objectContaining({ label: "«f.name»", before: "Camiseta", after: "Camiseta azul" }),
      expect.objectContaining({ name: "price", before: "12,50\u00a0€", after: "15,99\u00a0€" }),
      expect.objectContaining({ label: "«f.status»", before: "«s.draft»", after: "«s.sent»" }),
      expect.objectContaining({ name: "due_on", label: "«f.due»", before: "5 nov 2026" }),
      expect.objectContaining({ label: "«d.taxes»", before: "1 tipos", after: "2 tipos" }),
      expect.objectContaining({
        name: "custom.color",
        label: "Color",
        before: "Rojo",
        after: "",
        unknown: false,
      }),
    ]);
  });

  it("never shows bookkeeping, the id, excluded or secret columns, nor fields hidden from the actor", () => {
    const rows = describeEntry(
      {
        action: "update",
        before: { cost: 100, secret_hash: "abc", last_used_at: "x", updated_by: "u", note: "a" },
        after: { cost: 200, secret_hash: "def", last_used_at: "y", updated_by: "v", note: "b" },
        changedFields: ["cost", "secret_hash", "last_used_at", "updated_by", "id", "note"],
      },
      model,
      context,
      ["last_used_at"],
    );
    expect(rows.map((row) => row.name)).toEqual(["note"]);
    expect(JSON.stringify(rows)).not.toContain("200");
  });

  it("shows removed fields and custom keys by key, marked, with raw values", () => {
    const rows = describeEntry(
      {
        action: "update",
        before: { legacy_code: "A-1", custom: { size: "M" } },
        after: { legacy_code: { nested: true }, custom: { size: "L" } },
        changedFields: ["legacy_code", "custom"],
      },
      model,
      context,
    );
    expect(rows).toEqual([
      { name: "custom.size", label: "custom.size", before: "M", after: "L", unknown: true },
      {
        name: "legacy_code",
        label: "legacy_code",
        before: "A-1",
        after: '{"nested":true}',
        unknown: true,
      },
    ]);
  });

  it("lists what a created record held, and what a deleted one had", () => {
    const created = describeEntry(
      {
        action: "insert",
        before: null,
        after: { id: "x", name: "Nuevo", price: null, custom: {}, created_at: "now" },
        changedFields: [],
      },
      model,
      context,
    );
    expect(created).toEqual([
      expect.objectContaining({ name: "name", before: "", after: "Nuevo" }),
    ]);
    const deleted = describeEntry(
      {
        action: "delete",
        before: { name: "Viejo", custom: { color: "red" } },
        after: null,
        changedFields: [],
      },
      model,
      context,
    );
    expect(deleted.map((row) => [row.name, row.before, row.after])).toEqual([
      ["name", "Viejo", ""],
      ["custom.color", "Rojo", ""],
    ]);
  });

  it("names a soft delete, and shows a relation without a readable title by its id", () => {
    const owner = "44444444-4444-4444-8444-444444444444";
    const rows = describeEntry(
      {
        action: "update",
        before: { deleted_at: null, owner: null },
        after: { deleted_at: "2026-11-25T10:00:00+00:00", owner },
        changedFields: ["deleted_at", "owner"],
      },
      model,
      context,
    );
    expect(rows).toEqual([
      expect.objectContaining({ name: "owner", before: "", after: owner }),
      expect.objectContaining({ label: "Eliminado el", before: "", after: "25 nov 2026, 11:00" }),
    ]);
  });

  it("shows every column of a subject that is not a model by key, secrets still hidden", () => {
    const rows = describeEntry(
      {
        action: "update",
        before: { enabled: true, token: "t1", id: "x" },
        after: { enabled: false, token: "t2", id: "x" },
        changedFields: ["enabled", "token", "id"],
      },
      null,
      context,
    );
    expect(rows).toEqual([
      { name: "enabled", label: "enabled", before: "true", after: "false", unknown: true },
    ]);
  });

  it("names in the CSV only the changed columns the drawer would show", () => {
    expect(
      visibleChangedFields(
        ["name", "cost", "updated_at", "id", "secret_hash", "last_used_at", "custom", "legacy"],
        model,
        ["last_used_at"],
      ),
    ).toEqual(["name", "custom", "legacy"]);
    // Not a model: bookkeeping and secrets still left out.
    expect(visibleChangedFields(["enabled", "token", "created_by"], null)).toEqual(["enabled"]);
  });

  it("knows secret and bookkeeping names, and cuts long raw values", () => {
    for (const name of ["secret", "secret_hash", "password", "api_key", "refresh_token", "salt"]) {
      expect(isSecretColumn(name)).toBe(true);
    }
    for (const name of ["name", "key_name", "tokenizer_mode", "hashtag"]) {
      expect(isSecretColumn(name)).toBe(false);
    }
    expect(isHiddenColumn("updated_at")).toBe(true);
    expect(isHiddenColumn("name")).toBe(false);
    expect(rawText(null)).toBe("");
    expect(rawText(5)).toBe("5");
    expect(rawText("x".repeat(300))).toHaveLength(200);
  });
});

describe("history columns and names (user testing round 1, C03/J08/J11)", () => {
  const withHistory: DescribeModel = {
    ...model,
    historyColumns: {
      number_seq: "hidden",
      issued_at: { label: "h.issuedAt", format: "datetime" },
    },
  };

  it("hides bookkeeping columns, labels and formats the others, names related records", () => {
    const rows = describeEntry(
      {
        action: "update",
        before: { number_seq: null, issued_at: null, owner: "u-1" },
        after: { number_seq: 7, issued_at: "2026-11-30T18:39:41.40483+00:00", owner: "u-2" },
        changedFields: ["number_seq", "issued_at", "owner"],
      },
      withHistory,
      {
        ...context,
        relationTitles: new Map([
          ["u-1", "Ana"],
          ["u-2", "Bruno"],
        ]),
      },
    );
    expect(rows.map((row) => row.name)).not.toContain("number_seq");
    expect(rows.find((row) => row.name === "issued_at")).toMatchObject({
      label: "«h.issuedAt»",
      before: "",
      after: "30 nov 2026, 19:39",
      unknown: false,
    });
    expect(rows.find((row) => row.name === "owner")).toMatchObject({
      before: "Ana",
      after: "Bruno",
    });
  });

  it("names changed columns by their labels in the CSV, leaving hidden ones out", () => {
    expect(
      changedFieldLabels(
        ["name", "number_seq", "issued_at", "custom", "deleted_at", "mystery"],
        withHistory,
        { ...context, customLabel: "Campos personalizados" },
      ),
    ).toEqual(["«f.name»", "«h.issuedAt»", "Campos personalizados", "Eliminado el", "mystery"]);
    expect(historyValue({ label: "x", format: "text" }, 5, context)).toBe("5");
    expect(historyValue({ label: "x", format: "datetime" }, null, context)).toBe("");
  });
});
