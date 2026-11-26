// inventory.warehouse: where stock is kept. One is seeded by the migration ("Almacén principal");
// the data model is ready for more, but there are no warehouse pages yet (SPEC: one warehouse at
// launch) — the module's services use the main one.
import { defineModel } from "@/core/models/define";

const k = (key: string) => `inventory.warehouse.${key}`;

export const WAREHOUSE_SUBJECT = "inventory.warehouse";

/** The seeded main warehouse (fixed id, migration). */
export const MAIN_WAREHOUSE_ID = "7b1f0000-0000-4000-8000-000000000001";

export const warehouseModel = defineModel({
  subject: WAREHOUSE_SUBJECT,
  table: "app.inventory_warehouses",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "warehouses",
  fields: {
    name: { type: "text", label: k("fields.name"), required: true, max: 100 },
    code: { type: "text", label: k("fields.code"), required: true, max: 20 },
  },
  list: { columns: ["name", "code"], defaultSort: { field: "name", direction: "asc" } },
  form: { sections: [{ title: k("sections.warehouse"), rows: [["name", "code"]] }] },
  search: ["name", "code"],
  filters: [],
  titleField: "name",
  softDelete: true,
  permissions: { manager: "delete", warehouse: "read", sales: "read", readonly: "read" },
});
