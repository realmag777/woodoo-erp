"use client";

// The command palette (DIRECTRICES 5.3, docs/design.md 11.1): Ctrl/Cmd+K or "/" opens it (the
// shortcuts live in shell-context.tsx), also the search field of the top bar. Groups: Go to (the
// menu entries the person sees), Settings sections and Actions (the filter `palette.commands`,
// already checked against the person's permissions on the server), Records (a server search of
// models marked `paletteSearch`, from 2 characters, 200 ms after typing stops). Everything works
// with the keyboard; the result count and the search state are announced.
import {
  ArrowRight,
  FileText,
  Languages,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Sun,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { signOutAction } from "@/core/auth/actions";
import {
  filterCommands,
  groupItems,
  recordItems,
  type PaletteListGroup,
} from "@/core/palette/filter";
import { PALETTE_SEARCH_MIN, type PaletteItem, type PaletteRecord } from "@/core/palette/types";
import {
  CommandClose,
  CommandCollection,
  CommandDialog,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandRoot,
  CommandStatus,
} from "@/core/ui/command";
import { confirmLeave, usePendingLock } from "@/core/ui/leave-guard";
import { confirmUnsavedLeave } from "@/core/ui/unsaved-warning";

import { useShell, type ShellMenuItem } from "./shell-context";
import { useLanguageChoice, useThemeChoice } from "./use-preferences";

/** The answer of the server search for one query. */
type SearchAnswer =
  | { readonly status: "done"; readonly records: readonly PaletteRecord[] }
  | { readonly status: "limited" | "error" };

type SearchState = { readonly status: "idle" | "searching" } | SearchAnswer;

function ItemIcon({ item }: { item: PaletteItem }) {
  const run = item.run;
  if (run.kind === "theme") {
    const Icon = run.theme === "dark" ? Moon : run.theme === "light" ? Sun : Monitor;
    return <Icon aria-hidden="true" />;
  }
  if (run.kind === "language") return <Languages aria-hidden="true" />;
  if (run.kind === "signOut") return <LogOut aria-hidden="true" />;
  if (item.group === "records") return <FileText aria-hidden="true" />;
  if (item.group === "settings") return <Settings aria-hidden="true" />;
  return <ArrowRight aria-hidden="true" />;
}

export function CommandPalette({
  menu,
  commands,
}: {
  menu: readonly ShellMenuItem[];
  commands: readonly PaletteItem[];
}) {
  const t = useTranslations("shell.palette");
  const tc = useTranslations("common");
  const router = useRouter();
  const { paletteOpen, setPaletteOpen, actions } = useShell();
  const chooseTheme = useThemeChoice();
  const { choose: chooseLanguage } = useLanguageChoice();
  const [query, setQuery] = React.useState("");
  // The last answer, with the query it answers: an older answer never shows for a newer query.
  const [answer, setAnswer] = React.useState<{ query: string; answer: SearchAnswer } | null>(null);

  const staticItems = React.useMemo<PaletteItem[]>(
    () => [
      ...menu.map((item): PaletteItem => ({
        id: `menu:${item.id}`,
        group: "navigation",
        label: item.label,
        run: { kind: "navigate", href: item.href },
      })),
      ...commands,
    ],
    [menu, commands],
  );

  // The record search: debounced, the latest query wins.
  const trimmed = query.trim();
  const searchable = paletteOpen && trimmed.length >= PALETTE_SEARCH_MIN;
  React.useEffect(() => {
    if (!searchable) return;
    let cancelled = false;
    const settle = (next: SearchAnswer) => {
      if (!cancelled) setAnswer({ query: trimmed, answer: next });
    };
    const timer = window.setTimeout(() => {
      actions.searchRecords(trimmed).then(
        (result) =>
          settle(
            result.status === "ok"
              ? { status: "done", records: result.records }
              : { status: result.status },
          ),
        () => settle({ status: "error" }),
      );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, searchable, actions]);
  const search: SearchState = !searchable
    ? { status: "idle" }
    : answer?.query === trimmed
      ? answer.answer
      : { status: "searching" };

  const records = search.status === "done" ? recordItems(search.records) : [];
  const groups = groupItems([...filterCommands(staticItems, query), ...records]);
  const count = groups.reduce((sum, group) => sum + group.items.length, 0);

  function onOpenChange(open: boolean) {
    setPaletteOpen(open);
    if (!open) setQuery("");
  }

  // While a page holds unsaved work, going elsewhere is disabled (core/ui/leave-guard.ts).
  const locked = usePendingLock();
  const tl = useTranslations("views.leaveGuard");

  function run(item: PaletteItem) {
    const action = item.run;
    if (locked && action.kind === "navigate") return;
    // A half-filled form asks first, as for the sidebar's links (round 2, C14).
    if (action.kind === "navigate" && !confirmUnsavedLeave()) return;
    onOpenChange(false);
    switch (action.kind) {
      case "navigate":
        router.push(action.href);
        return;
      case "theme":
        chooseTheme(action.theme);
        return;
      case "language":
        chooseLanguage(action.locale);
        return;
      case "signOut":
        confirmLeave(() => void signOutAction());
        return;
    }
  }

  const status =
    search.status === "searching"
      ? t("searching")
      : search.status === "limited"
        ? t("limited")
        : search.status === "error"
          ? t("searchError")
          : trimmed.length > 0 && trimmed.length < PALETTE_SEARCH_MIN
            ? t("minChars", { min: PALETTE_SEARCH_MIN })
            : trimmed.length > 0
              ? t("results", { count })
              : "";

  return (
    <CommandDialog open={paletteOpen} onOpenChange={onOpenChange} title={t("title")}>
      <CommandRoot
        open
        inline
        autoHighlight="always"
        keepHighlight
        items={groups}
        filteredItems={groups}
        value={query}
        onValueChange={(value) => setQuery(value)}
        itemToStringValue={(item) => item.label}
      >
        <CommandInput
          aria-label={t("input")}
          placeholder={t("placeholder")}
          aria-describedby="palette-hint"
        />
        <CommandStatus aria-busy={search.status === "searching" || undefined}>
          {status}
        </CommandStatus>
        <CommandEmpty>
          {/* Said once (C01): when the status line already says "no results", not again. */}
          {count === 0 && search.status !== "searching" && status === "" ? t("empty") : null}
        </CommandEmpty>
        <CommandList>
          {(group: PaletteListGroup) => (
            <CommandGroup key={group.value} items={group.items}>
              <CommandGroupLabel>{t(`groups.${group.value}`)}</CommandGroupLabel>
              <CommandCollection>
                {(item: PaletteItem) => (
                  <CommandItem
                    key={item.id}
                    value={item}
                    onClick={() => run(item)}
                    {...(locked && item.run.kind === "navigate"
                      ? { disabled: true, title: tl("cue") }
                      : {})}
                    className="data-disabled:cursor-progress data-disabled:text-muted-foreground"
                  >
                    <ItemIcon item={item} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.hint ? (
                      <span className="shrink-0 text-xs text-muted-foreground">{item.hint}</span>
                    ) : null}
                  </CommandItem>
                )}
              </CommandCollection>
            </CommandGroup>
          )}
        </CommandList>
        {/* A touch screen has no arrows, Enter or Esc keys (user testing P): no key hints
            there, and the close button says "Cerrar". */}
        <CommandFooter>
          <span id="palette-hint" className="pointer-coarse:hidden">
            {t("hint")}
          </span>
          <span className="flex items-center gap-2 pointer-coarse:ms-auto">
            <kbd className="rounded-sm border border-border bg-muted px-1.5 font-sans pointer-coarse:hidden">
              {t("enter")}
            </kbd>
            <CommandClose
              aria-label={`${tc("close")} (${t("escape")})`}
              className="rounded-sm border border-border bg-muted px-1.5 font-sans focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-10 pointer-coarse:px-3"
            >
              <span className="pointer-coarse:hidden">{t("escape")}</span>
              <span className="hidden pointer-coarse:inline">{tc("close")}</span>
            </CommandClose>
          </span>
        </CommandFooter>
      </CommandRoot>
    </CommandDialog>
  );
}
