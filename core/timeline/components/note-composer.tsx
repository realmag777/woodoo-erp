"use client";

// The note composer (docs/design.md 11.3, 13.5, 13.6; DIRECTRICES 12.2): a plain-text area where
// typing "@" opens the people picker — the active people who can read the record, asked from the
// server 200 ms after typing stops. The text area is an ARIA 1.2 combobox while the picker is open:
// ArrowDown / ArrowUp move through the people, Enter or Tab picks, Escape closes; picking inserts
// "@Name ". While the picker is closed every key keeps its text-area meaning (arrows move the caret,
// Enter starts a new line; Ctrl/Cmd+Enter saves). The picked people travel with the text; the
// server keeps only those whose "@Name" is still in it and whom the author may mention.
//
// Written by hand rather than on Base UI Autocomplete: on a text area, Autocomplete 1.9 takes the
// arrow keys even with its list closed (the caret cannot move between lines), and its popup form
// lost the combobox attributes after hydration.
import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { cn } from "@/core/lib/utils";
import { Button } from "@/core/ui/button";

import { activeMention, insertMention, type ActiveMention } from "../mentions";
import { NOTE_MAX_LENGTH, type MentionOption, type MentionSearchState } from "../types";

export type SearchMentionsAction = (input: {
  subject: string;
  recordId: string;
  query: string;
}) => Promise<MentionSearchState>;

export interface NoteComposerProps {
  readonly id: string;
  readonly subject: string;
  readonly recordId: string;
  readonly searchMentions: SearchMentionsAction;
  /** Saves the text with the picked people; resolves to an error text, or null when saved. */
  readonly onSubmit: (body: string, mentions: readonly MentionOption[]) => Promise<string | null>;
  readonly initialBody?: string;
  readonly initialMentions?: readonly MentionOption[];
  readonly submitLabel: string;
  readonly onCancel?: () => void;
  readonly autoFocus?: boolean;
}

type Search =
  | { readonly status: "idle" }
  | { readonly status: "searching"; readonly query: string }
  | { readonly status: "done"; readonly query: string; readonly people: readonly MentionOption[] }
  | { readonly status: "limited" | "error"; readonly query: string };

