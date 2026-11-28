// The core's Settings sections (DIRECTRICES 1.5, docs/design.md 11.8): entries of the slot
// `settings.sections`, so the Settings navigation is built from the slot and modules add their
// own sections the same way. Each entry carries the permission that shows it; the page behind it
// checks again. Components load on first render, so the engine stays free of React.
import type { CoreMessageKey } from "../i18n/keys";
import type { Permission } from "../permissions/types";
import type { SlotRegistrar } from "../slots";

export const settingsIcons = [
  "user",
  "building",
  "languages",
  "percent",
  "hash",
  "users",
  "sliders",
  "blocks",
  "history",
  "key",
  "webhook",
] as const;
export type SettingsIcon = (typeof settingsIcons)[number];

export interface SettingsSection {
  readonly id: string;
  readonly href: string;
  /** Keys of the core catalog (typed: a missing key fails typecheck). */
  readonly label: CoreMessageKey;
  readonly description: CoreMessageKey;
  readonly icon: SettingsIcon;
  readonly priority: number;
  readonly permission?: Permission;
}

const settingsWrite: Permission = { subject: "settings", level: "write" };

export const coreSettingsSections: readonly SettingsSection[] = [
  {
    id: "profile",
    href: "/settings/profile",
    label: "settings.sections.profile.title",
    description: "settings.sections.profile.description",
    icon: "user",
    priority: 1,
  },
  {
    // Everyone manages their own MCP keys (DIRECTRICES 2.6); also in the user menu.
    id: "access-keys",
    href: "/settings/access-keys",
    label: "settings.sections.accessKeys.title",
    description: "settings.sections.accessKeys.description",
    icon: "key",
    priority: 5,
  },
  {
    id: "company",
    href: "/settings/company",
    label: "settings.sections.company.title",
    description: "settings.sections.company.description",
    icon: "building",
    priority: 10,
    permission: settingsWrite,
  },
  {
    id: "languages",
    href: "/settings/languages",
    label: "settings.sections.languages.title",
    description: "settings.sections.languages.description",
    icon: "languages",
    priority: 20,
    permission: settingsWrite,
  },
  {
    id: "taxes",
    href: "/settings/taxes",
    label: "settings.sections.taxes.title",
    description: "settings.sections.taxes.description",
    icon: "percent",
    priority: 30,
    permission: settingsWrite,
  },
  {
    id: "invoice-series",
    href: "/settings/invoice-series",
    label: "settings.sections.invoiceSeries.title",
    description: "settings.sections.invoiceSeries.description",
    icon: "hash",
    priority: 40,
    permission: settingsWrite,
  },
  {
    id: "users",
    href: "/settings/users",
    label: "settings.sections.users.title",
    description: "settings.sections.users.description",
    icon: "users",
    priority: 50,
    permission: { subject: "core.user", level: "read" },
  },
  {
    id: "custom-fields",
    href: "/settings/custom-fields",
    label: "settings.sections.customFields.title",
    description: "settings.sections.customFields.description",
    icon: "sliders",
    priority: 60,
    permission: { subject: "custom_fields", level: "write" },
  },
  {
    id: "modules",
    href: "/settings/modules",
    label: "settings.sections.modules.title",
    description: "settings.sections.modules.description",
    icon: "blocks",
    priority: 70,
    permission: { subject: "modules", level: "write" },
  },
  {
    // Outgoing webhooks (DIRECTRICES 10.5): admins in person, never a key.
    id: "webhooks",
    href: "/settings/webhooks",
    label: "settings.sections.webhooks.title",
    description: "settings.sections.webhooks.description",
    icon: "webhook",
    priority: 75,
    permission: settingsWrite,
  },
  {
    id: "audit",
    href: "/settings/audit",
    label: "settings.sections.audit.title",
    description: "settings.sections.audit.description",
    icon: "history",
    priority: 80,
    // People only: app.can never gives `audit` to an access key (DIRECTRICES 2.6).
    permission: { subject: "audit", level: "write" },
  },
];

/** Registers the core's sections as the core (the slot registry's own registrar). */
export function registerCoreSettingsSections(slots: SlotRegistrar): void {
  for (const section of coreSettingsSections) {
    slots.registerSlot(
      "settings.sections",
      {
        lazy: async () => ({
          default: (await import("./components/section-entry")).sectionEntry(section),
        }),
      },
      {
        priority: section.priority,
        i18nKeys: [section.label, section.description],
        ...(section.permission ? { permission: section.permission } : {}),
      },
    );
  }
}
