import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { createMemoryOutbox, type MemoryOutbox } from "@/core/hooks";
import {
  createMemoryModuleStateStore,
  createModuleRegistry,
  defineModule,
  ModuleError,
  type ModuleContext,
  type ModuleManifest,
  type ModuleStateStore,
} from "@/core/modules";
import type { PermissionChecker } from "@/core/permissions/types";
import type { SlotName } from "@/core/slots";
import { fixtureAlpha } from "@/tests/fixtures/modules/fixture_alpha/manifest";
import { fixtureBeta } from "@/tests/fixtures/modules/fixture_beta/manifest";
import { fixtureGamma } from "@/tests/fixtures/modules/fixture_gamma/manifest";

// Fake permission checker: the context is the set of "subject:level" grants of the user.
type Grants = ReadonlySet<string>;
const permissions: PermissionChecker<Grants> = {
  can: (grants, { subject, level }) => grants.has(`${subject}:${level}`),
};
const allGrants: Grants = new Set(["fixture_thing:write"]);

async function build(
  modules: readonly ModuleManifest[],
  store: ModuleStateStore = createMemoryModuleStateStore(),
  outbox: MemoryOutbox = createMemoryOutbox(),
) {
  const registry = await createModuleRegistry<Grants>(modules, store, { permissions, outbox });
  return { registry, store, outbox };
}

async function rejection(promise: Promise<unknown>): Promise<ModuleError> {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ModuleError);
  return error as ModuleError;
}

type Registry = Awaited<ReturnType<typeof build>>["registry"];

// Everything a module can contribute, as seen from the core.
async function contributions(registry: Registry, outbox: MemoryOutbox) {
  const actionLog: string[] = [];
  await registry.hooks.doAction("fixture_alpha.ping", actionLog);
  const seen: string[] = [];
  await registry.hooks.emit("fixture_alpha.created", { id: "t1", seen });
  await registry.hooks.emit("fixture_beta.done", { id: "t1" });
  const owners = async (slot: SlotName) =>
    (await registry.slots.getSlotEntries(slot, allGrants)).map((entry) => entry.owner);

  return {
    actions: actionLog,
    filters: await registry.hooks.applyFilters("fixture_alpha.greeting", "hi", "ana"),
    eventHandlers: seen,
    menu: await owners("app.menu"),
    widgets: await owners("dashboard.widgets"),
    recordActions: await owners("record.fixture_thing.actions"),
    mcpTools: (await registry.hooks.applyFilters("mcp.tools", [])).map((tool) => tool.name),
    restRoutes: (await registry.hooks.applyFilters("rest.routes", [])).map(
      (route) => `${route.method} ${route.path}`,
    ),
    timeline: (
      await registry.hooks.applyFilters("timeline.entries", [], {
        model: "fixture_thing",
        recordId: "r1",
      })
    ).map((entry) => entry.id),
    webhookEvents: registry.webhookEvents(),
    deliverable: outbox.records.map(({ event, deliverable }) => `${event}:${deliverable}`),
  };
}

