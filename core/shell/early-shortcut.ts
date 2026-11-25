// Ctrl/Cmd+K before the shell is interactive (docs/design.md 13.6, carried over from 2.8): until
// React hydrates the shell, its keydown listener does not exist and an early press would be lost
// (or reach the browser's own Ctrl+K). A few bytes of script, inline in the shell's HTML with the
// request's CSP nonce (DIRECTRICES 14.7 — no inline script without it), listen from the moment the
// page is parsed: a press is kept (and the browser's default stopped) until the shell takes it on
// hydration and opens the palette. Once the shell says it is ready, the script stands aside and the
// shell's own listener does the work. Chosen over a module-level listener in a client chunk, which
// would only start after the framework's JavaScript arrives — the very gap that loses the press.
// Served as a tiny file (app/api/shell/early-shortcut) and loaded by the shell as an async script
// with the request's CSP nonce, which React hoists into <head>: an inline <script> element inside
// the React tree is refused by React on the client, and next/script's "beforeInteractive" waits
// for the framework's runtime too.

/** Where the app serves the script (a public route: constant code, no data). */
export const EARLY_SHORTCUT_PATH = "/api/shell/early-shortcut";

/** The window properties the early script and the shell share. */
export const EARLY_FLAGS = {
  pending: "__woodooPalettePending",
  ready: "__woodooShellReady",
  /** Set once the script listens (a test waits for it). */
  listening: "__woodooEarlyListening",
} as const;

/**
 * The script: plain ES5, no `<` or `&`, constant (no user data).
 * Matches the shell's Ctrl/Cmd+K: no Alt, no Shift, not while composing text.
 */
export const EARLY_SHORTCUT_SCRIPT = [
  "(function(w,d){",
  "d.addEventListener('keydown',function(e){",
  `if(w.${EARLY_FLAGS.ready}||e.altKey||e.shiftKey||e.isComposing)return;`,
  "if(!(e.ctrlKey||e.metaKey)||String(e.key).toLowerCase()!=='k')return;",
  `e.preventDefault();w.${EARLY_FLAGS.pending}=true;`,
  "},true);",
  `w.${EARLY_FLAGS.listening}=true;`,
  "})(window,document);",
].join("");

type EarlyWindow = Record<string, unknown>;

/**
 * Marks the shell ready (the early script stands aside) and returns whether a press arrived
 * before: the shell then opens the palette once.
 */
export function takeEarlyPaletteRequest(win: EarlyWindow): boolean {
  win[EARLY_FLAGS.ready] = true;
  const pending = win[EARLY_FLAGS.pending] === true;
  delete win[EARLY_FLAGS.pending];
  return pending;
}

/** The nonce of the request's CSP (proxy.ts sets it on the request), or null. */
export function cspNonce(policy: string | null): string | null {
  return /'nonce-([A-Za-z0-9+/=]+)'/.exec(policy ?? "")?.[1] ?? null;
}
