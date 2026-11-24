// Unit tests of custom fields without a database (DIRECTRICES 11): definition validation and
// normalisation, the field definition the resolver merges, the per-key `custom` patches of the
// generated adapter, the resolver flags (list, filters, search), the JSON Schema, the GIN
// filters of custom values, and the people-facing description of definition changes.
import { describe, expect, it } from "vitest";

import { filterCondition, fromDb, jsonSchema } from "../fields/registry";
import { compile } from "../fields/sql";
import type { ResolvedField } from "../fields/types";
import { createModelAdapter } from "../models/adapter";
import { coreModels } from "../models/core";
import { modelJsonSchema } from "../models/json-schema";
import { createModelRegistry } from "../models/registry";
import { createSchemaResolver, resolveCustomField } from "../models/resolver";
import { validateRelationTargets } from "../models/validate";
import { userModel } from "../models/user";
import type { AdapterRecord } from "../records/adapter";
import { changedEntries, customChanges, customDiff, mergeCustom } from "../records/values";
import { createViewContext } from "../views/format";

import { describeColumn, describeDefinitionChanges } from "./describe";
import { toFieldDef, validateDefinition, type DefinitionColumns } from "./definition";
import { CustomFieldError } from "./errors";
import { missingLabelLanguages, suggestKey } from "./types";

const rules = {
  builtinKeys: (subject: string) => (subject === "core.user" ? new Set(["role"]) : undefined),
};

const create = (extra: Record<string, unknown> = {}) =>
  validateDefinition(
    { subject: "core.user", key: "talla", type: "text", labels: { es: "Talla" }, ...extra },
    "create",
    undefined,
    rules,
  );

const stored: DefinitionColumns = {
  subject: "core.user",
  key: "talla",
  type: "choice",
  labels: { es: "Talla", en: "Size" },
  help: {},
  required: false,
  default_value: "m",
  options: [
    { value: "s", labels: { es: "S" } },
    { value: "m", labels: { es: "M" } },
  ],
  show_in_list: true,
  searchable: true,
  position: 0,
  archived_at: null,
  deleted_at: null,
};

