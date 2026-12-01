// inventory.product: products and services (SPEC "Productos e Inventario"). Prices are integer
// cents in EUR (DIRECTRICES 3.2); the tax rate is one of the company's (Settings, 9.1; the choice
// takes its options from them); the cost is shown only to people who may write products. Stock is
// never a column (3.5): "On hand" and "Available" are read-only expressions over the stock moves
// (app.inventory_on_hand / app.inventory_available), empty for services, which have no stock.
// The image is an image data column (core/storage/image-column.ts): PNG, JPEG or WebP up to 3 MB
// in the private bucket `inventory`, shown as a thumbnail in the list.
import { defineModel } from "@/core/models/define";
import { imageColumn } from "@/core/storage/image-column";

import { CATEGORY_SUBJECT } from "./category";

const k = (key: string) => `inventory.product.${key}`;

export const PRODUCT_SUBJECT = "inventory.product";

export const productKinds = ["product", "service"] as const;
export type ProductKind = (typeof productKinds)[number];

export const units = ["ud", "kg", "l", "m", "h"] as const;

/** Largest product image (DIRECTRICES 14.5); a Server Action body must also hold it (next.config.ts). */
export const PRODUCT_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

export const productModel = defineModel({
  subject: PRODUCT_SUBJECT,
  table: "app.inventory_products",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "products",
  fields: {
    sku: { type: "text", label: k("fields.sku"), help: k("help.sku"), required: true, max: 40 },
    name: { type: "text", label: k("fields.name"), required: true, max: 200 },
    category: {
      type: "relation",
      label: k("fields.category"),
      target: CATEGORY_SUBJECT,
      column: "category_id",
    },
    kind: {
      type: "choice",
      label: k("fields.kind"),
      help: k("help.kind"),
      required: true,
      initial: "product",
      options: [
        { value: "product", label: k("kinds.product") },
        { value: "service", label: k("kinds.service") },
      ],
    },
    unit: {
      type: "choice",
      label: k("fields.unit"),
      required: true,
      initial: "ud",
      options: units.map((unit) => ({ value: unit, label: `inventory.units.${unit}` })),
    },
    sale_price: {
      type: "money",
      label: k("fields.sale_price"),
      required: true,
      currency: "EUR",
      min: 0,
      max: 99_999_999_999,
    },
    cost: {
      type: "money",
      label: k("fields.cost"),
      currency: "EUR",
      min: 0,
      max: 99_999_999_999,
      visibleTo: { subject: PRODUCT_SUBJECT, level: "write" },
    },
    tax_rate: {
      type: "choice",
      label: k("fields.tax_rate"),
      help: k("help.tax_rate"),
      options: [],
      optionsFrom: "core.tax_rates",
      column: "tax_rate_id",
      // The company's default rate (general VAT), shown as such instead of an empty choice.
      initial: "$default",
    },
    // New products are on sale at once (user testing P).
    active: { type: "boolean", label: k("fields.active"), initial: true },
    min_stock: {
      type: "number",
      label: k("fields.min_stock"),
      help: k("help.min_stock"),
      precision: 12,
      scale: 3,
      min: 0,
    },
    on_hand: {
      type: "number",
      label: k("fields.on_hand"),
      readOnly: true,
      scale: 3,
      expression: "app.inventory_on_hand(t.id, t.kind)",
      unitField: "unit",
    },
    available: {
      type: "number",
      label: k("fields.available"),
      help: k("help.available"),
      readOnly: true,
      scale: 3,
      expression: "app.inventory_available(t.id, t.kind)",
      unitField: "unit",
    },
    description: { type: "longtext", label: k("fields.description"), max: 5000 },
  },
  list: {
    columns: ["sku", "name", "category", "kind", "sale_price", "available", "active"],
    defaultSort: { field: "name", direction: "asc" },
    thumbnail: "image_path",
  },
  form: {
    sections: [
      {
        title: k("sections.product"),
        rows: [
          ["sku", "name"],
          ["category", "kind"],
          ["unit", "active"],
        ],
      },
      {
        title: k("sections.prices"),
        rows: [["sale_price", "cost"], ["tax_rate"]],
      },
      {
        title: k("sections.stock"),
        description: k("sections.stockHelp"),
        rows: [["min_stock"], ["on_hand", "available"]],
      },
      { title: k("sections.more"), rows: [["description"]] },
    ],
  },
  search: ["sku", "name"],
  filters: ["category", "kind", "active", "tax_rate", "available", "unit"],
  titleField: "name",
  softDelete: true,
  permissions: { manager: "delete", warehouse: "write", sales: "read", readonly: "read" },
  recordPath: "/inventory/products",
  bulkEditorPath: "/inventory/bulk-editor",
  paletteSearch: true,
  dataColumns: {
    image_path: imageColumn({
      label: k("fields.image"),
      bucket: "inventory",
      folder: "products",
      maxBytes: PRODUCT_IMAGE_MAX_BYTES,
    }),
  },
  constraintMessages: {
    inventory_products_tax_rate: { messageKey: "inventory.errors.taxRate", field: "tax_rate" },
    inventory_products_category_inactive: {
      messageKey: "inventory.errors.categoryInactive",
      field: "category",
    },
    inventory_products_kind_locked: { messageKey: "inventory.errors.kindLocked", field: "kind" },
    inventory_products_service_stock: {
      messageKey: "inventory.errors.serviceStock",
      field: "min_stock",
    },
  },
});
