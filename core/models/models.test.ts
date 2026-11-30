// Model definitions, the registry, subjects and the schema resolver (DIRECTRICES 1.6, 11.2).
import { describe, expect, it, vi } from "vitest";

import type { Actor } from "../db";
import { RecordError } from "../records/errors";
import { allTypesDefinition } from "@/tests/fixtures/models/all-types";

import { coreModels } from "./core";
import { createModelRegistry } from "./registry";
import { createSchemaResolver, CUSTOM_SECTION_TITLE, emptyCustomFieldSource } from "./resolver";
import { isModelSubject, isSubject, parseModelSubject, restPath, toolName } from "./subject";
import type { ModelDefinition } from "./types";
import { ModelDefinitionError, validateModelDefinition } from "./validate";

const fixture = allTypesDefinition("t_models.all", "app_test.t_models");

function issuesOf(definition: unknown): readonly string[] {
  try {
    validateModelDefinition(definition);
  } catch (error) {
    expect(error).toBeInstanceOf(ModelDefinitionError);
    return (error as ModelDefinitionError).params.issues as readonly string[];
  }
  throw new Error("expected the definition to be rejected");
}

describe("subjects", () => {
  it("accepts `<module>.<model>` and single names, derives tool names and REST paths", () => {
    expect(isSubject("crm.contact")).toBe(true);
    expect(isSubject("users")).toBe(true);
    expect(isSubject("crm.contact.x")).toBe(false);
    expect(isSubject("Crm.contact")).toBe(false);
    expect(isSubject("x".repeat(65))).toBe(false);
    expect(isModelSubject("users")).toBe(false);
    expect(isModelSubject(1)).toBe(false);
    expect(parseModelSubject("crm.contact")).toEqual({ module: "crm", model: "contact" });
    expect(() => parseModelSubject("users")).toThrow(TypeError);
    expect(toolName("crm.contact", "list")).toBe("crm_contact_list");
    expect(toolName("core.user", "get")).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(restPath("crm.contact", "contacts")).toBe("crm/contacts");
  });
});

describe("definition validation", () => {
  it("accepts the core models and the all-types fixture", () => {
    for (const model of [...coreModels, fixture])
      expect(validateModelDefinition(model)).toBe(model);
  });

  it("rejects unknown field keys in list, form, search, filters, title, status and sort", () => {
    const bad = {
      ...fixture,
      list: { columns: ["nope"], defaultSort: { field: "colors", direction: "asc" } },
      form: { sections: [{ title: "a.b", rows: [["ghost"], ["name"], ["name"]] }] },
      search: ["price"],
      filters: ["missing"],
      titleField: "price",
      statusField: "active",
    };
    expect(issuesOf(bad)).toEqual([
      'list.columns.0: unknown field "nope"',
      'list.defaultSort: field "colors" cannot be used here',
      'form.sections.0.rows.0: unknown field "ghost"',
      "form: a field appears twice",
      'search.0: field "price" cannot be used here',
      'filters.0: unknown field "missing"',
      'titleField: field "price" cannot be used here',
      'statusField: field "active" cannot be used here',
    ]);
  });

  it("rejects bad names, reserved keys, writable expressions and delete without soft delete", () => {
    expect(issuesOf({ ...fixture, subject: "nodot" })[0]).toMatch(/^subject/);
    expect(issuesOf({ ...fixture, table: "no_schema" })[0]).toMatch(/^table/);
    expect(
      issuesOf({
        ...fixture,
        fields: { ...fixture.fields, Bad: { type: "text", label: "a.b" } },
      })[0],
    ).toMatch(/^fields/);
    expect(
      issuesOf({
        ...fixture,
        fields: { ...fixture.fields, custom: { type: "text", label: "a.b" } },
      }),
    ).toEqual(['fields: "custom" is reserved']);
    expect(
      issuesOf({
        ...fixture,
        fields: {
          ...fixture.fields,
          calc: { type: "text", label: "a.b", expression: "lower(t.name)" },
        },
      }),
    ).toEqual(["fields.calc: an expression is read-only"]);
    expect(
      issuesOf({
        ...fixture,
        fields: { ...fixture.fields, x: { type: "text", label: "a.b", expression: "x; drop" } },
      })[0],
    ).toMatch(/^fields\.x\.expression/);
    expect(issuesOf({ ...fixture, softDelete: false, operations: { delete: true } })).toEqual([
      "operations.delete: needs softDelete (hard deletes never happen)",
    ]);
    expect(issuesOf(null)[0]).toMatch(/\(model\)/);
    expect(
      issuesOf({
        ...fixture,
        fields: {
          ...fixture.fields,
          stage: {
            type: "choice",
            label: "a.b",
            options: [
              { value: "a", label: "x.a" },
              { value: "a", label: "x.b" },
            ],
          },
        },
      })[0],
    ).toMatch(/duplicate option/);
  });
});