describe("definition validation", () => {
  it("normalises a new definition into its stored columns", () => {
    const result = create({
      labels: { es: "  Talla ", en: "" },
      help: { en: "Size of the shirt" },
      type: "choice",
      options: [{ value: " m ", labels: { es: "M", en: " " } }],
      defaultValue: undefined,
    });
    // defaultValue is not a stored column: refused as an unknown key.
    expect(result.ok).toBe(false);
    const ok = create({
      labels: { es: "  Talla ", en: "" },
      help: { en: "Size of the shirt" },
      type: "choice",
      options: [{ value: " m ", labels: { es: "M", en: " " } }],
      default_value: "m",
    });
    expect(ok).toEqual({
      ok: true,
      values: {
        subject: "core.user",
        key: "talla",
        type: "choice",
        labels: { es: "Talla" },
        help: { en: "Size of the shirt" },
        required: false,
        default_value: "m",
        options: [{ value: "m", labels: { es: "M" } }],
        show_in_list: false,
        searchable: false,
        position: 0,
      },
    });
  });

  it.each([
    [{ key: "X" }, "key", "keyFormat"],
    [{ key: "a" }, "key", "keyFormat"],
    [{ key: "a".repeat(41) }, "key", "keyFormat"],
    [{ key: "created_at" }, "key", "keyReserved"],
    [{ key: "role" }, "key", "keyBuiltin"],
    [{ labels: { en: "Size" } }, "labels.es", "labelRequired"],
    [{ labels: { es: "x".repeat(121) } }, "labels.es", "labelTooLong"],
    [{ help: { es: "x".repeat(501) } }, "help.es", "helpTooLong"],
    [{ type: "choice" }, "options", "optionsRequired"],
    [
      { type: "choice", options: [{ value: "Bad Value", labels: { es: "B" } }] },
      "options.0.value",
      "optionValue",
    ],
    [
      {
        type: "choice",
        options: [
          { value: "a", labels: { es: "A" } },
          { value: "a", labels: { es: "B" } },
        ],
      },
      "options.1.value",
      "optionDuplicate",
    ],
    [
      { type: "choice", options: [{ value: "a", labels: { en: "A" } }] },
      "options.0.labels.es",
      "optionLabelRequired",
    ],
    [{ type: "number", default_value: "abc" }, "default_value", "defaultInvalid"],
    [
      { type: "choice", options: [{ value: "a", labels: { es: "A" } }], default_value: "b" },
      "default_value",
      "defaultInvalid",
    ],
  ])("refuses %j on %s (%s)", (extra, field, key) => {
    const result = create(extra);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContainEqual({ field, messageKey: `customFields.errors.${key}` });
    }
  });

  it("refuses a wrong shape, an unknown type or language, and extra keys", () => {
    for (const extra of [
      { type: "relation" },
      { labels: { fr: "Taille" } },
      { position: -1 },
      { other: 1 },
    ]) {
      expect(create(extra).ok).toBe(false);
    }
  });

  it("drops the options of a type without choices, and turns a 'no' default into none", () => {
    expect(create({ options: [{ value: "a", labels: { es: "A" } }] })).toMatchObject({
      ok: true,
      values: { options: [] },
    });
    expect(create({ type: "boolean", default_value: false })).toMatchObject({
      ok: true,
      values: { default_value: null },
    });
    expect(create({ type: "money", default_value: 1250 })).toMatchObject({
      ok: true,
      values: { default_value: 1250 },
    });
    expect(create({ type: "money", default_value: 12.5 }).ok).toBe(false);
  });

  it("checks an update against the whole definition and clears what a new type leaves behind", () => {
    expect(validateDefinition({ required: true }, "update", stored, rules)).toEqual({
      ok: true,
      values: { required: true },
    });
    // From choice to text: options and the default no longer apply.
    expect(validateDefinition({ type: "text" }, "update", stored, rules)).toEqual({
      ok: true,
      values: { type: "text", default_value: null, options: [] },
    });
    // From choice to multiple choice: the options stay, the single default goes.
    expect(validateDefinition({ type: "multichoice" }, "update", stored, rules)).toMatchObject({
      ok: true,
      values: { type: "multichoice", default_value: null },
    });
    // Subject and key never change; a default outside the options is refused.
    expect(validateDefinition({ key: "otra" }, "update", stored, rules).ok).toBe(false);
    expect(validateDefinition({ default_value: "xl" }, "update", stored, rules).ok).toBe(false);
    // Archive and delete stamps are instants or null.
    expect(
      validateDefinition({ archived_at: "2026-11-24T10:00:00Z" }, "update", stored, rules),
    ).toMatchObject({ ok: true });
    expect(validateDefinition({ archived_at: "ayer" }, "update", stored, rules).ok).toBe(false);
  });

  it("builds the resolver's field definition, per type", () => {
    expect(
      toFieldDef({
        key: "talla",
        type: "choice",
        labels: { es: "Talla" },
        help: { es: "Ayuda" },
        required: true,
        defaultValue: "m",
        options: [{ value: "m", labels: { es: "M" } }],
        showInList: true,
        searchable: false,
      }),
    ).toEqual({
      key: "talla",
      type: "choice",
      label: { es: "Talla" },
      help: { es: "Ayuda" },
      required: true,
      showInList: true,
      searchable: false,
      defaultValue: "m",
      options: [{ value: "m", label: { es: "M" } }],
    });
    expect(
      toFieldDef({
        key: "precio",
        type: "money",
        labels: { es: "P" },
        help: {},
        required: false,
        options: [],
      }),
    ).toMatchObject({ type: "money", currency: "EUR" });
    expect(
      toFieldDef({
        key: "nota",
        type: "longtext",
        labels: { es: "N" },
        help: {},
        required: false,
        options: [],
      }),
    ).not.toHaveProperty("help");
  });

  it("proposes keys from labels and lists languages without a label", () => {
    expect(suggestKey("Talla de camiseta")).toBe("talla_de_camiseta");
    expect(suggestKey("Año fiscal (€)")).toBe("ano_fiscal");
    expect(suggestKey("2 cosas")).toBe("cosas");
    expect(suggestKey("x".repeat(60))).toHaveLength(40);
    expect(
      missingLabelLanguages(
        { labels: { es: "Talla", en: "Size" }, options: [{ value: "m", labels: { es: "M" } }] },
        ["es", "en"],
      ),
    ).toEqual(["en"]);
    expect(
      missingLabelLanguages({ labels: { es: "Talla", en: "Size" }, options: [] }, ["es", "en"]),
    ).toEqual([]);
  });

  it("carries field issues on its typed error", () => {
    const error = new CustomFieldError(
      "key_taken",
      { key: "talla" },
      { issues: [{ field: "key", messageKey: "x.y" }] },
    );
    expect(error).toMatchObject({ code: "key_taken", messageKey: "errors.customFields.keyTaken" });
    expect(error.issues).toHaveLength(1);
    expect(new CustomFieldError("not_found").issues).toEqual([]);
  });
});

