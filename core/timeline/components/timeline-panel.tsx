"use client";

// The record's timeline panel (DIRECTRICES 5.5, 12; docs/design.md 11.3, 12, 13.1–13.4): the
// filter (All / Notes / Changes), the note composer with @mentions, entries newest first, 30 at a
// time with "Load more". Writing, editing or deleting a note is one operation: a toast offers
// "Undo" for 10 s (the undo preview, never silent); deleting asks first. Loading, empty (both
// variants) and error states.
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { toast } from "@/core/ui/toast";
import {
  UndoDialog,
  type ApplyUndoAction,
  type PreviewUndoAction,
} from "@/core/views/record/undo-dialog";

import {
  timelineFilters,
  type MentionOption,
  type NoteActionState,
  type NoteInput,
  type TimelineEntryView,
  type TimelineFilter,
  type TimelineLoadState,
  type TimelinePageView,
} from "../types";

import { NoteComposer, type SearchMentionsAction } from "./note-composer";
import { TimelineEntry } from "./timeline-entry";

/** Server actions the page hands to the panel (core never imports app code). */
export interface TimelineActions {
  readonly load: (input: {
    subject: string;
    recordId: string;
    filter: TimelineFilter;
    cursor: string | null;
  }) => Promise<TimelineLoadState>;
  readonly searchMentions: SearchMentionsAction;
  readonly createNote: (input: NoteInput) => Promise<NoteActionState>;
  readonly updateNote: (
    noteId: string,
    input: { body: string; mentions: readonly MentionOption[] },
  ) => Promise<NoteActionState>;
  readonly deleteNote: (noteId: string) => Promise<NoteActionState>;
}

type Status = "ready" | "loading" | "error";

