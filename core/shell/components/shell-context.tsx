"use client";

// Shared state of the app shell (docs/design.md 11.1, 13.6): whether the mobile menu drawer and
// the command palette are open, the theme shown, and the global shortcuts — Ctrl/Cmd+K toggles
// the palette everywhere (also while typing), "/" opens it when focus is not in a field.
import * as React from "react";

import type { PaletteSearchResult } from "@/core/palette/types";
import type { LanguageSwitchResult } from "@/core/preferences/language";
import type { Theme } from "@/core/preferences/theme";
import type {
  NotificationsList,
  NotificationsSummary,
  OpenNotificationResult,
} from "@/core/timeline/types";

import { takeEarlyPaletteRequest } from "../early-shortcut";
import { shortcutOf } from "../shortcuts";

/** Server actions the app hands to the shell (core never imports app code). */
export interface ShellActions {
  readonly setLanguage: (locale: unknown) => Promise<LanguageSwitchResult>;
  readonly searchRecords: (query: unknown) => Promise<PaletteSearchResult>;
  /** The bell: unread count (polled), list, mark as read, open one (permission re-checked). */
  readonly notificationsSummary: () => Promise<NotificationsSummary>;
  readonly notificationsList: () => Promise<NotificationsList>;
  readonly markNotificationsRead: (
    ids: unknown,
  ) => Promise<{ readonly status: "ok" | "error"; readonly marked: number }>;
  readonly openNotification: (id: unknown) => Promise<OpenNotificationResult>;
}

/** One menu entry as the browser gets it: translated label, icon rendered by the server. */
export interface ShellMenuItem {
  readonly id: string;
  readonly href: string;
  readonly label: string;
  readonly section: "main" | "end";
  readonly icon: React.ReactNode;
}

interface ShellState {
  readonly paletteOpen: boolean;
  setPaletteOpen(open: boolean): void;
  readonly drawerOpen: boolean;
  setDrawerOpen(open: boolean): void;
  readonly theme: Theme;
  setTheme(theme: Theme): void;
  readonly actions: ShellActions;
}

const ShellContext = React.createContext<ShellState | null>(null);

export function useShell(): ShellState {
  const state = React.useContext(ShellContext);
  if (!state) throw new Error("useShell outside the app shell");
  return state;
}

export function ShellProvider({
  theme: initialTheme,
  actions,
  children,
}: {
  theme: Theme;
  actions: ShellActions;
  children: React.ReactNode;
}) {
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [theme, setTheme] = React.useState(initialTheme);

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const shortcut = shortcutOf(event);
      if (shortcut === null) return;
      event.preventDefault();
      if (shortcut === "toggle") {
        setDrawerOpen(false);
        setPaletteOpen((open) => !open);
      } else {
        setPaletteOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    // A Ctrl/Cmd+K pressed before this listener existed (early-shortcut.ts): open now.
    if (takeEarlyPaletteRequest(window as unknown as Record<string, unknown>)) {
      // After this commit, as the press itself would have done.
      queueMicrotask(() => setPaletteOpen(true));
    }
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const value = React.useMemo(
    () => ({ paletteOpen, setPaletteOpen, drawerOpen, setDrawerOpen, theme, setTheme, actions }),
    [paletteOpen, drawerOpen, theme, actions],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}
