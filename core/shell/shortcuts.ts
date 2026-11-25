// The shell's global shortcuts (docs/design.md 13.6): Ctrl/Cmd+K toggles the command palette
// everywhere, also while typing; "/" opens it when focus is not in a field, nor inside a dialog,
// drawer or menu. Plain module: the browser's events are read through the few fields used here.

/** The parts of an event target the shortcuts look at (an HTMLElement has them all). */
export interface ShortcutTarget {
  readonly tagName?: string;
  readonly isContentEditable?: boolean;
  closest?(selector: string): unknown;
}

export interface ShortcutEvent {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
  readonly defaultPrevented?: boolean;
  readonly target: unknown;
}

const typingTags = new Set(["INPUT", "TEXTAREA", "SELECT"]);

function asTarget(target: unknown): ShortcutTarget | null {
  return typeof target === "object" && target !== null ? (target as ShortcutTarget) : null;
}

/** Is the target a place where "/" is text (an input, a textarea, a select, editable content)? */
export function isTypingTarget(target: unknown): boolean {
  const element = asTarget(target);
  if (!element) return false;
  if (element.isContentEditable === true) return true;
  return typeof element.tagName === "string" && typingTags.has(element.tagName.toUpperCase());
}

/** Is the target inside a dialog, a drawer or a menu (their own keys win)? */
export function isInLayer(target: unknown): boolean {
  const element = asTarget(target);
  return typeof element?.closest === "function"
    ? Boolean(element.closest("[role=dialog],[role=alertdialog],[role=menu]"))
    : false;
}

/** What a key press does in the shell: toggle the palette, open it, or nothing. */
export function shortcutOf(event: ShortcutEvent): "toggle" | "open" | null {
  if (event.defaultPrevented || event.isComposing) return null;
  const modifier = event.ctrlKey || event.metaKey;
  if (event.key.toLowerCase() === "k" && modifier && !event.altKey && !event.shiftKey) {
    return "toggle";
  }
  if (
    event.key === "/" &&
    !modifier &&
    !event.altKey &&
    !isTypingTarget(event.target) &&
    !isInLayer(event.target)
  ) {
    return "open";
  }
  return null;
}

/** Whether a browser platform string is Apple's (the palette hint then reads ⌘K, not Ctrl K). */
export function isApplePlatform(platform: string): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform);
}
