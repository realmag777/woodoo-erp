// crm.activity: tasks, reminders, calls and meetings with a due date and time (an instant,
// stored in UTC, DIRECTRICES 3.2) and the person they are assigned to, on a contact and/or a
// deal. An activity of a deal is also on the deal's contact (the database fills it in), so the
// contact card lists every activity of its deals.
import { defineModel } from "@/core/models/define";

import { CONTACT_SUBJECT } from "./contact";
import { DEAL_SUBJECT } from "./deal";

const k = (key: string) => `crm.activity.${key}`;

export const ACTIVITY_SUBJECT = "crm.activity";

export const activityModel = defineModel({
  subject: ACTIVITY_SUBJECT,
  table: "app.crm_activities",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "activities",
  fields: {
    kind: {
      type: "choice",
      label: k("fields.kind"),
      required: true,
      options: [
        { value: "task", label: k("kinds.task") },
        { value: "reminder", label: k("kinds.reminder") },
        { value: "call", label: k("kinds.call") },
        { value: "meeting", label: k("kinds.meeting") },
      ],
    },
    title: { type: "text", label: k("fields.title"), required: true, max: 200 },
    due_at: { type: "datetime", label: k("fields.due_at"), required: true },
    assigned_to: {
      type: "relation",
      label: k("fields.assigned_to"),
      required: true,
      target: "core.user",
      // Whoever plans it does it, unless they choose someone else (J14).
      initial: "$me",
    },
    done: { type: "boolean", label: k("fields.done") },
    contact: {
      type: "relation",
      label: k("fields.contact"),
      target: CONTACT_SUBJECT,
      column: "contact_id",
    },
    deal: {
      type: "relation",
      label: k("fields.deal"),
      help: k("help.deal"),
      target: DEAL_SUBJECT,
      column: "deal_id",
      // Only the chosen contact's deals (C08).
      narrowBy: { field: "contact", target: "contact" },
    },
    notes: { type: "longtext", label: k("fields.notes"), max: 5000 },
  },
  list: {
    columns: ["title", "kind", "due_at", "assigned_to", "contact", "done"],
    defaultSort: { field: "due_at", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.activity"),
        rows: [["kind", "title"], ["due_at", "assigned_to"], ["done"], ["notes"]],
      },
      { title: k("sections.related"), rows: [["contact", "deal"]] },
    ],
  },
  search: ["title"],
  filters: ["kind", "due_at", "assigned_to", "contact", "deal", "done"],
  titleField: "title",
  softDelete: true,
  permissions: { manager: "delete", sales: "write", readonly: "read" },
  recordPath: "/crm/activities",
  constraintMessages: {
    crm_activities_deal_inactive: { messageKey: "crm.errors.dealInactive", field: "deal" },
    crm_activities_contact_inactive: { messageKey: "crm.errors.contactInactive", field: "contact" },
    // The deal belongs to another customer (round 2, C top1).
    crm_activities_deal_contact: { messageKey: "crm.errors.dealOtherContact", field: "deal" },
    crm_activities_assignee_invalid: {
      messageKey: "crm.errors.assigneeInvalid",
      field: "assigned_to",
    },
  },
});
