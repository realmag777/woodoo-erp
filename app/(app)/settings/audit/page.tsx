// Audit log (docs/design.md 11.8, DIRECTRICES 3.4, 3.6): every write of every actor, with filters,
// CSV export, the before → after of one entry and "Undo operation". Needs the `audit` capability
// (admin and manager by default; never an access key); everyone else gets the permission-denied
// state and no data — an entry's URL included (IDOR). RLS then gives only entries of models the
// person may read.
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";

import { AuditList } from "@/core/audit/components/audit-list";
import { parseEntryId } from "@/core/audit/query";
import { canReadAudit } from "@/core/audit/service";
import { auditEntryView, auditListView } from "@/core/audit/view";
import { requireUser } from "@/core/auth/session";
import { DENSITY_COOKIE, parseDensity } from "@/core/preferences/density";
import { SectionDenied } from "@/core/settings/components/section-header";
import { viewContext } from "@/core/views/format";
import { toSearchParams } from "@/core/views/list/list-view";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction } from "@/app/_server/record-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("settings.sections.audit.title") };
}

export default async function AuditPage({ searchParams }: PageProps<"/settings/audit">) {
  const [{ actor }, engine, context, params, store] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
    searchParams,
    cookies(),
  ]);
  const { t } = context;
  if (!(await canReadAudit(actor))) {
    return (
      <SectionDenied
        title={t("settings.sections.audit.title")}
        deniedTitle={t("views.denied.title")}
        deniedText={t("views.denied.text")}
      />
    );
  }
  const search = toSearchParams(params);
  const requested = search.has("entry");
  const entryId = parseEntryId(search.get("entry"));
  search.delete("entry");
  const [view, entry] = await Promise.all([
    auditListView(engine, actor, search, context),
    entryId ? auditEntryView(engine, actor, entryId, context) : Promise.resolve(null),
  ]);
  return (
    <AuditList
      view={view}
      entry={requested ? entry : undefined}
      density={parseDensity(store.get(DENSITY_COOKIE)?.value)}
      context={context}
      previewUndo={previewUndoAction}
      applyUndo={applyUndoAction}
    />
  );
}
