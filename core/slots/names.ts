// Typed UI slot names (DIRECTRICES 1.5). A misspelled slot name fails typecheck; model slot
// names are also checked at runtime, since `${string}` accepts any text.

export const coreSlotNames = [
  "app.menu",
  "app.topbar",
  "dashboard.widgets",
  "settings.sections",
] as const;

export type CoreSlotName = (typeof coreSlotNames)[number];

/** Slots per model, e.g. `record.crm.contact.actions` (the model's subject in the middle). */
export type ModelSlotName =
  | `record.${string}.actions`
  | `record.${string}.tabs`
  | `list.${string}.columns`
  | `form.${string}.fields`;

export type SlotName = CoreSlotName | ModelSlotName;

// The middle part is a subject: `<module>.<model>` or a single name (core/models/subject).
const subject = String.raw`[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?`;
const modelSlotPattern = new RegExp(
  String.raw`^(?:record\.${subject}\.(?:actions|tabs)|list\.${subject}\.columns|form\.${subject}\.fields)$`,
);

export function isSlotName(name: string): name is SlotName {
  return (coreSlotNames as readonly string[]).includes(name) || modelSlotPattern.test(name);
}
