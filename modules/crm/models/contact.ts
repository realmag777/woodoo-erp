// crm.contact: companies and people in one model (SPEC "Contactos / CRM"). A person may belong
// to a company (a contact of kind company); the database keeps that rule and names its refusals
// (supabase/migrations/*_crm_schema.sql). The tax id is checked with the core's Spanish
// NIF/CIF/NIE validator (core/fields/tax-id.ts) and stored normalised.
import { defineModel } from "@/core/models/define";

const k = (key: string) => `crm.contact.${key}`;

export const CONTACT_SUBJECT = "crm.contact";

export const contactModel = defineModel({
  subject: CONTACT_SUBJECT,
  table: "app.crm_contacts",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "contacts",
  fields: {
    kind: {
      type: "choice",
      label: k("fields.kind"),
      required: true,
      options: [
        { value: "company", label: k("kinds.company") },
        { value: "person", label: k("kinds.person") },
      ],
    },
    name: { type: "text", label: k("fields.name"), required: true, max: 200 },
    company: {
      type: "relation",
      label: k("fields.company"),
      help: k("help.company"),
      target: CONTACT_SUBJECT,
      column: "company_id",
      where: { kind: "company" },
    },
    tax_id: { type: "text", label: k("fields.tax_id"), format: "es_tax_id", max: 20 },
    emails: { type: "tags", label: k("fields.emails"), help: k("help.emails"), maxItems: 10 },
    phones: { type: "tags", label: k("fields.phones"), help: k("help.phones"), maxItems: 10 },
    street: { type: "text", label: k("fields.street"), max: 200 },
    postal_code: { type: "text", label: k("fields.postal_code"), max: 20 },
    city: { type: "text", label: k("fields.city"), max: 100 },
    province: { type: "text", label: k("fields.province"), max: 100 },
    country: { type: "text", label: k("fields.country"), max: 100 },
    tags: { type: "tags", label: k("fields.tags"), maxItems: 20 },
    notes: { type: "longtext", label: k("fields.notes"), max: 5000 },
    owner: { type: "relation", label: k("fields.owner"), target: "core.user", column: "owner_id" },
  },
  list: {
    columns: ["name", "kind", "company", "tax_id", "city", "owner"],
    defaultSort: { field: "name", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.identity"),
        rows: [["kind", "name"], ["company", "tax_id"], ["owner"]],
      },
      { title: k("sections.contact"), rows: [["emails", "phones"]] },
      {
        title: k("sections.address"),
        rows: [["street"], ["postal_code", "city"], ["province", "country"]],
      },
      { title: k("sections.more"), rows: [["tags"], ["notes"]] },
    ],
  },
  search: ["name", "tax_id", "city", "phones"],
  filters: ["kind", "company", "tags", "city", "owner"],
  titleField: "name",
  softDelete: true,
  // Admin: delete (always). Warehouse reads contacts (delivery addresses).
  permissions: { manager: "delete", sales: "write", warehouse: "read", readonly: "read" },
  recordPath: "/crm/contacts",
  paletteSearch: true,
  constraintMessages: {
    crm_contacts_company_kind: { messageKey: "crm.errors.companyKind", field: "company" },
    crm_contacts_company_only_person: {
      messageKey: "crm.errors.companyOnlyPerson",
      field: "company",
    },
    crm_contacts_emails_valid: { messageKey: "crm.errors.emailsInvalid", field: "emails" },
    crm_contacts_owner_invalid: { messageKey: "crm.errors.ownerInvalid", field: "owner" },
  },
});
