// The pending lock (leave-guard.ts) on a window made of plain objects: a history of entries with
// their states, `popstate` delivered as a browser would. The sentinel entry is pushed once (the
// router's state copied into it), Back puts it back and asks, leaving goes past it, applying or
// discarding removes it quietly (none left behind), an effect run twice keeps one sentinel; the
// browser's prompt, signing out, and the props of a disabled navigation link.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  confirmLeave,
  lockedLinkProps,
  SENTINEL_KEY,
  useLeaveLock,
  usePendingLock,
} from "./leave-guard";

// React without a renderer: effects run at once, their clean-ups are collected.
const react = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }));
vi.mock("react", () => ({
  useRef: <T>(value: T) => ({ current: value }),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) react.cleanups.push(cleanup);
  },
  useSyncExternalStore: (subscribe: (listener: () => void) => () => void, get: () => unknown) => {
    subscribe(() => undefined)();
    return get();
  },
}));

/** A window: entries with their states, Back/Forward queue a `popstate` that `deliver` sends. */
function fakeWindow() {
  const entries: unknown[] = [
    { __NA: true, tree: "list" },
    { __NA: true, tree: "editor" },
  ];
  let at = 1;
  const queue: unknown[] = [];
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const win = {
    history: {
      get state() {
        return entries[at];
      },
      pushState(data: unknown) {
        entries.splice(at + 1);
        entries.push(data);
        at += 1;
      },
      go(delta: number) {
        at += delta;
        queue.push(entries[at]);
      },
      back() {
        this.go(-1);
      },
    },
    addEventListener(type: string, listener: (event: unknown) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
  };
  vi.stubGlobal("window", win);
  return {
    entries,
    get at() {
      return at;
    },
    back() {
      win.history.go(-1);
    },
    deliver() {
      while (queue.length > 0) {
        const state = queue.shift();
        for (const listener of listeners.get("popstate") ?? []) listener({ state });
      }
    },
    unload() {
      const event = { prevented: false, preventDefault: () => (event.prevented = true) };
      for (const listener of listeners.get("beforeunload") ?? []) listener(event);
      return event.prevented;
    },
  };
}

/** Runs the collected effect clean-ups (the page's work is gone, or it unmounts). */
const cleanUp = () => {
  for (const cleanup of react.cleanups.splice(0)) cleanup();
};

let page: ReturnType<typeof fakeWindow>;
beforeEach(() => {
  vi.useFakeTimers();
  page = fakeWindow();
});
afterEach(() => {
  cleanUp();
  vi.runAllTimers();
  page.deliver();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the sentinel", () => {
  it("is pushed once when the work starts, with the router's state copied in", () => {
    const ask = vi.fn();
    useLeaveLock(false, ask);
    expect(page.entries).toHaveLength(2);
    expect(usePendingLock()).toBe(false);

    useLeaveLock(true, ask);
    expect(page.entries).toHaveLength(3);
    expect(page.entries[2]).toEqual({ __NA: true, tree: "editor", [SENTINEL_KEY]: true });
    expect(usePendingLock()).toBe(true);
    expect(page.unload()).toBe(true);

    // An effect run twice (React's strict mode): released and taken again at once — one sentinel.
    cleanUp();
    useLeaveLock(true, ask);
    vi.runAllTimers();
    expect(page.entries).toHaveLength(3);
    expect(page.at).toBe(2);
  });

  it("answers Back: the page stays, the sentinel goes back, the page asks", () => {
    const asked: (() => void)[] = [];
    useLeaveLock(true, (proceed) => asked.push(proceed));
    page.back();
    page.deliver();
    expect(asked).toHaveLength(1);
    // Back only popped the sentinel; it is on top again.
    expect(page.at).toBe(2);
    expect(page.entries[2]).toMatchObject({ [SENTINEL_KEY]: true });

    // Leaving: past the sentinel and the page's own entry, quietly (no second question).
    asked[0]?.();
    page.deliver();
    expect(page.at).toBe(0);
    expect(asked).toHaveLength(1);
    // The page's work is dropped: no sentinel left to remove, nothing more happens.
    cleanUp();
    vi.runAllTimers();
    page.deliver();
    expect(page.at).toBe(0);
    expect(page.unload()).toBe(false);
  });

  it("goes quietly when the work is applied or discarded: no entry is left behind", () => {
    const ask = vi.fn();
    useLeaveLock(true, ask);
    expect(page.at).toBe(2);
    cleanUp();
    expect(usePendingLock()).toBe(false);
    vi.runAllTimers();
    page.deliver();
    expect(page.at).toBe(1);
    expect(ask).not.toHaveBeenCalled();
    // An ordinary Back afterwards is the router's: nothing asks.
    page.back();
    page.deliver();
    expect(ask).not.toHaveBeenCalled();
    expect(page.unload()).toBe(false);
  });
});

describe("signing out and the app's navigation", () => {
  it("signs out at once without work, and asks while a page holds some", () => {
    const go = vi.fn();
    confirmLeave(go);
    expect(go).toHaveBeenCalledTimes(1);
    const asked: (() => void)[] = [];
    useLeaveLock(true, (proceed) => asked.push(proceed));
    confirmLeave(go);
    expect(go).toHaveBeenCalledTimes(1);
    asked[0]?.();
    expect(go).toHaveBeenCalledTimes(2);
  });

  it("disables a navigation link while locked: no click, out of the tab order, explained", () => {
    expect(lockedLinkProps(false, "Por qué")).toEqual({});
    const props = lockedLinkProps(true, "Por qué");
    expect(props).toMatchObject({ "aria-disabled": true, tabIndex: -1, title: "Por qué" });
    const event = { prevented: false, preventDefault: () => (event.prevented = true) };
    props.onClick?.(event);
    expect(event.prevented).toBe(true);
  });
});
