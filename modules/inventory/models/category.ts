// inventory.category: product categories, optionally inside another category. The database keeps
// the parent active and free of cycles, and a category that still holds products or
// subcategories from being deleted (supabase/migrations/*_inventory_schema.sql).
import { defineModel } from "@/core/models/define";

const k = (key: string) => `inventory.category.${key}`;

export const CATEGORY_SUBJECT = "inventory.category";

export const categoryModel = defineModel({
  subject: CATEGORY_SUBJECT,
  table: "app.inventory_categories",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "categories",
  fields: {
    name: { type: "text", label: k("fields.name"), required: true, max: 100 },
    parent: {
      type: "relation",
      label: k("fields.parent"),
      help: k("help.parent"),
      target: CATEGORY_SUBJECT,
      column: "parent_id",
    },
  },
  list: {
    columns: ["name", "parent"],
    defaultSort: { field: "name", direction: "asc" },
  },
  form: { sections: [{ title: k("sections.category"), rows: [["name", "parent"]] }] },
  search: ["name"],
  filters: ["parent"],
  titleField: "name",
  softDelete: true,
  permissions: { manager: "delete", warehouse: "read", sales: "read", readonly: "read" },
  recordPath: "/inventory/categories",
  constraintMessages: {
    inventory_categories_in_use: { messageKey: "inventory.errors.categoryInUse" },
    inventory_categories_parent_inactive: {
      messageKey: "inventory.errors.parentInactive",
      field: "parent",
    },
    inventory_categories_parent_cycle: {
      messageKey: "inventory.errors.parentCycle",
      field: "parent",
    },
    inventory_categories_parent_self: {
      messageKey: "inventory.errors.parentCycle",
      field: "parent",
    },
  },
});
