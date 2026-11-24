// One user (core.user, docs/design.md 11.3, 11.4): the generic record page with its form. The
// `list` param carries the list's filters back (only list params are kept).
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/core/auth/session";
import { listInputFromSearchParams, searchParamsOf } from "@/core/data/query";
import { viewContext } from "@/core/views/format";
import { RecordView } from "@/core/views/record/record-view";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction, saveRecordAction } from "@/app/_server/record-actions";

export const instant = false;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("models.core_user.singular") };
}

/** The list's query string, rebuilt from list params only (nothing else passes through). */
function listQueryOf(raw: string | string[] | undefined): string | undefined {
  if (typeof raw !== "string" || raw.length > 2000) return undefined;
  const input = listInputFromSearchParams(new URLSearchParams(raw));
  const query = searchParamsOf({
    q: input.q,
    filters: (input.filters ?? []).map((f) => ({
      field: f.field,
      operator: f.operator,
      raw: f.values,
    })),
    sort: input.sort ?? null,
    page: input.page,
    pageSize: input.pageSize,
  }).toString();
  return query || undefined;
}

export default async function UserPage({
  params,
  searchParams,
}: PageProps<"/settings/users/[id]">) {
  const [{ actor }, engine, context, { id }, query] = await Promise.all([
    requireUser(),
    getEngine(),
    viewContext(),
    params,
    searchParams,
  ]);
  return (
    <RecordView
      engine={engine}
      actor={actor}
      subject="core.user"
      id={id}
      basePath="/settings/users"
      listQuery={listQueryOf(query.list)}
      context={context}
      save={saveRecordAction}
      previewUndo={previewUndoAction}
      applyUndo={applyUndoAction}
    />
  );
}
