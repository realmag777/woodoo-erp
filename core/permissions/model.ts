// The core model `core.role_permission` (app.core_role_permissions): the level of one role on
// one model or capability (DIRECTRICES 2.6). The permission sync writes the defaults of the core
// and the module manifests (source `default`); an administrator overrides a level (source
// `override`) through the record service — one operation, audited and undoable
// (core/permissions/overrides.ts). Only the admin reads or writes it by default, writing also
// needs the `users` capability (RLS), and no access key ever carries it. The database keeps a
// row's role and subject, and keeps `users` and write on core.user with the admin role.
import { defineModel } from "../models/define";

import { permissionLevels, roles } from "./types";

const k = (key: string) => `models.core_role_permission.${key}`;

export const ROLE_PERMISSION_SUBJECT = "core.role_permission";

export const rolePermissionModel = defineModel({
  subject: ROLE_PERMISSION_SUBJECT,
  table: "app.core_role_permissions",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "role_permissions",
  fields: {
    role: {
      type: "choice",
      label: k("fields.role"),
      readOnly: true,
      options: roles.map((role) => ({ value: role, label: `models.core_user.roles.${role}` })),
    },
    subject: { type: "text", label: k("fields.subject"), readOnly: true, max: 64 },
    kind: {
      type: "choice",
      label: k("fields.kind"),
      readOnly: true,
      options: [
        { value: "model", label: k("kinds.model") },
        { value: "capability", label: k("kinds.capability") },
      ],
    },
    level: {
      type: "choice",
      label: k("fields.level"),
      required: true,
      options: permissionLevels.map((level) => ({ value: level, label: k(`levels.${level}`) })),
    },
    source: {
      type: "choice",
      label: k("fields.source"),
      required: true,
      // A person writes overrides; `default` comes from the sync (or back through an undo).
      options: [
        { value: "override", label: k("sources.override") },
        { value: "default", label: k("sources.default") },
      ],
    },
    updated_at: { type: "datetime", label: k("fields.updated_at"), readOnly: true },
  },
  list: {
    columns: ["role", "subject", "level", "source"],
    defaultSort: { field: "subject", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.permission"),
        rows: [
          ["role", "subject"],
          ["kind", "level"],
        ],
      },
    ],
  },
  search: ["subject"],
  filters: ["role", "kind", "level", "source"],
  titleField: "subject",
  softDelete: false,
  operations: { create: false, delete: false },
  permissions: {},
  keyAccess: false,
  // Only the overrides service writes it: an override is always source "override".
  serviceWrites: true,
});
