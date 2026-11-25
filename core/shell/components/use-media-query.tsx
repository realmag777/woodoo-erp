"use client";

// Whether a media query matches, kept current (the shell's 1024 px breakpoint, docs/design.md
// 8.1). On the server and before hydration it answers `false`; menus that use it are closed then.
import * as React from "react";

import { isApplePlatform } from "../shortcuts";

export function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** The shell's breakpoint: fixed sidebar and top bar menus from 1024 px. */
export const SHELL_DESKTOP = "(min-width: 1024px)";

const noSubscription = () => () => {};

/**
 * Whether the browser runs on an Apple platform (⌘ instead of Ctrl in shortcut hints). The
 * server cannot know: it renders the neutral answer (false) and the browser swaps the hint
 * after hydration, inside a fixed-width key cap, so nothing moves.
 */
export function useApplePlatform(): boolean {
  return React.useSyncExternalStore(
    noSubscription,
    () => isApplePlatform(navigator.platform || navigator.userAgent),
    () => false,
  );
}