describe("module registry", () => {
  it("orders modules by dependency, whatever the list order", async () => {
    const { registry } = await build([fixtureGamma, fixtureBeta, fixtureAlpha]);

    expect(registry.list()).toEqual([
      {
        id: "fixture_alpha",
        name: "fixture_alpha.module.name",
        version: "1.0.0",
        dependencies: [],
        enabled: true,
      },
      {
        id: "fixture_beta",
        name: "fixture_beta.module.name",
        version: "0.2.0-beta.1",
        dependencies: ["fixture_alpha"],
        enabled: true,
      },
      {
        id: "fixture_gamma",
        name: "fixture_gamma.module.name",
        version: "3.1.4",
        dependencies: ["fixture_beta"],
        enabled: true,
      },
    ]);
  });

  it("rejects a missing dependency, naming the module and the missing id", async () => {
    const error = await rejection(build([fixtureBeta]));

    expect(error.code).toBe("module_dependency_missing");
    expect(error.params).toEqual({ module: "fixture_beta", dependency: "fixture_alpha" });
  });

  it("rejects a dependency cycle, listing it", async () => {
    const one = defineModule({
      id: "one",
      name: "one.module.name",
      version: "1.0.0",
      dependencies: ["two"],
    });
    const two = defineModule({
      id: "two",
      name: "two.module.name",
      version: "1.0.0",
      dependencies: ["one"],
    });

    const error = await rejection(build([one, two]));

    expect(error.code).toBe("module_dependency_cycle");
    expect(error.params).toEqual({ cycle: ["one", "two", "one"] });
  });

  it("rejects an invalid manifest before registering anything", async () => {
    const registered: string[] = [];
    const fine = defineModule({
      id: "fine",
      name: "fine.module.name",
      version: "1.0.0",
      register: () => void registered.push("fine"),
    });
    const broken = { id: "Broken", name: "broken.module.name", version: "x" };

    const error = await rejection(build([fine, broken]));

    expect(error.code).toBe("module_manifest_invalid");
    expect(error.params).toEqual({
      module: "Broken",
      issues: ["id: invalid_format", "version: invalid_format"],
    });
    expect(registered).toEqual([]);
  });

  it("rejects disabling a module that an enabled module depends on", async () => {
    const { registry, store } = await build([fixtureAlpha, fixtureBeta, fixtureGamma]);

    const error = await rejection(registry.setEnabled("fixture_alpha", false, allGrants));

    expect(error.code).toBe("module_has_enabled_dependents");
    expect(error.params).toEqual({ module: "fixture_alpha", dependents: ["fixture_beta"] });
    expect(await store.getEnabled()).toEqual({});
    expect(registry.isEnabled("fixture_alpha")).toBe(true);

    // Dependents first, then the dependency.
    await registry.setEnabled("fixture_gamma", false, allGrants);
    await registry.setEnabled("fixture_beta", false, allGrants);
    await registry.setEnabled("fixture_alpha", false, allGrants);
    expect(registry.list().map((info) => info.enabled)).toEqual([false, false, false]);
  });

  it("rejects enabling a module whose dependency is disabled", async () => {
    const store = createMemoryModuleStateStore({ fixture_alpha: false });
    const { registry } = await build([fixtureAlpha, fixtureBeta], store);

    // Stored as enabled (no state), but its dependency is off, so it is effectively off.
    expect(registry.isEnabled("fixture_beta")).toBe(false);
    const error = await rejection(registry.setEnabled("fixture_beta", true, allGrants));

    expect(error.code).toBe("module_dependency_disabled");
    expect(error.params).toEqual({ module: "fixture_beta", dependencies: ["fixture_alpha"] });

    await registry.setEnabled("fixture_alpha", true, allGrants);
    expect(registry.isEnabled("fixture_beta")).toBe(true);
  });

  it("rejects state changes of an unknown module", async () => {
    const { registry } = await build([fixtureAlpha]);

    expect((await rejection(registry.setEnabled("nope", false, allGrants))).code).toBe(
      "module_not_found",
    );
    expect(registry.isEnabled("nope")).toBe(false);
  });

  it("lets a disabled module contribute nothing", async () => {
    const enabledRun = await build([fixtureAlpha, fixtureBeta]);
    const store = createMemoryModuleStateStore({ fixture_beta: false });
    const disabledRun = await build([fixtureAlpha, fixtureBeta], store);

    // With beta enabled, every kind of contribution is there, so the check below is not empty.
    expect(await contributions(enabledRun.registry, enabledRun.outbox)).toEqual({
      actions: ["fixture_alpha", "fixture_beta"],
      filters: "hi +alpha +beta(hello ana)",
      eventHandlers: ["fixture_alpha", "fixture_beta"],
      menu: ["fixture_beta"],
      widgets: ["fixture_beta"],
      recordActions: ["fixture_beta"],
      mcpTools: ["fixture_beta_list"],
      restRoutes: ["GET /fixture-beta/items"],
      timeline: ["fixture_beta.note-r1"],
      webhookEvents: ["fixture_alpha.created", "fixture_beta.done"],
      deliverable: ["fixture_alpha.created:true", "fixture_beta.done:true"],
    });

    expect(await contributions(disabledRun.registry, disabledRun.outbox)).toEqual({
      actions: ["fixture_alpha"],
      filters: "hi +alpha",
      eventHandlers: ["fixture_alpha"],
      menu: [],
      widgets: [],
      recordActions: [],
      mcpTools: [],
      restRoutes: [],
      timeline: [],
      webhookEvents: ["fixture_alpha.created"],
      // The event is still recorded, but not as deliverable to webhooks.
      deliverable: ["fixture_alpha.created:true", "fixture_beta.done:false"],
    });
  });

  it("applies a runtime disable at once, without re-registration", async () => {
    const { registry } = await build([fixtureAlpha, fixtureBeta]);
    const tools = async () =>
      (await registry.hooks.applyFilters("mcp.tools", [])).map((t) => t.name);

    expect(await tools()).toEqual(["fixture_beta_list"]);
    await registry.setEnabled("fixture_beta", false, allGrants);
    expect(await tools()).toEqual([]);
    await registry.setEnabled("fixture_beta", true, allGrants);
    expect(await tools()).toEqual(["fixture_beta_list"]);
  });

  it("picks up a state change made through the store by another process on refresh", async () => {
    const store = createMemoryModuleStateStore();
    const { registry } = await build([fixtureAlpha, fixtureBeta], store);

    await store.setEnabled("fixture_beta", false, allGrants);
    expect(registry.isEnabled("fixture_beta")).toBe(true);
    await registry.refresh();
    expect(registry.isEnabled("fixture_beta")).toBe(false);
  });

  it("filters a module's slot entries by permission", async () => {
    const { registry } = await build([fixtureAlpha, fixtureBeta]);
    const slot = "record.fixture_thing.actions";

    expect(await registry.slots.getSlotEntries(slot, new Set())).toEqual([]);
    expect(await registry.slots.getSlotEntries(slot, allGrants)).toHaveLength(1);
  });
});

