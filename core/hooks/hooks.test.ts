import { describe, expect, it } from "vitest";

import { CoreError } from "../errors";

import { createHooks, createMemoryOutbox, type OwnerEnabled } from "./index";

// Test-only hook names. Prefixed so they cannot be mistaken for real ones.
declare module "./registry" {
  interface ActionMap {
    "test_hooks.run": [log: string[]];
    "test_hooks.pair": [log: string[], suffix: string];
  }
  interface FilterMap {
    "test_hooks.text": { value: string; args: [suffix: string, times: number] };
  }
  interface EventMap {
    "test_hooks.saved": { id: string; log: string[] };
    "test_hooks.sent": { id: string };
  }
}

function setup(isEnabled?: OwnerEnabled, deliverable: readonly string[] = []) {
  const outbox = createMemoryOutbox();
  const hooks = createHooks({
    outbox,
    ...(isEnabled ? { isEnabled } : {}),
    isDeliverable: (event) => deliverable.includes(event),
  });
  return { hooks, outbox };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe("actions", () => {
  it("run lower priority first and keep registration order for equal priority", async () => {
    const { hooks } = setup();
    hooks.addAction("test_hooks.run", (log) => void log.push("b:10"));
    hooks.addAction("test_hooks.run", (log) => void log.push("a:5"), 5);
    hooks.addAction("test_hooks.run", (log) => void log.push("c:10"));
    hooks.addAction("test_hooks.run", (log) => void log.push("d:20"), 20);
    hooks.addAction("test_hooks.run", (log) => void log.push("e:-1"), -1);

    const log: string[] = [];
    await hooks.doAction("test_hooks.run", log);

    expect(log).toEqual(["e:-1", "a:5", "b:10", "c:10", "d:20"]);
  });

  it("await async callbacks one after another", async () => {
    const { hooks } = setup();
    hooks.addAction("test_hooks.run", async (log) => {
      await tick();
      log.push("slow first");
    });
    hooks.addAction("test_hooks.run", (log) => void log.push("then fast"));

    const log: string[] = [];
    await hooks.doAction("test_hooks.run", log);

    expect(log).toEqual(["slow first", "then fast"]);
  });

  it("pass every argument", async () => {
    const { hooks } = setup();
    hooks.addAction("test_hooks.pair", (log, suffix) => void log.push(`got ${suffix}`));

    const log: string[] = [];
    await hooks.doAction("test_hooks.pair", log, "x");

    expect(log).toEqual(["got x"]);
  });

  it("do nothing when no callback is registered", async () => {
    const { hooks } = setup();
    await expect(hooks.doAction("test_hooks.run", [])).resolves.toBeUndefined();
  });

  it("propagate a failing callback's error and stop the run", async () => {
    const { hooks } = setup();
    const failure = new Error("boom");
    hooks.addAction("test_hooks.run", (log) => void log.push("before"));
    hooks.addAction("test_hooks.run", async () => {
      await tick();
      throw failure;
    });
    hooks.addAction("test_hooks.run", (log) => void log.push("after"));

    const log: string[] = [];
    await expect(hooks.doAction("test_hooks.run", log)).rejects.toBe(failure);
    expect(log).toEqual(["before"]);
  });

  it("turn a synchronous throw into a rejection", async () => {
    const { hooks } = setup();
    hooks.addAction("test_hooks.run", () => {
      throw new Error("sync");
    });

    await expect(hooks.doAction("test_hooks.run", [])).rejects.toThrow("sync");
  });

  it("reject a priority that is not a finite number", () => {
    const { hooks } = setup();
    const add = () => hooks.addAction("test_hooks.run", () => {}, Number.NaN);

    expect(add).toThrow(CoreError);
    expect(add).toThrow(expect.objectContaining({ code: "hook_invalid_priority" }));
  });

  it("apply callbacks added during a run from the next run", async () => {
    const { hooks } = setup();
    hooks.addAction("test_hooks.run", (log) => {
      log.push("first");
      hooks.addAction("test_hooks.run", (later) => void later.push("added"));
    });

    const first: string[] = [];
    await hooks.doAction("test_hooks.run", first);
    const second: string[] = [];
    await hooks.doAction("test_hooks.run", second);

    expect(first).toEqual(["first"]);
    expect(second).toEqual(["first", "added"]);
  });
});

describe("filters", () => {
  it("chain the value through callbacks in priority order with the extra arguments", async () => {
    const { hooks } = setup();
    hooks.addFilter("test_hooks.text", (value, suffix) => `${value}|b${suffix}`);
    hooks.addFilter(
      "test_hooks.text",
      (value, suffix, times) => `${value}|a${suffix.repeat(times)}`,
      1,
    );
    hooks.addFilter("test_hooks.text", async (value) => {
      await tick();
      return `${value}|c`;
    });

    await expect(hooks.applyFilters("test_hooks.text", "start", "!", 2)).resolves.toBe(
      "start|a!!|b!|c",
    );
  });

  it("return the value unchanged when no callback is registered", async () => {
    const { hooks } = setup();
    await expect(hooks.applyFilters("test_hooks.text", "same", "", 0)).resolves.toBe("same");
  });

  it("propagate a failing callback's error", async () => {
    const { hooks } = setup();
    hooks.addFilter("test_hooks.text", async () => {
      throw new Error("filter failed");
    });

    await expect(hooks.applyFilters("test_hooks.text", "x", "", 0)).rejects.toThrow(
      "filter failed",
    );
  });

  it("serve the core filters mcp.tools, rest.routes and timeline.entries", async () => {
    const { hooks } = setup();
    const tool = {
      name: "a_b",
      description: "d",
      inputSchema: { type: "object" as const },
      write: false,
      run: async () => ({ kind: "data" as const, data: null }),
    };
    hooks.addFilter("mcp.tools", (tools) => [...tools, tool]);
    const route = {
      method: "GET" as const,
      path: "/x/y",
      name: "x_y",
      description: "d",
      write: false,
      run: async () => ({ kind: "data" as const, data: null }),
    };
    hooks.addFilter("rest.routes", (routes) => [...routes, route]);
    hooks.addFilter("timeline.entries", (entries, target) => [
      ...entries,
      { id: target.recordId, at: "2026-01-01T00:00:00.000Z", kind: "k", summaryKey: "k.s" },
    ]);

    expect(await hooks.applyFilters("mcp.tools", [])).toEqual([tool]);
    expect(await hooks.applyFilters("rest.routes", [])).toEqual([route]);
    const timeline = await hooks.applyFilters("timeline.entries", [], {
      model: "m",
      recordId: "r1",
    });
    expect(timeline.map((entry) => entry.id)).toEqual(["r1"]);
  });
});

describe("events", () => {
  it("run handlers in registration order, then append the event to the outbox", async () => {
    const { hooks, outbox } = setup();
    hooks.on("test_hooks.saved", async ({ log }) => {
      await tick();
      log.push("first");
    });
    hooks.on("test_hooks.saved", ({ log }) => {
      log.push(`second, outbox has ${outbox.records.length}`);
    });

    const log: string[] = [];
    await hooks.emit("test_hooks.saved", { id: "1", log });

    expect(log).toEqual(["first", "second, outbox has 0"]);
    expect(outbox.records).toEqual([
      { event: "test_hooks.saved", payload: { id: "1", log }, deliverable: false },
    ]);
  });

  it("append the event even without handlers, with the emit context", async () => {
    const { hooks, outbox } = setup();
    const context = { operationId: "op-1" };

    await hooks.emit("test_hooks.sent", { id: "2" }, context);

    expect(outbox.records).toEqual([
      { event: "test_hooks.sent", payload: { id: "2" }, deliverable: false, context },
    ]);
  });

  it("pass the emit context to handlers", async () => {
    const { hooks } = setup();
    const seen: unknown[] = [];
    hooks.on("test_hooks.sent", (_payload, context) => void seen.push(context));

    await hooks.emit("test_hooks.sent", { id: "3" }, { operationId: "op-3" });

    expect(seen).toEqual([{ operationId: "op-3" }]);
  });

  it("mark only deliverable events for webhooks", async () => {
    const { hooks, outbox } = setup(undefined, ["test_hooks.sent"]);

    await hooks.emit("test_hooks.sent", { id: "4" });
    await hooks.emit("test_hooks.saved", { id: "5", log: [] });

    expect(outbox.records.map(({ event, deliverable }) => [event, deliverable])).toEqual([
      ["test_hooks.sent", true],
      ["test_hooks.saved", false],
    ]);
  });

  it("propagate a failing handler's error and write nothing to the outbox", async () => {
    const { hooks, outbox } = setup();
    hooks.on("test_hooks.sent", () => {
      throw new Error("handler failed");
    });

    await expect(hooks.emit("test_hooks.sent", { id: "6" })).rejects.toThrow("handler failed");
    expect(outbox.records).toEqual([]);
  });
});

describe("owners", () => {
  it("skip actions, filters and handlers of disabled owners; the core is never skipped", async () => {
    const enabled = new Set(["on_module"]);
    const { hooks, outbox } = setup((owner) => enabled.has(owner));
    const on = hooks.forOwner("on_module");
    const off = hooks.forOwner("off_module");

    hooks.addAction("test_hooks.run", (log) => void log.push("core"));
    on.addAction("test_hooks.run", (log) => void log.push("on"));
    off.addAction("test_hooks.run", (log) => void log.push("off"));
    on.addFilter("test_hooks.text", (value) => `${value}+on`);
    off.addFilter("test_hooks.text", (value) => `${value}+off`);
    on.on("test_hooks.saved", ({ log }) => void log.push("on handler"));
    off.on("test_hooks.saved", ({ log }) => void log.push("off handler"));

    const log: string[] = [];
    await hooks.doAction("test_hooks.run", log);
    await hooks.emit("test_hooks.saved", { id: "7", log });

    expect(log).toEqual(["core", "on", "on handler"]);
    expect(await hooks.applyFilters("test_hooks.text", "v", "", 0)).toBe("v+on");
    expect(outbox.records).toHaveLength(1);
  });

  it("read the enabled state at dispatch time, so a runtime toggle needs no re-registration", async () => {
    const enabled = new Set<string>();
    const { hooks } = setup((owner) => enabled.has(owner));
    hooks.forOwner("toggled").addAction("test_hooks.run", (log) => void log.push("toggled"));

    const before: string[] = [];
    await hooks.doAction("test_hooks.run", before);
    enabled.add("toggled");
    const after: string[] = [];
    await hooks.doAction("test_hooks.run", after);

    expect(before).toEqual([]);
    expect(after).toEqual(["toggled"]);
  });
});