describe("custom values are patched per key", () => {
  it("merges, diffs and compares custom objects", () => {
    expect(mergeCustom({ a: 1, b: 2 }, { b: null, c: 3 })).toEqual({ a: 1, c: 3 });
    expect(mergeCustom(null, { a: undefined })).toEqual({});
    expect(customChanges({ a: 1, b: 2 }, { a: 1, b: 3, c: null })).toEqual({ b: 3 });
    expect(customDiff({ a: 1, b: 2 }, { a: 1, c: 3 })).toEqual({ b: null, c: 3 });
    expect(
      changedEntries({ custom: { a: 1 }, name: "x" }, { custom: { a: 1 }, name: "x" }),
    ).toEqual({});
    expect(changedEntries({ custom: { a: 1 } }, { custom: { a: 2, b: null } })).toEqual({
      custom: { a: 2 },
    });
    // A whole object that is not a patch (not an object) compares as a value.
    expect(changedEntries({ custom: { a: 1 } }, { custom: null })).toEqual({ custom: null });
  });

  const fields = createModelRegistry([...coreModels]).builtinFields("core.user");
  const adapter = createModelAdapter(userModel, { fields });
  const custom = (definition: Parameters<typeof toFieldDef>[0]) =>
    resolveCustomField(toFieldDef(definition));
  const context = {
    customFields: [
      custom({
        key: "talla",
        type: "choice",
        labels: { es: "T" },
        help: {},
        required: false,
        options: [{ value: "m", labels: { es: "M" } }],
      }),
      custom({
        key: "vip",
        type: "boolean",
        labels: { es: "V" },
        help: {},
        required: false,
        options: [],
      }),
      custom({
        key: "codigo",
        type: "text",
        labels: { es: "C" },
        help: {},
        required: true,
        defaultValue: "X",
        options: [],
      }),
      custom({
        key: "obligatorio",
        type: "number",
        labels: { es: "O" },
        help: {},
        required: true,
        options: [],
      }),
      // A custom key equal to a built-in one is never used.
      custom({
        key: "role",
        type: "text",
        labels: { es: "R" },
        help: {},
        required: false,
        options: [],
      }),
    ],
  };
  const current: AdapterRecord = {
    id: "00000000-0000-4000-8000-000000000001",
    values: { display_name: "Ana", custom: { talla: "m", vip: true } },
    deleted: false,
  };

  it("validates custom values with the field type rules and writes a per-key patch", () => {
    expect(
      adapter.validate({ talla: "", vip: false, obligatorio: 3 }, "update", current, context),
    ).toEqual({ ok: true, values: { custom: { talla: null, vip: null, obligatorio: 3 } } });
    expect(adapter.validate({ talla: "xl" }, "update", current, context)).toMatchObject({
      ok: false,
      issues: [{ field: "talla", messageKey: "validation.invalidChoice" }],
    });
    expect(adapter.validate({ obligatorio: null }, "update", current, context)).toMatchObject({
      ok: false,
      issues: [{ field: "obligatorio", messageKey: "validation.required" }],
    });
    // Without the context (no custom fields loaded) a custom key is not writable.
    expect(adapter.validate({ talla: "m" }, "update", current)).toMatchObject({
      ok: false,
      issues: [{ field: "talla", messageKey: "validation.notWritable" }],
    });
    // The stored form (a planned write checked again at apply) passes the same way.
    expect(
      adapter.validate({ custom: { talla: "m", vip: null } }, "update", current, context),
    ).toEqual({
      ok: true,
      values: { custom: { talla: "m", vip: null } },
    });
    expect(
      adapter.validate({ custom: { archivado: 1 } }, "update", current, context),
    ).toMatchObject({
      ok: false,
      issues: [{ field: "archivado", messageKey: "validation.notWritable" }],
    });
    // A built-in key wins over a custom field with the same key.
    expect(adapter.validate({ role: "nope" }, "update", current, context)).toMatchObject({
      ok: false,
      issues: [{ field: "role", messageKey: "validation.invalidChoice" }],
    });
  });

  it("gives new records the defaults and asks for required fields without one", () => {
    expect(
      adapter.validate(
        { display_name: "Bea", role: "sales", locale: "es" },
        "create",
        undefined,
        context,
      ),
    ).toMatchObject({
      ok: false,
      issues: [{ field: "obligatorio", messageKey: "validation.required" }],
    });
    expect(
      adapter.validate(
        { display_name: "Bea", role: "sales", locale: "es", obligatorio: 2, talla: "" },
        "create",
        undefined,
        context,
      ),
    ).toEqual({
      ok: true,
      values: {
        display_name: "Bea",
        role: "sales",
        locale: "es",
        custom: { obligatorio: 2, codigo: "X" },
      },
    });
  });

  it("reads a custom yes/no without a value as no", () => {
    const vip = context.customFields[1] as ResolvedField;
    expect(fromDb(vip, undefined)).toBe(false);
    expect(fromDb(fields.find((f) => f.key === "is_active") as ResolvedField, null)).toBeNull();
  });
});

