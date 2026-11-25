// The crm module's Settings section (slot `settings.sections`, docs/design.md 11.8): the pipeline
// stages, a link in the Settings navigation ("nav") and in the section list of /settings ("list").
import { getTranslations } from "next-intl/server";

import { SettingsNavLink } from "@/core/settings/components/nav-link";

export default async function PipelineStagesEntry({
  variant = "nav",
}: {
  variant?: "nav" | "list";
}) {
  const t = await getTranslations();
  return (
    <SettingsNavLink
      href="/settings/crm-stages"
      icon="sliders"
      label={t("crm.settings.stages.title" as never)}
      description={t("crm.settings.stages.description" as never)}
      variant={variant}
    />
  );
}
