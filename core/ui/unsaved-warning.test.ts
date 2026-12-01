// The "leave page?" warning of a form (unsaved-warning.ts, user testing C14, J16) on a window made
// of plain objects: the browser's prompt on unload while dirty, the confirm on a link of the app
// to another page (kept on "Cancel", followed on "OK"), nothing for a clean form, a new tab, a
// download, another site or the same page; and the form's values as one comparable text.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { confirmUnsavedLeave, formSnapshot, useUnsavedWarning } from "./unsaved-warning";

// React without a renderer: effects run at once, their clean-ups are collected.
const react = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }));
vi.mock("react", () => ({
  useRef: <T>(value: T) => ({ current: value }),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) react.cleanups.push(cleanup);
  },
}));

class FakeElement {
  constructor(private readonly link: FakeLink | null) {}
  closest() {
    return this.link;
  }
}

interface FakeLink {
  href: string;
  target: string;
  hasAttribute(name: string): boolean;
}

const link = (href: string, extra: { target?: string; download?: boolean } = {}): FakeLink => ({
  href: new URL(href, "http://127.0.0.1:3310").toString(),
  target: extra.target ?? "",
  hasAttribute: (name) => name === "download" && extra.download === true,
});

type Listener = (event: never) => void;

function fakeTarget() {
  const listeners = new Map<string, Listener[]>();
  return {
    listeners,
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener(type: string, listener: Listener) {
      listeners.set(
        type,
        (listeners.get(type) ?? []).filter((each) => each !== listener),
      );
    },
    fire(type: string, event: unknown) {
      for (const listener of listeners.get(type) ?? []) listener(event as never);
    },
  };
}

let win: ReturnType<typeof fakeTarget> & { location: URL; confirm: ReturnType<typeof vi.fn> };
let doc: ReturnType<typeof fakeTarget>;

beforeEach(() => {
  win = Object.assign(fakeTarget(), {
    location: new URL("http://127.0.0.1:3310/crm/contacts/new"),
    confirm: vi.fn(() => false),
  });
  doc = fakeTarget();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("Element", FakeElement);
});

afterEach(() => {
  for (const cleanup of react.cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
});

function click(target: FakeLink | null, init: Partial<MouseEvent> = {}) {
  const event = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: new FakeElement(target),
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...init,
  };
  doc.fire("click", event);
  return event;
}

describe("the unsaved-changes warning", () => {
  it("asks the browser to confirm an unload only while the form is dirty", () => {
    let dirty = false;
    useUnsavedWarning(() => dirty, "¿Salir?");
    const clean = { preventDefault: vi.fn() };
    win.fire("beforeunload", clean);
    expect(clean.preventDefault).not.toHaveBeenCalled();
    dirty = true;
    const leaving = { preventDefault: vi.fn() };
    win.fire("beforeunload", leaving);
    expect(leaving.preventDefault).toHaveBeenCalled();
  });

  it("confirms a link to another page: Cancel stays, OK follows", () => {
    useUnsavedWarning(() => true, "¿Salir?");
    const stayed = click(link("/crm/pipeline"));
    expect(win.confirm).toHaveBeenCalledWith("¿Salir?");
    expect(stayed.preventDefault).toHaveBeenCalled();
    expect(stayed.stopPropagation).toHaveBeenCalled();
    win.confirm.mockReturnValueOnce(true);
    const left = click(link("/crm/pipeline"));
    expect(left.preventDefault).not.toHaveBeenCalled();
  });

  it("leaves every other click alone", () => {
    let dirty = false;
    useUnsavedWarning(() => dirty, "¿Salir?");
    click(link("/crm/pipeline"));
    dirty = true;
    click(null);
    click(link("/crm/pipeline"), { button: 1 });
    click(link("/crm/pipeline"), { ctrlKey: true });
    click(link("/crm/pipeline"), { defaultPrevented: true });
    click(link("/crm/pipeline", { target: "_blank" }));
    click(link("/api/models/crm.contact/export", { download: true }));
    click(link("https://ejemplo.es/"));
    click(link("/crm/contacts/new"));
    expect(win.confirm).not.toHaveBeenCalled();
  });

  it("asks before the palette leaves a dirty form, and only then (round 2, C14)", () => {
    expect(confirmUnsavedLeave()).toBe(true);
    let dirty = false;
    useUnsavedWarning(() => dirty, "¿Salir?");
    expect(confirmUnsavedLeave()).toBe(true);
    expect(win.confirm).not.toHaveBeenCalled();
    dirty = true;
    expect(confirmUnsavedLeave()).toBe(false);
    expect(win.confirm).toHaveBeenCalledWith("¿Salir?");
    win.confirm.mockReturnValueOnce(true);
    expect(confirmUnsavedLeave()).toBe(true);
    for (const cleanup of react.cleanups.splice(0)) cleanup();
    expect(confirmUnsavedLeave()).toBe(true);
  });

  it("stops listening when the form goes", () => {
    useUnsavedWarning(() => true, "¿Salir?");
    for (const cleanup of react.cleanups.splice(0)) cleanup();
    click(link("/crm/pipeline"));
    expect(win.confirm).not.toHaveBeenCalled();
  });
});

describe("the form's snapshot", () => {
  it("joins the named values, without the hidden bookkeeping ones", () => {
    vi.stubGlobal(
      "FormData",
      class {
        constructor(private readonly form: { entries: [string, unknown][] }) {}
        [Symbol.iterator]() {
          return this.form.entries[Symbol.iterator]();
        }
      },
    );
    const form = {
      entries: [
        ["__subject", "crm.contact"],
        ["name", "Josep"],
        ["photo", { name: "foto.png" }],
      ],
    } as unknown as HTMLFormElement;
    expect(formSnapshot(form)).toBe("name=Josep\u0000photo=foto.png");
    expect(formSnapshot(null)).toBe("");
  });
});
