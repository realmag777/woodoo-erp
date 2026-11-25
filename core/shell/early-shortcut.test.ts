// The early Ctrl/Cmd+K (core/shell/early-shortcut.ts): the inline script keeps a press made before
// hydration, the shell takes it once, then the script stands aside. The script runs here against
// a small fake document, exactly as the browser would run its text.
import { describe, expect, it } from "vitest";

import {
  cspNonce,
  EARLY_FLAGS,
  EARLY_SHORTCUT_SCRIPT,
  takeEarlyPaletteRequest,
} from "./early-shortcut";

type Listener = (event: Record<string, unknown>) => void;

function load() {
  const listeners: Listener[] = [];
  const win: Record<string, unknown> = {};
  const doc = { addEventListener: (_: string, listener: Listener) => listeners.push(listener) };
  // The script text, as the page runs it (no other code is evaluated).
  new Function("window", "document", EARLY_SHORTCUT_SCRIPT)(win, doc);
  const press = (event: Record<string, unknown>) => {
    let prevented = false;
    const full = {
      key: "k",
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      preventDefault: () => {
        prevented = true;
      },
      ...event,
    };
    for (const listener of listeners) listener(full);
    return prevented;
  };
  return { win, press };
}

describe("early palette shortcut", () => {
  it("keeps Ctrl+K or Cmd+K pressed before hydration, and only those", () => {
    const { win, press } = load();
    expect(win[EARLY_FLAGS.listening]).toBe(true);
    expect(press({ key: "a", ctrlKey: true })).toBe(false);
    expect(press({ key: "k", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(press({ key: "k" })).toBe(false);
    expect(win[EARLY_FLAGS.pending]).toBeUndefined();
    expect(press({ key: "K", metaKey: true })).toBe(true);
    expect(win[EARLY_FLAGS.pending]).toBe(true);
  });

  it("hands a press to the shell once, then stands aside", () => {
    const { win, press } = load();
    press({ key: "k", ctrlKey: true });
    expect(takeEarlyPaletteRequest(win)).toBe(true);
    expect(takeEarlyPaletteRequest(win)).toBe(false);
    // Ready: the shell's own listener handles the keys; the script no longer stops them.
    expect(press({ key: "k", ctrlKey: true })).toBe(false);
    expect(win[EARLY_FLAGS.pending]).toBeUndefined();
  });

  it("is plain text a page may carry: no markup characters", () => {
    expect(EARLY_SHORTCUT_SCRIPT).not.toMatch(/[<>&]/);
  });

  it("reads the nonce of the request's policy", () => {
    expect(cspNonce("default-src 'self'; script-src 'self' 'nonce-AbC+/9=' 'strict-dynamic'")).toBe(
      "AbC+/9=",
    );
    expect(cspNonce("default-src 'self'")).toBeNull();
    expect(cspNonce(null)).toBeNull();
  });
});
