// The logic behind the timeline's and the bell's server actions (DIRECTRICES 2.4, 2.5, 14.3): input
// checked with Zod, the work done as the signed-in person through the services (which check
// permissions again, RLS underneath), results as localized states — never a stack trace or SQL.
// The app wraps each in a server action that authenticates and refuses cross-origin calls.
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import { errorText } from "../views/record-actions";
import type { ViewContext } from "../views/format";

import {
  NOTE_MAX_LENGTH,
  type MentionSearchState,
  type NoteActionState,
  type NotificationsList,
  type NotificationsSummary,
  type OpenNotificationResult,
  type TimelineLoadState,
} from "./types";
import { timelinePageView } from "./view";

export type RateLimit = (bucket: string, max: number, windowSeconds: number) => Promise<boolean>;

/** Mention searches per person: typing is debounced, scripts are not. */
export const mentionSearchLimit = { max: 60, windowSeconds: 60 } as const;
/**
 * Unread counts per person: a poll a minute per open tab plus one on every full page load —
 * generous for a person moving fast through pages, tight for scripts.
 */
export const notificationCountLimit = { max: 120, windowSeconds: 60 } as const;
/** Lists per person: one per opening of the bell. */
export const notificationListLimit = { max: 60, windowSeconds: 60 } as const;

const loadSchema = z.strictObject({
  subject: z.string().min(1).max(64),
  recordId: z.uuid(),
  filter: z.enum(["all", "notes", "changes"]).optional(),
  cursor: z.string().max(200).nullable().optional(),
});

const searchSchema = z.strictObject({
  subject: z.string().min(1).max(64),
  recordId: z.uuid(),
  query: z.string().max(80),
});

const log = logger.child({ area: "timeline" });

/** A note refusal in words: the field issue's own message (with its limits), else the error's. */
function noteErrorText(error: unknown, context: ViewContext): string {
  if (error instanceof RecordError && error.code === "invalid" && error.issues.length > 0) {
    const issue = error.issues[0];
    if (issue) {
      const params = Object.fromEntries(
        Object.entries(issue.params ?? {}).map(([name, value]) => [
          name,
          typeof value === "number" ? context.formatters.number(value) : String(value),
        ]),
      );
      if (issue.messageKey === "timeline.errors.bodyLength" && !("max" in params)) {
        params.max = context.formatters.number(NOTE_MAX_LENGTH);
      }
      return context.t(issue.messageKey, params);
    }
  }
  return errorText(error, context);
}

/** One page of a record's timeline (first page, another filter, or "Load more"). */
export async function loadTimeline(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<TimelineLoadState> {
  const parsed = loadSchema.safeParse(input);
  if (!parsed.success) return { status: "error", message: context.t("timeline.error") };
  try {
    const page = await timelinePageView(engine, actor, parsed.data, context);
    return { status: "ok", ...page };
  } catch (error) {
    // Refusals (not found, no access) are expected; anything else is logged by id only.
    if (!(error instanceof RecordError) && !(error instanceof PermissionError)) {
      log.error("timeline load failed", { error });
    }
    return { status: "error", message: context.t("timeline.error") };
  }
}

/** People the author may mention on the record, matching what follows the "@". */
export async function searchMentions(
  engine: Engine,
  actor: Actor,
  input: unknown,
  rateLimit: RateLimit,
): Promise<MentionSearchState> {
  const parsed = searchSchema.safeParse(input);
  if (!parsed.success) return { status: "error" };
  const { max, windowSeconds } = mentionSearchLimit;
  if (!(await rateLimit(`mentions:search:${actor.kind}:${actor.userId}`, max, windowSeconds))) {
    return { status: "limited" };
  }
  try {
    const people = await engine.timeline.mentionable(
      actor,
      parsed.data.subject,
      parsed.data.recordId,
      parsed.data.query,
    );
    return { status: "ok", people };
  } catch {
    return { status: "error" };
  }
}

export async function createNote(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<NoteActionState> {
  try {
    const result = await engine.timeline.createNote(actor, input);
    return {
      status: "saved",
      message: context.t("timeline.note.added"),
      operationId: result.operationId,
    };
  } catch (error) {
    return { status: "error", message: noteErrorText(error, context) };
  }
}

export async function updateNote(
  engine: Engine,
  actor: Actor,
  noteId: unknown,
  input: unknown,
  context: ViewContext,
): Promise<NoteActionState> {
  try {
    const result = await engine.timeline.updateNote(actor, noteId, input);
    return {
      status: "saved",
      message: context.t(result.operationId ? "timeline.note.saved" : "timeline.note.unchanged"),
      operationId: result.operationId,
    };
  } catch (error) {
    return { status: "error", message: noteErrorText(error, context) };
  }
}

export async function deleteNote(
  engine: Engine,
  actor: Actor,
  noteId: unknown,
  context: ViewContext,
): Promise<NoteActionState> {
  try {
    const result = await engine.timeline.deleteNote(actor, noteId);
    return {
      status: "saved",
      message: context.t("timeline.note.deleted"),
      operationId: result.operationId,
    };
  } catch (error) {
    return { status: "error", message: noteErrorText(error, context) };
  }
}

// --- The bell ----------------------------------------------------------------------------------

export type { NotificationsList, NotificationsSummary };

function bellBucket(actor: Actor, what: "count" | "list"): string {
  return `notifications:${what}:${actor.kind}:${actor.userId}`;
}

/** The unread count (the bell polls it every 60 s while the tab is visible), rate limited. */
export async function notificationsSummary(
  engine: Engine,
  actor: Actor,
  rateLimit: RateLimit,
): Promise<NotificationsSummary> {
  const { max, windowSeconds } = notificationCountLimit;
  if (!(await rateLimit(bellBucket(actor, "count"), max, windowSeconds))) {
    return { status: "limited" };
  }
  try {
    return { status: "ok", unread: await engine.notifications.unreadCount(actor) };
  } catch (error) {
    log.error("notifications count failed", { error });
    return { status: "error" };
  }
}

/** The bell's list (with the count), rate limited on its own. */
export async function notificationsList(
  engine: Engine,
  actor: Actor,
  rateLimit: RateLimit,
): Promise<NotificationsList> {
  const { max, windowSeconds } = notificationListLimit;
  if (!(await rateLimit(bellBucket(actor, "list"), max, windowSeconds))) {
    return { status: "limited" };
  }
  try {
    const [items, unread] = await Promise.all([
      engine.notifications.list(actor),
      engine.notifications.unreadCount(actor),
    ]);
    return { status: "ok", items, unread };
  } catch (error) {
    log.error("notifications list failed", { error });
    return { status: "error" };
  }
}

export async function markNotificationsRead(
  engine: Engine,
  actor: Actor,
  ids: unknown,
): Promise<{ readonly status: "ok" | "error"; readonly marked: number }> {
  try {
    return { status: "ok", marked: await engine.notifications.markRead(actor, ids) };
  } catch (error) {
    log.error("notifications mark failed", { error });
    return { status: "error", marked: 0 };
  }
}

export async function openNotification(
  engine: Engine,
  actor: Actor,
  id: unknown,
): Promise<OpenNotificationResult> {
  try {
    return await engine.notifications.open(actor, id);
  } catch (error) {
    log.error("notification open failed", { error });
    return { status: "refused" };
  }
}
