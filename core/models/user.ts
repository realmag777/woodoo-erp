// The core model `core.user`: people's profiles (app.core_profiles) — display name, role,
// language, active flag; the e-mail is read from Supabase Auth through app.user_email().
// Only the admin may see or change other people's profiles (default levels: none for every
// other role), and access keys never carry it (DIRECTRICES 2.6). Write on it is
// admin-equivalent: it sets anyone's role, its own holder's included (the form says so). Users
// are created through the Auth admin API (core/users) and deactivated, never deleted, so the
// generic create and delete are off here.
import { roles } from "../permissions/types";

import { defineModel } from "./define";

const k = (key: string) => `models.core_user.${key}`;

export const userModel = defineModel({
  subject: "core.user",
  table: "app.core_profiles",
  idColumn: "user_id",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "users",
  fields: {
    display_name: { type: "text", label: k("fields.display_name"), required: true, max: 120 },
    email: {
      type: "email",
      label: k("fields.email"),
      readOnly: true,
      expression: "app.user_email(t.user_id)",
    },
    role: {
      type: "choice",
      label: k("fields.role"),
      help: k("help.role"),
      required: true,
      options: roles.map((role) => ({ value: role, label: k(`roles.${role}`) })),
    },
    locale: {
      type: "choice",
      label: k("fields.locale"),
      required: true,
      options: [
        { value: "es", label: k("locales.es") },
        { value: "en", label: k("locales.en") },
      ],
    },
    is_active: { type: "boolean", label: k("fields.is_active"), help: k("help.is_active") },
    created_at: { type: "datetime", label: k("fields.created_at"), readOnly: true },
    updated_at: { type: "datetime", label: k("fields.updated_at"), readOnly: true },
  },
  list: {
    columns: ["display_name", "email", "role", "is_active", "locale"],
    defaultSort: { field: "display_name", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.profile"),
        rows: [["display_name", "email"], ["role", "locale"], ["is_active"]],
      },
    ],
  },
  search: ["display_name", "email"],
  filters: ["role", "is_active", "locale"],
  titleField: "display_name",
  softDelete: false,
  operations: { create: false, delete: false },
  permissions: {},
  keyAccess: false,
  recordPath: "/settings/users",
  // Found by name or e-mail in the command palette, by those who may read users (the admin).
  paletteSearch: true,
  // Everyone changes their own name and language (My profile, the language switch).
  selfEdit: { fields: ["display_name", "locale"] },
});
