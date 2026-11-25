// crm.stage: the configurable pipeline stages (SPEC: Nuevo, Calificado, Propuesta, Ganado,
// Perdido, seeded by the module's migration). A stage is open, won or lost: deals in a lost
// stage need a lost reason, and moving a deal into a won stage emits `crm.deal.won`. Managed in
// Settings > Pipeline stages by people with write on the model and the capability
// `crm_pipeline` (both checked by RLS); everyone who works with deals reads them.
import { statusTones } from "@/core/fields/types";
import { defineModel } from "@/core/models/define";

const k = (key: string) => `crm.stage.${key}`;

export const STAGE_SUBJECT = "crm.stage";

export const stageKinds = ["open", "won", "lost"] as const;
export type StageKind = (typeof stageKinds)[number];

export function isStageKind(value: unknown): value is StageKind {
  return typeof value === "string" && (stageKinds as readonly string[]).includes(value);
}

/** The catalog key of a palette's name (keys have no hyphen: `partially-delivered`). */
const colorKey = (tone: string) =>
  tone.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());

export const stageModel = defineModel({
  subject: STAGE_SUBJECT,
  table: "app.crm_stages",
  label: { singular: k("singular"), plural: k("plural") },
  plural: "stages",
  fields: {
    name: { type: "text", label: k("fields.name"), required: true, max: 60 },
    position: {
      type: "number",
      label: k("fields.position"),
      help: k("help.position"),
      required: true,
      precision: 3,
      scale: 0,
      min: 0,
      max: 999,
    },
    kind: {
      type: "choice",
      label: k("fields.kind"),
      help: k("help.kind"),
      required: true,
      options: [
        { value: "open", label: k("kinds.open"), tone: "sent" },
        { value: "won", label: k("kinds.won"), tone: "paid" },
        { value: "lost", label: k("kinds.lost"), tone: "cancelled" },
      ],
    },
    // One of the status palettes of docs/design.md 6.4 (the kanban's column colour, 3b).
    color: {
      type: "choice",
      label: k("fields.color"),
      required: true,
      options: statusTones.map((tone) => ({
        value: tone,
        label: k(`colors.${colorKey(tone)}`),
        tone,
      })),
    },
  },
  list: {
    columns: ["position", "name", "kind", "color"],
    defaultSort: { field: "position", direction: "asc" },
  },
  form: {
    sections: [
      {
        title: k("sections.stage"),
        rows: [
          ["name", "position"],
          ["kind", "color"],
        ],
      },
    ],
  },
  search: ["name"],
  filters: ["kind"],
  titleField: "name",
  statusField: "kind",
  softDelete: true,
  permissions: { manager: "delete", sales: "read", readonly: "read" },
  recordPath: "/settings/crm-stages",
  constraintMessages: {
    crm_stages_in_use: { messageKey: "crm.errors.stageInUse" },
  },
});