describe("public module API", () => {
  it("returns the typed API of an enabled module", async () => {
    const { registry } = await build([fixtureAlpha]);

    expect(registry.getModuleApi("fixture_alpha").greet("eva")).toBe("hello eva");
  });

  it("throws a typed error for a disabled or missing module", async () => {
    const store = createMemoryModuleStateStore({ fixture_alpha: false });
    const { registry } = await build([fixtureAlpha], store);
    const { registry: without } = await build([]);

    expect(() => registry.getModuleApi("fixture_alpha")).toThrow(
      expect.objectContaining({ code: "module_disabled", params: { module: "fixture_alpha" } }),
    );
    expect(() => without.getModuleApi("fixture_alpha")).toThrow(
      expect.objectContaining({ code: "module_not_found" }),
    );
  });

  it("builds for any stored state, even when a dependent reads a disabled dependency's API in register", async () => {
    const eager = defineModule({
      id: "eager",
      name: "eager.module.name",
      version: "1.0.0",
      dependencies: ["fixture_alpha"],
      hooks: ["fixture_alpha.greeting"],
      register(ctx) {
        const alpha = ctx.getModuleApi("fixture_alpha");
        ctx.addFilter("fixture_alpha.greeting", (value) => `${value} +eager(${alpha.greet("x")})`);
      },
    });
    const greeting = (registry: Registry) =>
      registry.hooks.applyFilters("fixture_alpha.greeting", "hi", "ana");

    const states: Array<Record<string, boolean>> = [
      { fixture_alpha: false, eager: false },
      { fixture_alpha: false },
    ];
    for (const stored of states) {
      const { registry } = await build([fixtureAlpha, eager], createMemoryModuleStateStore(stored));

      expect(registry.list().map((info) => info.enabled)).toEqual([false, false]);
      // Disabled: the dependent contributes nothing, and the public API stays closed.
      expect(await greeting(registry)).toBe("hi");
      expect(() => registry.getModuleApi("fixture_alpha")).toThrow(
        expect.objectContaining({ code: "module_disabled" }),
      );

      await registry.setEnabled("fixture_alpha", true, allGrants);
      await registry.setEnabled("eager", true, allGrants);
      expect(await greeting(registry)).toBe("hi +alpha +eager(hello x)");
    }
  });

  it("gives a module only the API of its dependencies", async () => {
    const stranger = defineModule({
      id: "stranger",
      name: "stranger.module.name",
      version: "1.0.0",
      register: (ctx) => void ctx.getModuleApi("fixture_alpha"),
    });

    const error = await rejection(build([fixtureAlpha, stranger]));

    expect(error.code).toBe("module_not_a_dependency");
    expect(error.params).toEqual({ module: "stranger", dependency: "fixture_alpha" });
  });

  it("types the API by module id", async () => {
    const { registry } = await build([fixtureAlpha]);
    const notCalled = [
      // @ts-expect-error -- no module registers an API under this id
      () => registry.getModuleApi("fixture_zeta"),
      // @ts-expect-error -- greet takes a string
      () => registry.getModuleApi("fixture_alpha").greet(1),
      // @ts-expect-error -- a module listed in ModuleApiMap must provide its API
      () => defineModule({ id: "fixture_alpha", name: "a.b", version: "1.0.0" }),
    ];
    expect(notCalled).toHaveLength(3);
  });
});