describe("model registry", () => {
  it("resolves built-in fields with storage and write flags", () => {
    const registry = createModelRegistry([...coreModels, fixture]);
    const user = registry.builtinFields("core.user");
    expect(user.find((f) => f.key === "email")).toMatchObject({
      storage: { kind: "expression", sql: "app.user_email(t.user_id)" },
      writable: false,
    });
    expect(user.find((f) => f.key === "role")).toMatchObject({
      storage: { kind: "column", column: "role" },
      writable: true,
    });
    expect(registry.all()).toHaveLength(coreModels.length + 1);
    expect(registry.get("nope.nope")).toBeUndefined();
    expect(() => registry.require("nope.nope")).toThrow(ModelDefinitionError);
    expect(() => registry.builtinFields("users")).toThrow(ModelDefinitionError);
  });

  it("refuses a subject twice and relations to unknown models", () => {
    const problem = (issue: string) =>
      expect.objectContaining({ params: expect.objectContaining({ issues: [issue] }) });
    expect(() => createModelRegistry([...coreModels, fixture, fixture])).toThrow(
      problem("subject: registered twice"),
    );
    expect(() => createModelRegistry([fixture])).toThrow(
      problem('fields.owner: relation to unknown model "core.user"'),
    );
  });

  it("checks a relation's `where` against the target's stored choice and text fields", () => {
    const withWhere = (where: Record<string, string>): ModelDefinition => ({
      ...fixture,
      subject: "t_models.linked",
      table: "app_test.t_linked",
      fields: {
        ...fixture.fields,
        parent: { type: "relation", label: "a.b", target: fixture.subject, where },
      },
    });
    expect(() =>
      createModelRegistry([...coreModels, fixture, withWhere({ stage: "draft", name: "x" })]),
    ).not.toThrow();
    expect(() => createModelRegistry([...coreModels, fixture, withWhere({ qty: "1" })])).toThrow(
      expect.objectContaining({
        params: expect.objectContaining({
          issues: ['fields.parent.where: "qty" is not a choice or text field of the target'],
        }),
      }),
    );
    expect(issuesOf(withWhere({}))[0]).toMatch(/^fields.parent.where/);
  });

  it("checks named database refusals: the module's prefix, its catalog, a known field", () => {
    const named = (constraintMessages: ModelDefinition["constraintMessages"]) => ({
      ...fixture,
      subject: "t_mod.thing",
      constraintMessages,
    });
    expect(() =>
      validateModelDefinition(
        named({ t_mod_rule: { messageKey: "t_mod.errors.rule", field: "name" } }),
      ),
    ).not.toThrow();
    expect(issuesOf(named({ other_rule: { messageKey: "t_mod.errors.rule" } }))).toEqual([
      "constraintMessages.other_rule: not t_mod_*",
    ]);
    expect(issuesOf(named({ t_mod_rule: { messageKey: "views.errors.generic" } }))).toEqual([
      "constraintMessages.t_mod_rule: key outside the t_mod catalog",
    ]);
    expect(
      issuesOf(named({ t_mod_rule: { messageKey: "t_mod.errors.rule", field: "nope" } })),
    ).toEqual(['constraintMessages.t_mod_rule: unknown field "nope"']);
  });

  it("checks references (a record named by a sibling subject field) and history columns", () => {
    const withFields = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
      ...fixture,
      fields: { ...fixture.fields, ...fields },
      ...extra,
    });
    const source = { type: "text", label: "t.fixture.name" };
    expect(() =>
      validateModelDefinition(
        withFields(
          { source_subject: source, source_id: { ...source, reference: "source_subject" } },
          {
            historyColumns: {
              number_seq: "hidden",
              issued_at: { label: "t.x", format: "datetime" },
            },
          },
        ),
      ),
    ).not.toThrow();
    expect(issuesOf(withFields({ source_id: { ...source, reference: "nope" } }))).toEqual([
      'fields.source_id.reference: unknown field "nope"',
    ]);
    expect(issuesOf(withFields({}, { historyColumns: { number_seq: "shown" } }))).not.toEqual([]);
  });
});

