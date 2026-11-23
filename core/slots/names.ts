// Typed UI slot names (DIRECTRICES 1.5). A misspelled slot name fails typecheck; model slot
// names are also checked at runtime, since `${string}` accepts any text.

export const coreSlotNames = [
  "app.menu",
  "app.topbar",
  "dashboard.widgets",
  "settings.sections",
] as const;

export type CoreSlotName = (typeof coreSlotNames)[number];

/** Slots per model, e.g. `record.contacts.actions`. */
export type ModelSlotName =
  | `record.${string}.actions`
  | `record.${string}.tabs`
  | `list.${string}.columns`
  | `form.${string}.fields`;

export type SlotName = CoreSlotName | ModelSlotName;

// Model ids follow the module id format (lowercase, digits, underscore).
const modelSlotPattern =
  /^(?:record\.[a-z][a-z0-9_]*\.(?:actions|tabs)|list\.[a-z][a-z0-9_]*\.columns|form\.[a-z][a-z0-9_]*\.fields)$/;

export function isSlotName(name: string): name is SlotName {
  return (coreSlotNames as readonly string[]).includes(name) || modelSlotPattern.test(name);
}
