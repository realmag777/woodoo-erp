// The dashboard (docs/design.md 11.6): a greeting and the grid of the slot `dashboard.widgets` —
// 12 columns from 1024 px, 2 from 768 px, 1 below. Each widget streams on its own with its own
// skeleton and error state, so a failing widget never breaks the page. Widgets get the actor and
// the engine; with no widget at all (every module off, no rights) the grid shows its empty state.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { DashboardGrid } from "@/core/shell/components/dashboard-grid";
import { EmptyState } from "@/core/views/states";

import { getEngine } from "@/app/_server/engine";

// Reads the session per request: navigations here block by design.
export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("shell.menu.dashboard") };
}

export default async function DashboardPage() {
  const [{ user, actor }, engine, t] = await Promise.all([
    requireUser(),
    getEngine(),
    getTranslations(),
  ]);
  const widgets = await engine.modules.slots.getSlotEntries("dashboard.widgets", actor);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {t("auth.home.greeting", { name: user.displayName })}
        </h1>
        <p className="text-sm text-muted-foreground">{t("shell.dashboard.description")}</p>
      </header>
      <section aria-label={t("shell.dashboard.widgets")}>
        {widgets.length === 0 ? (
          <EmptyState
            title={t("shell.dashboard.emptyTitle")}
            text={t("shell.dashboard.emptyText")}
          />
        ) : (
          <DashboardGrid
            entries={widgets}
            props={{ actor, engine }}
            errorText={t("shell.dashboard.widgetError")}
            loadingLabel={t("common.loading")}
          />
        )}
      </section>
    </div>
  );
}