export function TimelinePanel({
  subject,
  recordId,
  initial,
  initialError,
  canWrite,
  actions,
  previewUndo,
  applyUndo,
}: {
  subject: string;
  recordId: string;
  initial: TimelinePageView;
  /** The server could not read the first page: the error state, with "Try again". */
  initialError: string | null;
  /** The person may write notes here. */
  canWrite: boolean;
  actions: TimelineActions;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("timeline");
  const tc = useTranslations("common");
  const { offer, dialog } = useUndoToast(previewUndo, applyUndo);
  const [filter, setFilter] = React.useState<TimelineFilter>("all");
  const [page, setPage] = React.useState<TimelinePageView>(initial);
  const [status, setStatus] = React.useState<Status>(initialError ? "error" : "ready");
  const [error, setError] = React.useState<string | null>(initialError);
  const [loadingMore, startLoadingMore] = React.useTransition();
  const [editing, setEditing] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<TimelineEntryView | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [removing, startRemoving] = React.useTransition();
  const [undoOf, setUndoOf] = React.useState<string | null>(null);
  // The entry whose menu started the undo (docs/design.md 13.6: focus back to the trigger).
  const undoFrom = React.useRef<string | null>(null);
  const request = React.useRef(0);

  const reload = React.useCallback(
    async (wanted: TimelineFilter) => {
      const ticket = ++request.current;
      setStatus("loading");
      const result = await actions
        .load({ subject, recordId, filter: wanted, cursor: null })
        .catch(() => null);
      // An older answer never replaces a newer one.
      if (ticket !== request.current) return;
      if (!result || result.status === "error") {
        setStatus("error");
        setError(result?.message ?? t("error"));
        return;
      }
      setPage({ entries: result.entries, nextCursor: result.nextCursor });
      setStatus("ready");
    },
    [actions, subject, recordId, t],
  );

  // The server rendered a new first page (after a form save, an undo): show it, with all entries.
  const [shown, setShown] = React.useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setFilter("all");
    setPage(initial);
    setStatus("ready");
  }

  function choose(next: TimelineFilter) {
    if (next === filter) return;
    setFilter(next);
    void reload(next);
  }

  function loadMore() {
    const cursor = page.nextCursor;
    if (!cursor) return;
    startLoadingMore(async () => {
      const result = await actions.load({ subject, recordId, filter, cursor }).catch(() => null);
      if (!result || result.status === "error") {
        toast.add({
          title: result?.message ?? t("error"),
          type: "error",
          priority: "high",
          timeout: 0,
        });
        return;
      }
      setPage((current) => ({
        entries: [...current.entries, ...result.entries],
        nextCursor: result.nextCursor,
      }));
    });
  }

  function done(result: NoteActionState): string | null {
    if (result.status === "error") return result.message;
    if (result.operationId) offer(result.message, result.operationId);
    else toast.add({ title: result.message, type: "info" });
    void reload(filter);
    return null;
  }

  function remove() {
    const note = deleting?.note;
    if (!note) return;
    startRemoving(async () => {
      setDeleteError(null);
      const result = await actions.deleteNote(note.id);
      if (result.status === "error") {
        setDeleteError(result.message);
        return;
      }
      setDeleting(null);
      done(result);
    });
  }

  const entries = page.entries;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <div
        role="group"
        aria-label={t("filters.label")}
        className="inline-flex self-start rounded-md border border-border bg-muted p-0.5"
      >
        {timelineFilters.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => choose(value)}
            className="min-h-10 rounded-sm px-3 text-sm font-medium text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs md:min-h-8"
          >
            {t(`filters.${value}`)}
          </button>
        ))}
      </div>
      {canWrite ? (
        <NoteComposer
          id={`note-new-${recordId}`}
          subject={subject}
          recordId={recordId}
          searchMentions={actions.searchMentions}
          submitLabel={t("composer.submit")}
          onSubmit={async (body, mentions) =>
            done(await actions.createNote({ subject, recordId, body, mentions }))
          }
        />
      ) : null}
      <div aria-live="polite" aria-busy={status === "loading" || undefined}>
        {status === "loading" ? (
          <p className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {t("loading")}
          </p>
        ) : status === "error" ? (
          <Alert variant="danger" className="flex flex-col items-start gap-2">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void reload(filter)}>
              {t("retry")}
            </Button>
          </Alert>
        ) : entries.length === 0 ? (
          filter === "all" ? (
            <div className="flex flex-col gap-1 py-6 text-center">
              <p className="text-sm font-semibold">{t("empty.title")}</p>
              <p className="text-sm text-muted-foreground">{t("empty.text")}</p>
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t(`emptyFiltered.${filter}`)}
            </p>
          )
        ) : (
          <ol className="flex flex-col divide-y divide-border">
            {entries.map((entry) =>
              editing === entry.key && entry.note?.canEdit ? (
                <li key={entry.key} id={`note-${entry.note.id}`} className="py-3">
                  <NoteComposer
                    id={`note-edit-${entry.note.id}`}
                    subject={subject}
                    recordId={recordId}
                    searchMentions={actions.searchMentions}
                    initialBody={entry.note.body ?? ""}
                    initialMentions={entry.note.mentions ?? []}
                    submitLabel={t("composer.save")}
                    autoFocus
                    onCancel={() => setEditing(null)}
                    onSubmit={async (body, mentions) => {
                      const failure = done(
                        await actions.updateNote(entry.note?.id ?? "", { body, mentions }),
                      );
                      if (!failure) setEditing(null);
                      return failure;
                    }}
                  />
                </li>
              ) : (
                <TimelineEntry
                  key={entry.key}
                  entry={entry}
                  onUndo={(operationId, entryKey) => {
                    undoFrom.current = entryKey;
                    setUndoOf(operationId);
                  }}
                  onEdit={(target) => setEditing(target.key)}
                  onDelete={(target) => {
                    setDeleteError(null);
                    setDeleting(target);
                  }}
                />
              ),
            )}
          </ol>
        )}
      </div>
      {status === "ready" && page.nextCursor ? (
        <Button
          variant="outline"
          className="self-center"
          onClick={loadMore}
          disabled={loadingMore}
          focusableWhenDisabled
          aria-busy={loadingMore || undefined}
        >
          {loadingMore ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {t("loadMore")}
        </Button>
      ) : null}
      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          <DialogTitle>{t("note.deleteTitle")}</DialogTitle>
          <DialogDescription>{t("note.deleteText")}</DialogDescription>
          {deleteError ? (
            <Alert variant="danger" role="alert">
              {deleteError}
            </Alert>
          ) : null}
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button variant="outline" autoFocus onClick={() => setDeleting(null)}>
              {t("note.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={remove}
              disabled={removing}
              focusableWhenDisabled
              aria-busy={removing || undefined}
            >
              {removing ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("note.deleteConfirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <UndoDialog
        operationId={undoOf}
        onClose={() => setUndoOf(null)}
        previewUndo={previewUndo}
        applyUndo={applyUndo}
        returnFocus={() => {
          // The menu's trigger of that entry, or the entry itself, or (gone) the panel decides.
          const key = undoFrom.current;
          if (!key) return null;
          const entry = document.querySelector<HTMLElement>(
            `[data-entry-key="${CSS.escape(key)}"]`,
          );
          return entry?.querySelector<HTMLElement>("[data-entry-menu]") ?? entry ?? null;
        }}
      />
      {dialog}
    </div>
  );
}