export function NoteComposer(props: NoteComposerProps) {
  const t = useTranslations("timeline");
  const { subject, recordId, searchMentions } = props;
  const area = React.useRef<HTMLTextAreaElement | null>(null);
  const [body, setBody] = React.useState(props.initialBody ?? "");
  const [picked, setPicked] = React.useState<readonly MentionOption[]>(props.initialMentions ?? []);
  const [caret, setCaret] = React.useState(0);
  // The "@" whose picker was closed (Escape, leaving the field): closed until another "@".
  const [dismissedAt, setDismissedAt] = React.useState<number | null>(null);
  const [search, setSearch] = React.useState<Search>({ status: "idle" });
  const [highlight, setHighlight] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, startSaving] = React.useTransition();

  const mention: ActiveMention | null = activeMention(body, caret, picked);
  const active = mention !== null && mention.start !== dismissedAt ? mention : null;
  const query = active?.query ?? null;

  React.useEffect(() => {
    if (query === null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearch({ status: "searching", query });
      searchMentions({ subject, recordId, query }).then(
        (result) => {
          if (cancelled) return;
          setHighlight(0);
          setSearch(
            result.status === "ok"
              ? { status: "done", query, people: result.people }
              : { status: result.status, query },
          );
        },
        () => {
          if (!cancelled) setSearch({ status: "error", query });
        },
      );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, subject, recordId, searchMentions]);

  // Only an answer for the query being typed counts.
  const current = query !== null && search.status !== "idle" && search.query === query;
  const people = current && search.status === "done" ? search.people : [];
  const open = active !== null;
  const listId = `${props.id}-people`;
  const optionId = (index: number) => `${props.id}-person-${index}`;
  const highlighted = people.length > 0 ? Math.min(highlight, people.length - 1) : -1;

  function syncCaret() {
    const element = area.current;
    if (element) setCaret(element.selectionStart ?? element.value.length);
  }

  function pick(person: MentionOption) {
    const element = area.current;
    if (!active || !element) return;
    const next = insertMention(body, active, element.selectionStart ?? caret, person.name);
    setBody(next.text);
    setCaret(next.caret);
    setPicked((known) =>
      known.some((item) => item.id === person.id) ? known : [...known, person],
    );
    // The caret after the inserted name, once React has written the new text.
    window.requestAnimationFrame(() => {
      element.focus();
      element.setSelectionRange(next.caret, next.caret);
    });
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (open && active) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDismissedAt(active.start);
        return;
      }
      if (people.length > 0) {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const step = event.key === "ArrowDown" ? 1 : -1;
          setHighlight((highlighted + step + people.length) % people.length);
          return;
        }
        if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
          event.preventDefault();
          const person = people[highlighted];
          if (person) pick(person);
          return;
        }
      }
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const text = body.trim();
    if (text.length === 0 || text.length > NOTE_MAX_LENGTH) {
      setError(t("errors.bodyLength", { max: NOTE_MAX_LENGTH }));
      area.current?.focus();
      return;
    }
    startSaving(async () => {
      setError(null);
      const failure = await props.onSubmit(body, picked);
      if (failure) {
        setError(failure);
        area.current?.focus();
        return;
      }
      if (props.initialBody === undefined) {
        setBody("");
        setPicked([]);
        setCaret(0);
        setDismissedAt(null);
      }
    });
  }

  const status = !open
    ? ""
    : !current || search.status === "searching"
      ? t("mention.searching")
      : search.status === "limited"
        ? t("mention.limited")
        : search.status === "error"
          ? t("mention.error")
          : people.length === 0
            ? t("mention.empty")
            : "";
  const errorId = `${props.id}-error`;
  const hintId = `${props.id}-hint`;
  const tooLong = body.length > NOTE_MAX_LENGTH;

  return (
    <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
      <label htmlFor={props.id} className="text-sm font-medium">
        {props.initialBody === undefined ? t("composer.label") : t("note.edit")}
      </label>
      <div className="relative">
        <textarea
          ref={area}
          id={props.id}
          rows={3}
          value={body}
          placeholder={t("composer.placeholder")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && highlighted >= 0 ? optionId(highlighted) : undefined}
          aria-describedby={cn(hintId, error ? errorId : undefined)}
          aria-invalid={error || tooLong ? true : undefined}
          autoFocus={props.autoFocus}
          onChange={(event) => {
            const value = event.target.value;
            setBody(value);
            setCaret(event.target.selectionStart ?? value.length);
            setError(null);
            if (dismissedAt !== null && value.charAt(dismissedAt) !== "@") setDismissedAt(null);
          }}
          onSelect={syncCaret}
          onClick={syncCaret}
          onKeyUp={syncCaret}
          onKeyDown={onKeyDown}
          onBlur={() => setDismissedAt(active?.start ?? dismissedAt)}
          className="min-h-20 w-full resize-y rounded-md border border-input bg-card px-3 py-2 text-base text-foreground shadow-xs placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-invalid:border-danger md:text-sm"
        />
        {open ? (
          <div className="absolute inset-x-0 top-full z-40 mt-1 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md">
            <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground empty:hidden">
              {status}
            </p>
            <ul
              id={listId}
              role="listbox"
              aria-label={t("mention.label")}
              className="max-h-60 overflow-y-auto"
            >
              {people.map((person, index) => (
                <li
                  key={`person-${person.id}`}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === highlighted}
                  // Keep the focus (and the caret) in the text area.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(person)}
                  onMouseEnter={() => setHighlight(index)}
                  className="flex min-h-10 cursor-default items-center rounded-md px-2 text-base select-none aria-selected:bg-accent aria-selected:text-accent-foreground md:min-h-9 md:text-sm"
                >
                  {person.name}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={hintId} className="text-xs text-muted-foreground">
          {t("composer.hint")}{" "}
          <span className={cn("tabular-nums", tooLong && "text-danger")}>
            {t("composer.counter", { count: body.length, max: NOTE_MAX_LENGTH })}
          </span>
        </p>
        <div className="ms-auto flex gap-2">
          {props.onCancel ? (
            <Button type="button" variant="ghost" onClick={props.onCancel}>
              {t("composer.cancel")}
            </Button>
          ) : null}
          <Button
            type="submit"
            disabled={saving}
            focusableWhenDisabled
            aria-busy={saving || undefined}
          >
            {saving ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
            {props.submitLabel}
          </Button>
        </div>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </form>
  );
}
