"use server";

// Server actions of the record timeline, notes and the notifications bell (DIRECTRICES 2.4, 12,
// 14.3). Each authenticates (requireUser), refuses cross-origin requests, then runs the core
// logic as the signed-in person; the services check permissions again and RLS applies below.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { rateLimit } from "@/core/rate-limit";
import {
  createNote,
  deleteNote,
  loadTimeline,
  markNotificationsRead,
  notificationsList,
  notificationsSummary,
  openNotification,
  searchMentions,
  updateNote,
  type NotificationsList,
  type NotificationsSummary,
} from "@/core/timeline/actions";
import type {
  MentionSearchState,
  NoteActionState,
  OpenNotificationResult,
  TimelineLoadState,
} from "@/core/timeline/types";
import { viewContext } from "@/core/views/format";

import { getEngine } from "./engine";

async function sameOrigin(): Promise<boolean> {
  return isSameOrigin(await headers());
}

export async function loadTimelineAction(input: unknown): Promise<TimelineLoadState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("timeline.error") };
  return loadTimeline(await getEngine(), actor, input, context);
}

export async function searchMentionsAction(input: unknown): Promise<MentionSearchState> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return { status: "error" };
  return searchMentions(await getEngine(), actor, input, rateLimit);
}

export async function createNoteAction(input: unknown): Promise<NoteActionState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return createNote(await getEngine(), actor, input, context);
}

export async function updateNoteAction(noteId: unknown, input: unknown): Promise<NoteActionState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return updateNote(await getEngine(), actor, noteId, input, context);
}

export async function deleteNoteAction(noteId: unknown): Promise<NoteActionState> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!(await sameOrigin())) return { status: "error", message: context.t("views.errors.generic") };
  return deleteNote(await getEngine(), actor, noteId, context);
}

export async function notificationsSummaryAction(): Promise<NotificationsSummary> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return { status: "error" };
  return notificationsSummary(await getEngine(), actor, rateLimit);
}

export async function notificationsListAction(): Promise<NotificationsList> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return { status: "error" };
  return notificationsList(await getEngine(), actor, rateLimit);
}

export async function markNotificationsReadAction(
  ids: unknown,
): Promise<{ readonly status: "ok" | "error"; readonly marked: number }> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return { status: "error", marked: 0 };
  return markNotificationsRead(await getEngine(), actor, ids);
}

export async function openNotificationAction(id: unknown): Promise<OpenNotificationResult> {
  const { actor } = await requireUser();
  if (!(await sameOrigin())) return { status: "refused" };
  return openNotification(await getEngine(), actor, id);
}