describe("registration checks", () => {
  it("rejects a hook or slot the manifest does not declare", async () => {
    const sneaky = defineModule({
      id: "sneaky",
      name: "sneaky.module.name",
      version: "1.0.0",
      dependencies: ["fixture_alpha"],
      register: (ctx) => ctx.addFilter("mcp.tools", (tools) => tools),
    });
    const sneakySlot = defineModule({
      id: "sneaky_slot",
      name: "sneaky_slot.module.name",
      version: "1.0.0",
      register: (ctx) => ctx.registerSlot("app.menu", () => null),
    });

    const hookError = await rejection(build([fixtureAlpha, sneaky]));
    const slotError = await rejection(build([sneakySlot]));

    expect(hookError.code).toBe("module_undeclared_hook");
    expect(hookError.params).toEqual({ module: "sneaky", hook: "mcp.tools" });
    expect(slotError.code).toBe("module_undeclared_slot");
    expect(slotError.params).toEqual({ module: "sneaky_slot", slot: "app.menu" });
  });

  it("lets a module emit only its own declared events, also after register", async () => {
    let saved: ModuleContext | undefined;
    const emitter = defineModule({
      id: "fixture_alpha_emitter",
      name: "fixture_alpha_emitter.module.name",
      version: "1.0.0",
      dependencies: ["fixture_alpha"],
      hooks: ["fixture_alpha.created", "fixture_beta.done"],
      register: (ctx) => {
        saved = ctx;
      },
    });
    // fixture_alpha itself (its own event), registering nothing but keeping its context.
    const own: ModuleManifest = {
      ...fixtureAlpha,
      register: (ctx) => {
        saved = ctx;
      },
    };
    const { outbox } = await build([own]);
    const ctx = saved as ModuleContext;
    await ctx.emit("fixture_alpha.created", { id: "e1", seen: [] }, { note: "write" });
    expect(outbox.records).toEqual([
      {
        event: "fixture_alpha.created",
        payload: { id: "e1", seen: [] },
        deliverable: true,
        context: { note: "write" },
      },
    ]);

    // Another module's event, even one it declares, is refused; so is an undeclared own one.
    await build([fixtureAlpha, emitter]);
    const foreign = await rejection(
      (saved as ModuleContext).emit("fixture_beta.done", { id: "x" }),
    );
    expect(foreign.code).toBe("module_undeclared_hook");
    const undeclared = defineModule({
      id: "fixture_beta",
      name: "fixture_beta.module.name",
      version: "1.0.0",
      register: (ctx) => {
        saved = ctx;
      },
    });
    await build([undeclared]);
    const missing = await rejection(
      (saved as ModuleContext).emit("fixture_beta.done", { id: "y" }),
    );
    expect(missing.params).toEqual({ module: "fixture_beta", hook: "fixture_beta.done" });
  });

  it("closes the registration API when register returns", async () => {
    let saved: ModuleContext | undefined;
    const keeper = defineModule({
      id: "keeper",
      name: "keeper.module.name",
      version: "1.0.0",
      dependencies: ["fixture_alpha"],
      hooks: ["fixture_alpha.ping", "fixture_alpha.greeting", "fixture_alpha.created"],
      slots: ["app.menu"],
      register: (ctx) => {
        saved = ctx;
      },
    });
    const { registry } = await build([fixtureAlpha, keeper]);
    const ctx = saved as ModuleContext;

    const lateCalls: Array<[string, () => void]> = [
      ["addAction", () => ctx.addAction("fixture_alpha.ping", () => {})],
      ["addFilter", () => ctx.addFilter("fixture_alpha.greeting", (value) => value)],
      ["on", () => ctx.on("fixture_alpha.created", () => {})],
      ["registerSlot", () => ctx.registerSlot("app.menu", () => null)],
    ];
    for (const [call, run] of lateCalls) {
      expect(run, call).toThrow(
        expect.objectContaining({
          code: "module_context_closed",
          params: { module: "keeper", call },
        }),
      );
    }
    // Nothing was added, and dependency APIs stay usable from callbacks.
    const log: string[] = [];
    await registry.hooks.doAction("fixture_alpha.ping", log);
    expect(log).toEqual(["fixture_alpha"]);
    expect(await registry.slots.getSlotEntries("app.menu", allGrants)).toEqual([]);
    expect(ctx.getModuleApi("fixture_alpha").greet("late")).toBe("hello late");
  });

  it("closes the registration API even when register fails", async () => {
    let saved: ModuleContext | undefined;
    const failing = defineModule({
      id: "failing_keeper",
      name: "failing_keeper.module.name",
      version: "1.0.0",
      slots: ["app.menu"],
      register: (ctx) => {
        saved = ctx;
        throw new Error("nope");
      },
    });

    await rejection(build([failing]));

    expect(() => saved?.registerSlot("app.menu", () => null)).toThrow(
      expect.objectContaining({ code: "module_context_closed" }),
    );
  });

  it("wraps an error thrown by register, keeping the cause", async () => {
    const cause = new Error("register blew up");
    const failing = defineModule({
      id: "failing",
      name: "failing.module.name",
      version: "1.0.0",
      register: () => {
        throw cause;
      },
    });

    const error = await rejection(build([failing]));

    expect(error.code).toBe("module_register_failed");
    expect(error.params).toEqual({ module: "failing" });
    expect(error.cause).toBe(cause);
  });

  it("rejects two modules with the same id", async () => {
    const error = await rejection(build([fixtureAlpha, fixtureAlpha]));

    expect(error.code).toBe("module_duplicate_id");
  });
});

describe("adding a module (DIRECTRICES 1.8)", () => {
  it("needs only a new entry in the module list", async () => {
    const before = await build([fixtureAlpha, fixtureBeta]);
    const after = await build([fixtureAlpha, fixtureBeta, fixtureGamma]);

    const menu = async (registry: Registry) =>
      (await registry.slots.getSlotEntries("app.menu", allGrants)).map((entry) => entry.owner);
    const greeting = (registry: Registry) =>
      registry.hooks.applyFilters("fixture_alpha.greeting", "hi", "ana");

    expect(await menu(before.registry)).toEqual(["fixture_beta"]);
    expect(await greeting(before.registry)).toBe("hi +alpha +beta(hello ana)");
    expect(await menu(after.registry)).toEqual(["fixture_gamma", "fixture_beta"]);
    expect(await greeting(after.registry)).toBe("hi +gamma +alpha +beta(hello ana)");
  });

  it("is possible because the core never names a module", () => {
    const coreDir = path.join(process.cwd(), "core");
    const files = readdirSync(coreDir, { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
    );

    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(path.join(coreDir, file), "utf8");
      expect(source, file).not.toMatch(/fixture_|@\/modules\/|from "(?:\.\.\/)+modules\//);
    }
  });
});
