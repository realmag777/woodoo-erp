// crm.deal: an opportunity with a contact, a pipeline stage, an expected value (integer cents,
// EUR) and close date. The database guard asks for a lost reason in a lost stage and for active
// stages and contacts; the module emits `crm.deal.stage_changed` and `crm.deal.won` from the
// saves (events.ts).
import { defineModel } from "@/core/models/define";

import { CONTACT_SUBJECT } from "./contact";
import { STAGE_SUBJECT } from "./stage";

const k = (key: string) => `crm.deal.${key}`;

export const DEAL_SUBJECT = "crm.deal";

export const dealModel = defineModel({
  subject: DEAL_SUBJECT,
  table: "app.crm_deals",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "deals",
  fields: {
    title: { type: "text", label: k("fields.title"), required: true, max: 200 },
    contact: {
      type: "relation",
      label: k("fields.contact"),
      required: true,
      target: CONTACT_SUBJECT,
      column: "contact_id",
    },
    stage: {
      type: "relation",
      label: k("fields.stage"),
      required: true,
      target: STAGE_SUBJECT,
      column: "stage_id",
      // A new deal starts in the pipeline's first stage (C07).
      initial: "$first",
    },
    expected_value: {
      type: "money",
      label: k("fields.expected_value"),
      currency: "EUR",
      min: 0,
      max: 99_999_999_999,
    },
    expected_close: { type: "date", label: k("fields.expected_close") },
    owner: {
      type: "relation",
      label: k("fields.owner"),
      target: "core.user",
      column: "owner_id",
      initial: "$me",
    },
    probability: { type: "percent", label: k("fields.probability"), scale: 0, min: 0, max: 100 },
    lost_reason: {
      type: "longtext",
      label: k("fields.lost_reason"),
      help: k("help.lost_reason"),
      max: 500,
    },
  },
  list: {
    columns: ["title", "contact", "stage", "expected_value", "expected_close", "owner"],
    defaultSort: { field: "expected_close", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.deal"),
        rows: [
          ["title"],
          ["contact", "stage"],
          ["expected_value", "probability"],
          ["expected_close", "owner"],
        ],
      },
      { title: k("sections.outcome"), rows: [["lost_reason"]] },
    ],
  },
  search: ["title"],
  filters: ["contact", "stage", "owner", "expected_close", "expected_value"],
  titleField: "title",
  softDelete: true,
  permissions: { manager: "delete", sales: "write", readonly: "read" },
  recordPath: "/crm/deals",
  paletteSearch: true,
  constraintMessages: {
    crm_deals_lost_reason: { messageKey: "crm.errors.lostReason", field: "lost_reason" },
    crm_deals_stage_inactive: { messageKey: "crm.errors.stageInactive", field: "stage" },
    crm_deals_contact_inactive: { messageKey: "crm.errors.contactInactive", field: "contact" },
    crm_deals_owner_invalid: { messageKey: "crm.errors.ownerInvalid", field: "owner" },
  },
});
