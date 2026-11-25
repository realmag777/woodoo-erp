// The core model `core.module_state` (app.core_module_state): the stored enabled state of a
// module (DIRECTRICES 1.7). A module without a row is enabled. Rows are written only by the
// module manager (Settings > Modules) through the record service — one operation per toggle,
// audited and undoable — and by the permission sync (a row per installed module). Only the
// admin reads or writes them by default, writing also needs the `modules` capability (RLS), and
// no access key ever carries the model (DIRECTRICES 2.6). No generic pages: the module manager
// is the page.
import { defineModel } from "../models/define";

const k = (key: string) => `models.core_module_state.${key}`;

export const MODULE_STATE_SUBJECT = "core.module_state";

export const moduleStateModel = defineModel({
  subject: MODULE_STATE_SUBJECT,
  table: "app.core_module_state",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "module_states",
  fields: {
    // Written once, when the row is created; the database keeps it (app.core_module_state_guard).
    module_id: { type: "text", label: k("fields.module_id"), required: true, max: 64 },
    enabled: { type: "boolean", label: k("fields.enabled") },
    updated_at: { type: "datetime", label: k("fields.updated_at"), readOnly: true },
  },
  list: {
    columns: ["module_id", "enabled", "updated_at"],
    defaultSort: { field: "module_id", direction: "asc" },
  },
  form: { sections: [{ title: k("sections.state"), rows: [["module_id", "enabled"]] }] },
  search: ["module_id"],
  filters: ["enabled"],
  titleField: "module_id",
  softDelete: false,
  operations: { create: false, delete: false },
  permissions: {},
  keyAccess: false,
  // Only the module manager writes it: it keeps the registry's dependency rules.
  serviceWrites: true,
});
