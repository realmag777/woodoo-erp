// The shell's shortcuts and avatar initials (docs/design.md 11.1, 13.6).
import { describe, expect, it } from "vitest";

import { initialsOf } from "./initials";
import {
  isApplePlatform,
  isInLayer,
  isTypingTarget,
  shortcutOf,
  type ShortcutEvent,
} from "./shortcuts";

const element = (tagName: string, extra: { editable?: boolean; inLayer?: boolean } = {}) => ({
  tagName,
  isContentEditable: extra.editable ?? false,
  closest: (selector: string) => (extra.inLayer && selector.includes("dialog") ? {} : null),
});

const press = (key: string, patch: Partial<ShortcutEvent> = {}): ShortcutEvent => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  target: element("BODY"),
  ...patch,
});

describe("typing targets", () => {
  it("are inputs, textareas, selects and editable content", () => {
    for (const target of [
      element("INPUT"),
      element("TEXTAREA"),
      element("SELECT"),
      element("input"),
      element("DIV", { editable: true }),
    ]) {
      expect(isTypingTarget(target), target.tagName).toBe(true);
    }
  });

  it("are not buttons, links, the body or no target at all", () => {
    for (const target of [element("BUTTON"), element("A"), element("BODY"), null, undefined, "x"]) {
      expect(isTypingTarget(target)).toBe(false);
    }
    expect(isTypingTarget({})).toBe(false);
  });

  it("know when focus is inside a dialog, drawer or menu", () => {
    expect(isInLayer(element("BUTTON", { inLayer: true }))).toBe(true);
    expect(isInLayer(element("BUTTON"))).toBe(false);
    expect(isInLayer({ tagName: "BUTTON" })).toBe(false);
    expect(isInLayer(null)).toBe(false);
  });
});

describe("shortcutOf", () => {
  it("toggles the palette with Ctrl+K and Cmd+K, also while typing", () => {
    expect(shortcutOf(press("k", { ctrlKey: true }))).toBe("toggle");
    expect(shortcutOf(press("K", { metaKey: true }))).toBe("toggle");
    expect(shortcutOf(press("k", { ctrlKey: true, target: element("INPUT") }))).toBe("toggle");
    expect(
      shortcutOf(press("k", { ctrlKey: true, target: element("BUTTON", { inLayer: true }) })),
    ).toBe("toggle");
  });

  it("leaves other K combinations alone", () => {
    expect(shortcutOf(press("k"))).toBeNull();
    expect(shortcutOf(press("k", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(shortcutOf(press("k", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(shortcutOf(press("k", { ctrlKey: true, isComposing: true }))).toBeNull();
    expect(shortcutOf(press("k", { ctrlKey: true, defaultPrevented: true }))).toBeNull();
  });

  it('opens the palette with "/" only outside fields and layers', () => {
    expect(shortcutOf(press("/"))).toBe("open");
    expect(shortcutOf(press("/", { target: element("BUTTON") }))).toBe("open");
    for (const target of [
      element("INPUT"),
      element("TEXTAREA"),
      element("SELECT"),
      element("DIV", { editable: true }),
      element("BUTTON", { inLayer: true }),
    ]) {
      expect(shortcutOf(press("/", { target })), target.tagName).toBeNull();
    }
    expect(shortcutOf(press("/", { ctrlKey: true }))).toBeNull();
    expect(shortcutOf(press("/", { altKey: true }))).toBeNull();
    expect(shortcutOf(press("a"))).toBeNull();
  });

  it("names Apple platforms for the ⌘K hint", () => {
    for (const platform of [
      "MacIntel",
      "iPhone",
      "iPad",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X)",
    ]) {
      expect(isApplePlatform(platform), platform).toBe(true);
    }
    for (const platform of ["Win32", "Linux x86_64", ""]) {
      expect(isApplePlatform(platform), platform).toBe(false);
    }
  });
});

describe("initialsOf", () => {
  it("takes the first letters of the first and last word", () => {
    expect(initialsOf("Lucía Fernández")).toBe("LF");
    expect(initialsOf("  maría  josé  de la   cruz ")).toBe("MC");
    expect(initialsOf("Ángel Ñúñez")).toBe("ÁÑ");
  });

  it("takes one letter of a one-word name and nothing of an empty one", () => {
    expect(initialsOf("Javier")).toBe("J");
    expect(initialsOf("")).toBe("");
    expect(initialsOf("   ")).toBe("");
  });

  it("keeps whole characters: emoji and combining accents", () => {
    expect(initialsOf("👩‍💻 Dev")).toBe("👩‍💻D");
    expect(initialsOf("🙂")).toBe("🙂");
    // "e" + combining acute accent stays one character.
    expect(initialsOf("élodie martin")).toBe("ÉM");
  });
});
