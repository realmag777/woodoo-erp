// One user (core.user, docs/design.md 11.3, 11.4): the generic record page with its form. The
// `list` param carries the list's filters back (only list params are kept). Whoever administers
// users also gets the password reset e-mail, deactivate / reactivate (core/users), and the
// reminder that this right is admin-equivalent.
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { z } from "zod";

import { requireUser } from "@/core/auth/session";
import type { Actor } from "@/core/db";
import { listInputFromSearchParams, searchParamsOf } from "@/core/data/query";
import type { Engine } from "@/core/engine";
import { Alert } from "@/core/ui/alert";
import { UserAdminActions } from "@/core/users/components/user-admin-actions";
import { canManageUsers, USER_SUBJECT } from "@/core/users/service";
import { viewContext } from "@/core/views/format";
import { RecordView } from "@/core/views/record/record-view";

import { getEngine } from "@/app/_server/engine";
import { applyUndoAction, previewUndoAction, saveRecordAction } from "@/app/_server/record-actions";
import {
  createNoteAction,
  deleteNoteAction,
  loadTimelineAction,
  searchMentionsAction,
  updateNoteAction,
} from "@/app/_server/timeline-actions";
import { sendPasswordResetAction, setUserActiveAction } from "@/app/_server/users-actions";

export const instant = false;

const timelineActions = {
  load: loadTimelineAction,
  searchMentions: searchMentionsAction,
  createNote: createNoteAction,
  updateNote: updateNoteAction,
  deleteNote: deleteNoteAction,
};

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

/** Name and active flag of a user the actor administers, or null (no right, no such user). */
async function adminView(engine: Engine, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success || !(await canManageUsers(actor))) return null;
  const found = await engine.data.get(actor, USER_SUBJECT, id);
  if (!found) return null;
  return {
    name: String(found.record.values.display_name ?? ""),
    active: found.record.values.is_active === true,
  };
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
  const admin = await adminView(engine, actor, id);
  return (
    <RecordView
      engine={engine}
      actor={actor}
      subject={USER_SUBJECT}
      id={id}
      basePath="/settings/users"
      listQuery={listQueryOf(query.list)}
      context={context}
      save={saveRecordAction}
      previewUndo={previewUndoAction}
      applyUndo={applyUndoAction}
      actions={
        admin ? (
          <UserAdminActions
            userId={id}
            name={admin.name}
            active={admin.active}
            setActive={setUserActiveAction}
            sendReset={sendPasswordResetAction}
            previewUndo={previewUndoAction}
            applyUndo={applyUndoAction}
          />
        ) : null
      }
      notice={admin ? <Alert variant="warning">{context.t("users.adminNote")}</Alert> : null}
      timeline={timelineActions}
      tab={typeof query.tab === "string" ? query.tab : undefined}
    />
  );
}
