"use client";

// The pending lock (docs/design.md 3.5): while a page holds unsaved work — the bulk editor's
// pending cell edits — nothing drops it silently.
// - The app's navigation (sidebar, drawer, breadcrumbs, back links, the editor's History link) and
//   the page's own address-changing controls (search, filters, columns) and the palette's
//   navigation commands are disabled: `aria-disabled`, the progress cursor, a title saying why
//   (`usePendingLock`, `lockedLinkProps`). The way out is the page's Apply and Discard.
// - The browser's Back: one sentinel history entry for the same address is pushed when the work
//   starts; Back only pops it — same address, so the router keeps the page — and the page asks
//   ("Seguir editando" / "Descartar y salir"), putting the sentinel back. Applying or discarding
//   removes it again with a quiet `history.back()`, so no entry is left behind.
// - Signing out asks (`confirmLeave`): a deliberate act, and the dialog says what is lost.
// - A reload, a typed address, closing the tab: the browser's own prompt (`beforeunload`).
import * as React from "react";

/** Asks whether to leave: `proceed` goes on (the work is dropped). */
export type LeaveAsk = (proceed: () => void) => void;

/** The key that marks the sentinel in its history entry's state (merged, never replacing it). */
export const SENTINEL_KEY = "__woodooPendingLock";

interface LockState {
  /** The page that holds unsaved work asks with this; null while nothing is pending. */
  ask: LeaveAsk | null;
  /** The sentinel entry is on top of the page's own entry. */
  sentinel: boolean;
  /** The next `popstate` is the lock's own (removing the sentinel, or the person leaving). */
  ignoreNextPop: boolean;
  /** A quiet removal waiting for the end of the current task (see `release`). */
  removal: ReturnType<typeof setTimeout> | null;
  /** The window the listeners are on (installed once per window). */
  listeningOn: unknown;
  readonly listeners: Set<() => void>;
}

const state: LockState = {
  ask: null,
  sentinel: false,
  ignoreNextPop: false,
  removal: null,
  listeningOn: null,
  listeners: new Set(),
};

function changed(): void {
  for (const listener of state.listeners) listener();
}

function pushSentinel(): void {
  const current: unknown = window.history.state;
  const base = current && typeof current === "object" ? (current as Record<string, unknown>) : {};
  // The router's own state is copied along: the sentinel is the same page to it.
  window.history.pushState({ ...base, [SENTINEL_KEY]: true }, "");
  state.sentinel = true;
}

/** Back popped the sentinel: put it back and let the page ask. */
function onPopState(): void {
  if (state.ignoreNextPop) {
    state.ignoreNextPop = false;
    return;
  }
  const ask = state.ask;
  if (!ask || !state.sentinel) return;
  pushSentinel();
  ask(() => {
    // Leaving: past the sentinel and the page's own entry, to where Back would have gone.
    state.sentinel = false;
    state.ignoreNextPop = true;
    window.history.go(-2);
  });
}

function onBeforeUnload(event: BeforeUnloadEvent): void {
  if (state.ask) event.preventDefault();
}

/** Takes the lock for `ask`'s page: the sentinel, the listeners (installed once). */
function hold(ask: LeaveAsk): void {
  if (state.removal) {
    // Taken again before a scheduled removal ran (an effect run twice): keep the sentinel.
    clearTimeout(state.removal);
    state.removal = null;
  }
  state.ask = ask;
  if (state.listeningOn !== window) {
    window.addEventListener("popstate", onPopState);
    window.addEventListener("beforeunload", onBeforeUnload);
    state.listeningOn = window;
  }
  if (!state.sentinel) pushSentinel();
  changed();
}

/**
 * Releases the lock (applied, discarded, or the page is gone). The sentinel goes with a quiet
 * `history.back()` — at the end of the task, so that a lock taken again at once (React running an
 * effect twice) keeps it instead.
 */
function release(): void {
  state.ask = null;
  changed();
  if (!state.sentinel || state.removal) return;
  state.removal = setTimeout(() => {
    state.removal = null;
    if (state.ask || !state.sentinel) return;
    state.sentinel = false;
    state.ignoreNextPop = true;
    window.history.back();
  }, 0);
}

/** While `pending` is true, the page holds the lock and `ask` answers Back and signing out. */
export function useLeaveLock(pending: boolean, ask: LeaveAsk): void {
  const askRef = React.useRef(ask);
  React.useEffect(() => {
    askRef.current = ask;
  });
  React.useEffect(() => {
    if (!pending) return;
    hold((proceed) => askRef.current(proceed));
    return release;
  }, [pending]);
}

function subscribe(listener: () => void): () => void {
  state.listeners.add(listener);
  return () => state.listeners.delete(listener);
}

const locked = () => state.ask !== null;

/** Whether a page holds unsaved work: the app's navigation is disabled meanwhile. */
export function usePendingLock(): boolean {
  return React.useSyncExternalStore(subscribe, locked, () => false);
}

/** Runs `go` (signing out), or asks first while a page holds unsaved work. */
export function confirmLeave(go: () => void): void {
  if (state.ask) state.ask(go);
  else go();
}

/**
 * Classes of a navigation link or control while the lock holds: muted (contrast stays AA: the
 * muted text token) and the progress cursor (native: nothing moves for reduced motion).
 */
export const lockedClass =
  "aria-disabled:cursor-progress aria-disabled:text-muted-foreground aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground";

/**
 * Props of a navigation link while the lock holds: disabled — a click does nothing, out of the tab
 * order — with `aria-disabled` and the reason as its title.
 */
export function lockedLinkProps(lockedNow: boolean, reason: string) {
  return lockedNow
    ? {
        "aria-disabled": true as const,
        tabIndex: -1,
        title: reason,
        onClick: (event: { preventDefault(): void }) => event.preventDefault(),
      }
    : {};
}
