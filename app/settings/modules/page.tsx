// Modules (docs/design.md 11.8): the module manager arrives in stage 2.6b. Until then the
// section exists in the navigation (the `modules` capability) and shows the installed modules'
// empty state; everyone else gets the permission-denied state.
import { Blocks } from "lucide-react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { hasCapability } from "@/core/permissions/can";
import { SectionDenied, SectionHeader } from "@/core/settings/components/section-header";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.modules.title") };
}

export default async function ModulesPage() {
  const [{ actor }, t] = await Promise.all([requireUser(), getTranslations()]);
  const title = t("settings.sections.modules.title");
  if (!(await hasCapability(actor, "modules"))) {
    return (
      <SectionDenied
        title={title}
        deniedTitle={t("views.denied.title")}
        deniedText={t("views.denied.text")}
      />
    );
  }
  return (
    <section className="flex max-w-[720px] flex-col gap-4">
      <SectionHeader title={title} description={t("settings.modules.description")} />
      <div
        role="status"
        className="mx-auto flex w-full max-w-[400px] flex-col items-center gap-2 px-4 py-12 text-center"
      >
        <Blocks aria-hidden="true" className="size-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{t("settings.modules.pendingTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("settings.modules.pendingText")}</p>
      </div>
    </section>
  );
}