describe("schema resolver", () => {
  const actor = (): Actor => ({ kind: "human", userId: "00000000-0000-4000-8000-000000000001" });
  const models = createModelRegistry([...coreModels, fixture]);

  function resolverWith(
    levels: Record<string, string>,
    extra: Partial<Parameters<typeof createSchemaResolver>[0]> = {},
  ) {
    const rank = { read: 1, write: 2, delete: 3 } as const;
    const can = vi.fn(async (_: Actor, subject: string, level: keyof typeof rank) => {
      const granted = levels[subject];
      return granted !== undefined && (rank[granted as keyof typeof rank] ?? 0) >= rank[level];
    });
    return {
      can,
      resolver: createSchemaResolver({
        models,
        customFields: emptyCustomFieldSource,
        can,
        ...extra,
      }),
    };
  }

  it("gives the effective schema with the actor's access", async () => {
    const { resolver } = resolverWith({ "t_models.all": "write" });
    const schema = await resolver.getModelSchema("t_models.all", actor());
    expect(schema.access).toEqual({
      read: true,
      create: true,
      update: true,
      delete: false,
      export: true,
    });
    expect(schema.list.columns.map((f) => f.key)).toEqual([
      "name",
      "price",
      "stage",
      "due",
      "active",
    ]);
    expect(schema.list.pageSizes).toEqual([25, 50, 100]);
    expect(schema.search.map((f) => f.key)).toEqual(["name", "email", "notes"]);
    expect(schema.field("price")?.type).toBe("money");
    expect(schema.field("nope")).toBeUndefined();
  });

  it("caches per actor object and refuses unknown or unavailable models", async () => {
    const { resolver, can } = resolverWith({ "core.user": "read" });
    const one = actor();
    await resolver.getModelSchema("core.user", one);
    await resolver.getModelSchema("core.user", one);
    expect(can).toHaveBeenCalledTimes(3);
    const user = await resolver.getModelSchema("core.user", one);
    expect(user.access).toMatchObject({ read: true, create: false, update: false, delete: false });
    await expect(resolver.getModelSchema("nope.nope", one)).rejects.toBeInstanceOf(RecordError);
    const { resolver: gated } = resolverWith({}, { isAvailable: () => false });
    await expect(gated.getModelSchema("core.user", one)).rejects.toMatchObject({
      code: "unknown_subject",
    });
  });

  it("adds custom fields after the built-in ones, everywhere, and never shadows a built-in key", async () => {
    let fields = [
      {
        key: "talla",
        type: "choice" as const,
        label: { es: "Talla" },
        options: [{ value: "s", label: { es: "S" } }],
      },
      { key: "name", type: "text" as const, label: { es: "Sombra" } },
    ];
    const invalidate = vi.fn();
    const { resolver } = resolverWith(
      { "t_models.all": "read" },
      { customFields: { fieldsOf: async () => fields, invalidate } },
    );
    const who = actor();
    const schema = await resolver.getModelSchema("t_models.all", who);
    expect(schema.custom.map((f) => f.key)).toEqual(["talla"]);
    expect(schema.field("talla")).toMatchObject({
      storage: { kind: "custom", key: "talla" },
      custom: true,
    });
    expect(schema.field("name")?.custom).toBe(false);
    expect(schema.form.at(-1)).toEqual({ title: CUSTOM_SECTION_TITLE, rows: [["talla"]] });

    // A change of fields invalidates the cache, even within the same request.
    fields = [];
    resolver.invalidate("t_models.all");
    expect(invalidate).toHaveBeenCalledWith("t_models.all");
    expect((await resolver.getModelSchema("t_models.all", who)).custom).toEqual([]);
  });

  it("hides fields whose visibility permission the actor lacks", async () => {
    const guarded: ModelDefinition = {
      ...fixture,
      subject: "t_models.guarded",
      fields: {
        ...fixture.fields,
        price: { ...fixture.fields.price, visibleTo: { subject: "costs", level: "read" } },
      } as ModelDefinition["fields"],
    } as ModelDefinition;
    const registry = createModelRegistry([...coreModels, guarded]);
    const can = async (_: Actor, subject: string) => subject === "t_models.guarded";
    const resolver = createSchemaResolver({
      models: registry,
      customFields: emptyCustomFieldSource,
      can,
    });
    const schema = await resolver.getModelSchema("t_models.guarded", actor());
    expect(schema.field("price")).toBeUndefined();
    expect(schema.list.columns.map((f) => f.key)).not.toContain("price");
    expect(schema.form[0]?.rows).toContainEqual(["discount"]);
  });
});

describe("core model labels (DIRECTRICES 4.1, 4.2)", () => {
  it("exist in every language", async () => {
    const catalogs = [
      (await import("@/messages/es.json")).default,
      (await import("@/messages/en.json")).default,
    ];
    const has = (catalog: unknown, key: string) =>
      typeof key
        .split(".")
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          catalog,
        ) === "string";
    for (const model of coreModels) {
      const keys = [
        model.label.singular,
        model.label.plural,
        ...model.form.sections.map((section) => section.title),
        ...Object.values(model.fields).flatMap((field) => [
          field.label,
          ...(field.help ? [field.help] : []),
          ...("options" in field ? field.options.map((option) => option.label) : []),
        ]),
        ...Object.values(model.dataColumns ?? {}).map((column) => column.label),
      ].filter((key): key is string => typeof key === "string");
      for (const catalog of catalogs) {
        for (const key of keys) expect(has(catalog, key), key).toBe(true);
      }
    }
  });
});
