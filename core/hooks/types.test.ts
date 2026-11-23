// Type-level proof that hook and event names and payloads are checked (DIRECTRICES 1.4).
// `npm run typecheck` compiles this file: every `@ts-expect-error` line must be a type error,
// or typecheck fails. The arrow functions are never called.
import { describe, expect, expectTypeOf, it } from "vitest";

import { createHooks, createMemoryOutbox, type FilterValue } from "./index";

declare module "./registry" {
  interface ActionMap {
    "test_types.ping": [count: number];
  }
  interface FilterMap {
    "test_types.label": { value: string; args: [locale: "es" | "en"] };
  }
  interface EventMap {
    "test_types.created": { id: string };
  }
}

const hooks = createHooks({ outbox: createMemoryOutbox() });

describe("typed hook names", () => {
  it("accepts declared names with the right types", () => {
    expectTypeOf(hooks.doAction<"test_types.ping">).parameters.toEqualTypeOf<
      ["test_types.ping", number]
    >();
    expectTypeOf<FilterValue<"test_types.label">>().toEqualTypeOf<string>();
    expectTypeOf(
      hooks.applyFilters("test_types.label", "x", "es"),
    ).resolves.toEqualTypeOf<string>();
    expectTypeOf(hooks.emit<"test_types.created">)
      .parameter(1)
      .toEqualTypeOf<{ id: string }>();
  });

  it("rejects misspelled names and wrong payloads at compile time", () => {
    const notCalled = [
      // @ts-expect-error -- misspelled action name
      () => hooks.doAction("test_types.pign", 1),
      // @ts-expect-error -- wrong action argument type
      () => hooks.doAction("test_types.ping", "1"),
      // @ts-expect-error -- missing action argument
      () => hooks.doAction("test_types.ping"),
      // @ts-expect-error -- misspelled filter name
      () => hooks.applyFilters("test_types.lable", "x", "es"),
      // @ts-expect-error -- wrong filter value type
      () => hooks.applyFilters("test_types.label", 42, "es"),
      // @ts-expect-error -- wrong extra filter argument
      () => hooks.applyFilters("test_types.label", "x", "fr"),
      // @ts-expect-error -- filter callback must return the value type
      () => hooks.addFilter("test_types.label", () => 1),
      // @ts-expect-error -- misspelled event name
      () => hooks.emit("test_types.craeted", { id: "1" }),
      // @ts-expect-error -- wrong event payload
      () => hooks.emit("test_types.created", { id: 1 }),
      // @ts-expect-error -- handler reads a field the payload does not have
      () => hooks.on("test_types.created", (payload) => payload.missing),
      // @ts-expect-error -- an action name is not an event name
      () => hooks.emit("test_types.ping", { id: "1" }),
      // @ts-expect-error -- core filter value has a fixed shape
      () => hooks.applyFilters("mcp.tools", [{ name: "x" }]),
    ];
    expect(notCalled).toHaveLength(12);
  });
});