describe("custom fields on the surfaces", () => {
  const talla = resolveCustomField({
    ...toFieldDef({
      key: "talla",
      type: "choice",
      labels: { es: "Talla", en: "Size" },
      help: {},
      required: false,
      defaultValue: "m",
      options: [
        { value: "s", labels: { es: "S" } },
        { value: "m", labels: { es: "M" } },
      ],
    }),
  });

  it("adds list columns, filters and search fields from the flags, in configured order", async () => {
    const registry = createModelRegistry([...coreModels]);
    const resolver = createSchemaResolver({
      models: registry,
      can: async () => true,
      customFields: {
        fieldsOf: async () => [
          {
            ...toFieldDef({
              key: "nota",
              type: "longtext",
              labels: { es: "Nota" },
              help: {},
              required: false,
              options: [],
            }),
            searchable: true,
          },
          {
            ...toFieldDef({
              key: "talla",
              type: "choice",
              labels: { es: "Talla" },
              help: {},
              required: false,
              options: [{ value: "m", labels: { es: "M" } }],
            }),
            showInList: true,
            searchable: true,
          },
          {
            ...toFieldDef({
              key: "oculto",
              type: "number",
              labels: { es: "Oculto" },
              help: {},
              required: false,
              options: [],
            }),
          },
        ],
      },
    });
    const schema = await resolver.getModelSchema("core.user", {
      kind: "human",
      userId: "00000000-0000-4000-8000-000000000001",
    });
    expect(schema.custom.map((f) => f.key)).toEqual(["nota", "talla", "oculto"]);
    expect(schema.list.columns.map((f) => f.key).slice(-1)).toEqual(["talla"]);
    expect(schema.filters.map((f) => f.key).slice(-2)).toEqual(["nota", "talla"]);
    expect(schema.search.map((f) => f.key).slice(-1)).toEqual(["nota"]);
    expect(schema.field("talla")).not.toHaveProperty("showInList");
  });

  it("describes the model as JSON Schema, with the custom field and its default", () => {
    const schema = {
      subject: "core.user",
      fields: [talla],
    } as unknown as Parameters<typeof modelJsonSchema>[0];
    expect(jsonSchema(talla)).toMatchObject({ enum: ["s", "m"], default: "m" });
    expect(
      modelJsonSchema(schema, "create", (label) =>
        typeof label === "string" ? label : (label.es ?? ""),
      ),
    ).toEqual({
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "core.user",
      type: "object",
      properties: {
        talla: {
          type: ["string", "null"],
          enum: ["s", "m"],
          default: "m",
          title: "Talla",
          "x-custom-field": true,
        },
      },
      additionalProperties: false,
    });
    expect(modelJsonSchema(schema)).toMatchObject({
      required: ["id"],
      properties: { id: { format: "uuid" } },
    });
  });

  it("filters custom numbers, amounts and days by containment (GIN), text case-insensitively", () => {
    const of = (definition: Parameters<typeof toFieldDef>[0]) =>
      resolveCustomField(toFieldDef(definition));
    const base = { labels: { es: "x" }, help: {}, required: false, options: [] };
    const number = of({ key: "peso", type: "number", ...base });
    const money = of({ key: "precio", type: "money", ...base });
    const day = of({ key: "dia", type: "date", ...base });
    const text = of({ key: "nota", type: "text", ...base });
    expect(compile(filterCondition(number, "eq", 5)).text).toContain("@>");
    expect(compile(filterCondition(money, "eq", 1250)).values).toContain("1250");
    expect(compile(filterCondition(day, "eq", "2026-11-24")).values).toContain('"2026-11-24"');
    expect(compile(filterCondition(text, "eq", "Hola")).text).toContain("lower(");
    expect(compile(filterCondition(number, "gt", 5)).text).not.toContain("@>");
  });

  it("checks relation targets against the registered models", () => {
    expect(() => validateRelationTargets(coreModels)).not.toThrow();
    const broken = {
      ...userModel,
      fields: {
        ...userModel.fields,
        jefe: { type: "relation", label: "a.b", target: "crm.contact" },
      },
    };
    expect(() => validateRelationTargets([broken as never])).toThrow(/definitionInvalid/);
  });
});

