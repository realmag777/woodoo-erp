// The palette's title search query (DIRECTRICES 14.2): the search text and the limit are bound
// parameters, never part of the SQL text, whatever they contain; identifiers come from the model.
import { describe, expect, it } from "vitest";

import type { Actor } from "../db";
import { compile } from "../fields/sql";
import { coreModels } from "../models/core";
import { createModelRegistry } from "../models/registry";
import { createSchemaResolver, emptyCustomFieldSource } from "../models/resolver";
import { allTypesDefinition } from "@/tests/fixtures/models/all-types";

import { titleSearchQuery } from "./service";

const fixture = allTypesDefinition("t_title.all", "app_test.t_title");
const resolver = createSchemaResolver({
  models: createModelRegistry([...coreModels, fixture]),
  customFields: emptyCustomFieldSource,
  can: async () => true,
});
const actor: Actor = { kind: "human", userId: "00000000-0000-4000-8000-000000000001" };

describe("title search query", () => {
  it.each([
    ["plain text", "Lucía"],
    ["a quote and a comment", "x' or 1=1 --"],
    ["a statement", "'; drop table app.core_profiles; --"],
    ["like wildcards", "50%_off\\"],
    ["a dollar parameter", "$999"],
  ])("binds %s as a parameter", async (_case, text) => {
    const schema = await resolver.getModelSchema("core.user", actor);
    const { text: sqlText, values } = compile(titleSearchQuery(schema, text, 5));
    expect(sqlText).not.toContain(text);
    // Case- and accent-insensitive (app.search_text), the text a parameter.
    expect(sqlText).toMatch(/like '%' \|\| app\.search_text\(\$\d+::text\) \|\| '%'/);
    expect(sqlText).toMatch(/limit \$\d+::int$/);
    expect(values.at(-1)).toBe(5);
    // Each word goes in once per search field, like-escaped (core/fields: escapeLike; every word
    // must match, round 2 P01).
    const words = text.trim().split(/\s+/).length;
    expect(values.filter((value) => typeof value === "string")).toHaveLength(
      schema.search.length * words,
    );
    expect(sqlText).toContain('"t"."user_id"::text as "__id"');
    expect(sqlText).toContain('from "app"."core_profiles" as "t"');
  });

  it("leaves soft-deleted records out of a soft-delete model", async () => {
    const schema = await resolver.getModelSchema("t_title.all", actor);
    const { text } = compile(titleSearchQuery(schema, "abc", 3));
    expect(text).toContain('"t"."deleted_at" is null');
  });
});
