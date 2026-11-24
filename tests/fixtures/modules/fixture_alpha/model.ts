import { defineModel } from "@/core/models/define";

// The fixture model of the module-system tests: declared, never queried.
export const fixtureThing = defineModel({
  subject: "fixture_alpha.thing",
  table: "app_test.fixture_thing",
  label: { singular: "fixture_alpha.thing.singular", plural: "fixture_alpha.thing.plural" },
  fields: { name: { type: "text", label: "fixture_alpha.thing.name", required: true } },
  list: { columns: ["name"], defaultSort: { field: "name", direction: "asc" } },
  form: { sections: [{ title: "fixture_alpha.thing.section", rows: [["name"]] }] },
  search: ["name"],
  filters: [],
  titleField: "name",
  softDelete: true,
  permissions: { readonly: "read" },
});