describe("definition changes for people", () => {
  const context = createViewContext("es", (key, params) =>
    params ? `${key} ${JSON.stringify(params)}` : key,
  );

  it("labels and formats each column in the active language", () => {
    expect(describeColumn("labels", { es: "Talla", en: "Size" }, context)).toBe("Talla");
    expect(describeColumn("labels", {}, context)).toBe("—");
    expect(describeColumn("options", [{ value: "m", labels: { es: "M" } }], context)).toBe("M");
    expect(describeColumn("options", [], context)).toBe("—");
    expect(describeColumn("type", "choice", context)).toBe("customFields.types.choice");
    expect(describeColumn("type", null, context)).toBe("—");
    expect(describeColumn("position", 0, context)).toBe("1");
    expect(describeColumn("required", true, context)).toBe("views.yes");
    expect(describeColumn("default_value", ["a", "b"], context)).toBe("a, b");
    expect(describeColumn("default_value", [], context)).toBe("—");
    expect(describeColumn("archived_at", null, context)).toBe("—");
    expect(describeColumn("archived_at", "2026-11-24T10:00:00Z", context)).toMatch(/2026/);
  });

  it("lists the changes of a definition, leaving out the model and empty parts of a new field", () => {
    expect(
      describeDefinitionChanges(
        [
          { field: "subject", before: null, after: "core.user" },
          { field: "labels", before: null, after: { es: "Talla" } },
          { field: "required", before: null, after: false },
          { field: "default_value", before: null, after: null },
          { field: "position", before: 0, after: 1 },
        ],
        context,
      ),
    ).toEqual([
      { field: "customFields.columns.labels", before: "—", after: "Talla" },
      { field: "customFields.columns.position", before: "1", after: "2" },
    ]);
  });
});

describe("translations", () => {
  const lookup = (messages: unknown, key: string) =>
    key
      .split(".")
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages);

  it("has every key the custom fields code uses, in every language", async () => {
    const { customFieldErrorMessageKeys } = await import("./errors");
    const { customFieldTypes } = await import("./types");
    const { definitionColumns } = await import("./definition");
    const keys = [
      ...Object.values(customFieldErrorMessageKeys),
      ...customFieldTypes.map((type) => `customFields.types.${type}`),
      ...definitionColumns.map((column) => `customFields.columns.${column}`),
      ...["create", "update", "archive", "restore", "delete", "move"].map(
        (a) => `customFields.done.${a}`,
      ),
      ...["created", "updated", "archived", "restored", "moved", "deleted"].map(
        (a) => `operations.summary.customField.${a}`,
      ),
      ...[
        "keyFormat",
        "keyReserved",
        "keyBuiltin",
        "keyTaken",
        "labelRequired",
        "labelTooLong",
        "helpTooLong",
        "optionsRequired",
        "optionValue",
        "optionDuplicate",
        "optionLabelRequired",
        "defaultInvalid",
        "typeLocked",
        "optionInUse",
      ].map((key) => `customFields.errors.${key}`),
    ];
    for (const language of ["es", "en"]) {
      const messages = (await import(`../../messages/${language}.json`)).default;
      for (const key of keys)
        expect(typeof lookup(messages, key), `${language} ${key}`).toBe("string");
    }
  });
});

describe("custom dates in the active locale (DIRECTRICES 4.4)", () => {
  it("formats and validates a custom date like a built-in one", async () => {
    const { formatValue } = await import("../fields/registry");
    const { checkValue } = await import("../fields/validate");
    const { createFormatters } = await import("../i18n/format");
    const day = resolveCustomField(
      toFieldDef({
        key: "entrega",
        type: "date",
        labels: { es: "Entrega" },
        help: {},
        required: false,
        options: [],
      }),
    );
    const as = (locale: "es" | "en") => ({
      formatters: createFormatters(locale),
      label: () => "",
      yes: "",
      no: "",
    });
    expect(formatValue(day, "2026-11-24", as("es"))).toMatch(/24 nov 2026/);
    expect(formatValue(day, "2026-11-24", as("en"))).toMatch(/24 Nov 2026/);
    expect(checkValue(day, "2026-02-30")).toMatchObject({ ok: false, key: "invalidDate" });
    expect(checkValue(day, "2026-02-28")).toMatchObject({ ok: true });
  });
});
