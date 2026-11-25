// Modules (DIRECTRICES 1.7, docs/design.md 11.8): the module manager — the installed modules from
// the registry with their dependencies, dependents and an enabled switch; each change is one
// operation with "Undo". Needs the `modules` capability and write on core.module_state; everyone
// else gets the permission-denied state and no data. No module installed: the empty state.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { ModuleManager } from "@/core/modules/components/module-manager";
import { canManageModules, listModules } from "@/core/modules/manager";
import { SectionDenied, SectionHeader } from "@/core/settings/components/section-header";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction } from "@/app/_server/record-actions";
import { setModuleEnabledAction } from "@/app/_server/module-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.modules.title") };
}

export default async function ModulesPage() {
  const [{ actor }, engine, t] = await Promise.all([requireUser(), getEngine(), getTranslations()]);
  const title = t("settings.sections.modules.title");
  if (!(await canManageModules(actor))) {
    return (
      <SectionDenied
        title={title}
        deniedTitle={t("views.denied.title")}
        deniedText={t("views.denied.text")}
      />
    );
  }
  const modules = (await listModules(engine, actor)).map((module) => ({
    ...module,
    // A module's name is a key of its own catalog; until it is there, its id.
    name: t.has(module.name as never) ? t(module.name as never) : module.id,
  }));
  return (
    <section className="flex max-w-[720px] flex-col gap-4">
      <SectionHeader title={title} description={t("settings.modules.description")} />
      <ModuleManager
        modules={modules}
        toggle={setModuleEnabledAction}
        previewUndo={previewUndoAction}
        applyUndo={applyUndoAction}
      />
    </section>
  );
}
