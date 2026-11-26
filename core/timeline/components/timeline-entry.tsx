"use client";

// One entry of a record's timeline (docs/design.md 11.3): the actor's initials, or the Bot icon for
// an agent, Plug for an integration, a cog for the system; the actor's name, relative time with
// the exact time on hover and focus; what happened; "field: before → after" per change; a note's
// text. The ⋯ menu offers "Undo operation" for a change (13.3) and Edit / Delete for a note.
import { Bot, Cog, MoreHorizontal, Plug, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { defaultTimeZone, intlLocales, isLocale } from "@/core/i18n/config";
import { initialsOf } from "@/core/shell/initials";
import { Button } from "@/core/ui/button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/core/ui/menu";

import type { TimelineEntryView } from "../types";

import { NoteBody } from "./note-body";
import { RelativeTime } from "./relative-time";

function ActorMark({ entry }: { entry: TimelineEntryView }) {
  const box =
    "flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold [&_svg]:size-4";
  if (entry.kind === "module") {
    return (
      <span aria-hidden="true" className={`${box} bg-muted text-muted-foreground`}>
        <Sparkles />
      </span>
    );
  }
  if (
    entry.actorType === "agent" ||
    entry.actorType === "integration" ||
    entry.actorType === "system"
  ) {
    const Icon = entry.actorType === "agent" ? Bot : entry.actorType === "integration" ? Plug : Cog;
    return (
      <span aria-hidden="true" className={`${box} bg-accent text-accent-foreground`}>
        <Icon />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={`${box} bg-primary text-primary-foreground`}>
      {initialsOf(entry.actor)}
    </span>
  );
}

/** "You can edit or delete it until 10:42" on one's own note, inside the 15-minute window. */
function EditHint({ until }: { until: string }) {
  const t = useTranslations("timeline");
  const locale = useLocale();
  const time = new Intl.DateTimeFormat(isLocale(locale) ? intlLocales[locale] : locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: defaultTimeZone,
  }).format(new Date(until));
  return <p className="text-xs text-muted-foreground">{t("note.editHint", { time })}</p>;
}

export function TimelineEntry({
  entry,
  onUndo,
  onEdit,
  onDelete,
}: {
  entry: TimelineEntryView;
  /** The entry whose menu started the undo comes along, so the focus can return to it. */
  onUndo: (operationId: string, entryKey: string) => void;
  onEdit: (entry: TimelineEntryView) => void;
  onDelete: (entry: TimelineEntryView) => void;
}) {
  const t = useTranslations("timeline");
  const ta = useTranslations("audit.actorTypes");
  const note = entry.note;
  const hasMenu =
    entry.undoOperationId !== null || note?.canEdit === true || note?.canDelete === true;

  return (
    <li
      id={note ? `note-${note.id}` : undefined}
      data-entry={entry.kind}
      data-entry-key={entry.key}
      // The focus comes back here when its menu's trigger is gone (an undo's dialog closing).
      tabIndex={-1}
      className="flex scroll-mt-24 gap-3 py-3 target:rounded-md target:bg-accent/50"
    >
      <ActorMark entry={entry} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {entry.actor ? <span className="text-sm font-medium">{entry.actor}</span> : null}
          {entry.actorType === "agent" || entry.actorType === "integration" ? (
            <span className="rounded-sm bg-muted px-1.5 text-xs text-muted-foreground">
              {ta(entry.actorType)}
            </span>
          ) : null}
          <RelativeTime at={entry.at} exact={entry.exact} />
          {note?.edited ? (
            <span className="text-xs text-muted-foreground">({t("note.edited")})</span>
          ) : null}
          {hasMenu ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    data-entry-menu
                    className="ms-auto -my-1 size-8"
                    aria-label={note ? t("note.menu") : t("entry.menu")}
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" />
              </MenuTrigger>
              <MenuContent align="end">
                {entry.undoOperationId ? (
                  <MenuItem onClick={() => onUndo(entry.undoOperationId as string, entry.key)}>
                    {t("entry.undo")}
                  </MenuItem>
                ) : null}
                {note?.canEdit ? (
                  <MenuItem onClick={() => onEdit(entry)}>{t("note.edit")}</MenuItem>
                ) : null}
                {note?.canDelete ? (
                  <>
                    {note.canEdit ? <MenuSeparator /> : null}
                    <MenuItem className="text-destructive" onClick={() => onDelete(entry)}>
                      {t("note.delete")}
                    </MenuItem>
                  </>
                ) : null}
              </MenuContent>
            </Menu>
          ) : null}
        </div>
        {note ? (
          <>
            <NoteBody segments={note.segments} />
            {note.editableUntil ? <EditHint until={note.editableUntil} /> : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{entry.summary}</p>
        )}
        {entry.changes.length > 0 ? (
          <ul className="flex flex-col gap-0.5 text-sm">
            {entry.changes.map((change, index) => (
              <li key={index} className="break-words">
                <span className="font-medium">{change.label}:</span>{" "}
                <span className="text-muted-foreground">{change.before || "—"}</span>{" "}
                <span aria-hidden="true">→</span>
                <span className="sr-only">{t("entry.changedTo")}</span>{" "}
                <span>{change.after || "—"}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}
