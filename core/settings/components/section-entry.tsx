// One Settings section as a slot entry (docs/design.md 11.8): its label and description in the
// active language, rendered as a link of the side navigation ("nav") or of the section list of
// /settings ("list", the mobile entry point).
import { getTranslations } from "next-intl/server";

import type { SettingsSection } from "../sections";

import { SettingsNavLink } from "./nav-link";

export interface SectionEntryProps {
  readonly variant?: "nav" | "list";
}

export function sectionEntry(section: SettingsSection) {
  async function SettingsSectionEntry({ variant = "nav" }: SectionEntryProps) {
    const t = await getTranslations();
    return (
      <SettingsNavLink
        href={section.href}
        icon={section.icon}
        label={t(section.label)}
        description={t(section.description)}
        variant={variant}
      />
    );
  }
  return SettingsSectionEntry;
}
