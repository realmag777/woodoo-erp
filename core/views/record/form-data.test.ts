// What the generic form gets for a relation field (stage 3a): the options the data service
// offers, the current value kept when they lack it (e.g. a record the field no longer offers), or
// — without options — the titles of the current values.
import { describe, expect, it, vi } from "vitest";

import { coreModels } from "@/core/models/core";
import { createModelRegistry } from "@/core/models/registry";
import { createSchemaResolver, emptyCustomFieldSource } from "@/core/models/resolver";
import { allTypesDefinition } from "@/tests/fixtures/models/all-types";

vi.mock("next-intl/server", () => ({
  getLocale: async () => "es",
  getTranslations: async () => (key: string) => key,
}));

const { createViewContext } = await import("../format");
const { buildFormData } = await import("./form-data");

const definition = allTypesDefinition("t_form.all", "app_test.t_form");
const resolver = createSchemaResolver({
  models: createModelRegistry([...coreModels, definition]),
  customFields: emptyCustomFieldSource,
  can: async () => true,
});
const context = createViewContext("es", (key) => key);
const ana = "00000000-0000-4000-8000-00000000000a";
const luis = "00000000-0000-4000-8000-00000000000b";
const gone = "00000000-0000-4000-8000-00000000000c";

async function ownerChoices(
  value: string | null,
  options: {
    relationTitles?: ReadonlyMap<string, string>;
    relationOptions?: ReadonlyMap<string, readonly { value: string; label: string }[]>;
  },
) {
  const schema = await resolver.getModelSchema(definition.subject, {
    kind: "human",
    userId: ana,
  });
  const { fields } = buildFormData(schema, { values: { owner: value } }, context, options);
  return fields.owner?.relationOptions;
}

describe("relation choices of the form", () => {
  it("are the offered options, with the current value first when they lack it", async () => {
    const offered = new Map([["owner", [{ value: ana, label: "Ana" }]]]);
    expect(await ownerChoices(ana, { relationOptions: offered })).toEqual([
      { value: ana, label: "Ana" },
    ]);
    expect(
      await ownerChoices(gone, {
        relationOptions: offered,
        relationTitles: new Map([[gone, "Antiguo"]]),
      }),
    ).toEqual([
      { value: gone, label: "Antiguo" },
      { value: ana, label: "Ana" },
    ]);
    // A current value without a title (not readable) is not invented.
    expect(await ownerChoices(luis, { relationOptions: offered })).toEqual([
      { value: ana, label: "Ana" },
    ]);
  });

  it("are the current titles without options, and nothing without either", async () => {
    expect(await ownerChoices(luis, { relationTitles: new Map([[luis, "Luis"]]) })).toEqual([
      { value: luis, label: "Luis" },
    ]);
    expect(await ownerChoices(null, {})).toBeUndefined();
  });
});
