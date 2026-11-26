// Announcements of what an undo wrote (written.ts): listeners get every announcement until they
// unsubscribe; an empty announcement is not sent.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { announceWritten, subscribeWritten } from "./written";

describe("written records", () => {
  beforeEach(() => {
    // The browser's window, as an event target (the tests run in Node).
    (globalThis as { window?: EventTarget }).window = new EventTarget();
  });
  afterEach(() => {
    delete (globalThis as { window?: EventTarget }).window;
  });

  it("reach the listeners until they unsubscribe", () => {
    const seen: unknown[] = [];
    const stop = subscribeWritten((records) => seen.push(records));
    const records = [{ subject: "crm.deal", id: "d1", action: "restore" as const, version: "7" }];
    announceWritten(records);
    announceWritten([]);
    stop();
    announceWritten(records);
    expect(seen).toEqual([records]);
  });

  it("are not sent without a window (server rendering)", () => {
    delete (globalThis as { window?: EventTarget }).window;
    expect(() =>
      announceWritten([{ subject: "x.y", id: "1", action: "create" as const }]),
    ).not.toThrow();
  });
});
