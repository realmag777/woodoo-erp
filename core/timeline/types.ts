// Shapes and limits of the record timeline, notes and mentions (DIRECTRICES 12; docs/design.md
// 11.3), shared by the server and the browser: plain data only.

/** Permission and audit subject of notes (app.core_notes). Not a model: no list, no form. */
export const NOTE_SUBJECT = "core.note";

/** A note's text: plain text, at most this many characters (the database checks it too). */
export const NOTE_MAX_LENGTH = 5000;

/** People mentioned in one note (the database checks it too). */
export const MENTIONS_MAX = 20;

/** The author edits or deletes a note within this time of writing it (the database enforces it). */
export const NOTE_EDIT_WINDOW_MS = 15 * 60 * 1000;

/** Entries per timeline page (docs/design.md 11.3: load 30, then "Load more"). */
export const TIMELINE_PAGE_SIZE = 30;

export const timelineFilters = ["all", "notes", "changes"] as const;
export type TimelineFilter = (typeof timelineFilters)[number];

export type TimelineActorType = "human" | "agent" | "integration" | "system";

/** A piece of a note's text as the browser renders it: never HTML. */
export type NoteSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "link"; readonly text: string; readonly href: string }
  | { readonly kind: "mention"; readonly text: string; readonly userId: string };

/** One field of a change: label, before → after, formatted in the active language. */
export interface TimelineChangeLine {
  readonly label: string;
  readonly before: string;
  readonly after: string;
}

export interface TimelineNoteView {
  readonly id: string;
  readonly segments: readonly NoteSegment[];
  /** Changed after it was written. */
  readonly edited: boolean;
  /** The raw text and its mentions, for the edit form (only when `canEdit`). */
  readonly body?: string;
  readonly mentions?: readonly MentionOption[];
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  /** Until when the author may edit or delete it (ISO), when that is what allows it. */
  readonly editableUntil?: string;
}

/** One entry of a record's timeline, ready for the browser. */
export interface TimelineEntryView {
  /** Unique and sortable inside its time: `a:<audit id>`, `n:<note id>`, `m:<module entry id>`. */
  readonly key: string;
  readonly kind: "change" | "note" | "module";
  /** UTC instant, ISO 8601 with microseconds. */
  readonly at: string;
  /** The exact time in the active language and the company time zone (tooltip). */
  readonly exact: string;
  readonly actorType: TimelineActorType;
  /** A person's name; a key with its owner; "System"; empty for a module entry. */
  readonly actor: string;
  /** What happened, in words. */
  readonly summary: string;
  readonly changes: readonly TimelineChangeLine[];
  readonly note?: TimelineNoteView;
  /** The operation the entry's menu may offer to undo (preview → confirm), or null. */
  readonly undoOperationId: string | null;
}

export interface TimelinePageView {
  readonly entries: readonly TimelineEntryView[];
  /** Pass back to load the next (older) page; null at the end. */
  readonly nextCursor: string | null;
}

export type TimelineLoadState =
  | ({ readonly status: "ok" } & TimelinePageView)
  | { readonly status: "error"; readonly message: string };

/** Someone who may be mentioned: id and display name only. */
export interface MentionOption {
  readonly id: string;
  readonly name: string;
}

export type MentionSearchState =
  | { readonly status: "ok"; readonly people: readonly MentionOption[] }
  | { readonly status: "limited" | "error" };

/** Result of writing, editing or deleting a note. */
export type NoteActionState =
  | { readonly status: "saved"; readonly message: string; readonly operationId: string | null }
  | { readonly status: "error"; readonly message: string };

/** What the browser sends to write or edit a note. */
export interface NoteInput {
  readonly subject: string;
  readonly recordId: string;
  readonly body: string;
  /** The people picked in the composer, with the name inserted into the text. */
  readonly mentions: readonly MentionOption[];
}

// --- The bell (results of its server actions) ---------------------------------------------

/** One notification as the bell shows it. */
export interface NotificationRow {
  readonly id: string;
  readonly subject: string;
  readonly recordId: string;
  readonly noteId: string;
  readonly actorName: string | null;
  /** The note's text, only while its record is readable. */
  readonly excerpt: string | null;
  readonly readable: boolean;
  /** The record's title, only while readable. */
  readonly title: string | null;
  /** Where opening it leads, only while readable. */
  readonly href: string | null;
  readonly createdAt: string;
  readonly read: boolean;
}

export type OpenNotificationResult =
  { readonly status: "ok"; readonly href: string } | { readonly status: "refused" };

export type NotificationsSummary =
  { readonly status: "ok"; readonly unread: number } | { readonly status: "limited" | "error" };

export type NotificationsList =
  | { readonly status: "ok"; readonly items: readonly NotificationRow[]; readonly unread: number }
  | { readonly status: "limited" | "error" };
