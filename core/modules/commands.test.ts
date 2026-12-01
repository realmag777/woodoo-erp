// Module commands (core/modules/commands.ts): the generic path from the browser to a module's own
// server-side command — the request's shape, an installed and enabled module that declares the
// command, the person as the actor, and every error as localized text.
import { describe, expect, it } from "vitest";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import { createViewContext } from "../views/format";

import { runModuleCommand } from "./commands";
import type { ModuleCommand, ModuleManifest } from "./types";

const context = createViewContext("es", (key) => `t:${key}`);
const actor: Actor = { kind: "human", userId: "00000000-0000-4000-8000-000000000001" };

function engineWith(enabled: readonly string[]): Engine {
  return {
    modules: { isEnabled: (id: string) => enabled.includes(id) },
    // "Undo" is offered for the operation "op" only.
    changes: { mayUndo: async (_actor: unknown, operationId: string) => operationId === "op" },
  } as unknown as Engine;
}

const seen: unknown[] = [];
const echo: ModuleCommand = {
  run: async (props, input) => {
    seen.push({ actor: props.actor, input });
    return { status: "ok", operationId: "op", message: "hecho" };
  },
};
const failing = (error: unknown): ModuleCommand => ({
  run: async () => {
    throw error;
  },
});

const manifests = [
  {
    id: "stock",
    name: "stock.module.name",
    version: "1.0.0",
    commands: {
      adjust: async () => ({ default: echo }),
      forbidden: async () => ({ default: failing(new PermissionError("forbidden", {})) }),
      stale: async () => ({ default: failing(new RecordError("stale", { subject: "x.y" })) }),
      // An operation the person may not undo (the sales role's order confirmation).
      confirm: async () => ({
        default: {
          run: async () => ({ status: "ok", operationId: "theirs", message: "confirmado" }),
        } satisfies ModuleCommand,
      }),
    },
  },
  { id: "plain", name: "plain.module.name", version: "1.0.0" },
] as unknown as ModuleManifest[];

const run = (request: unknown, enabled: readonly string[] = ["stock", "plain"]) =>
  runModuleCommand(engineWith(enabled), manifests, actor, request, context);

describe("module commands", () => {
  it("run a declared command of an enabled module as the actor, with its input", async () => {
    expect(await run({ module: "stock", command: "adjust", input: { qty: 2 } })).toEqual({
      status: "ok",
      operationId: "op",
      undoable: true,
      message: "hecho",
    });
    expect(seen).toEqual([{ actor, input: { qty: 2 } }]);
  });

  it("say when the person may not undo the operation, so no Undo is offered", async () => {
    expect(await run({ module: "stock", command: "confirm", input: null })).toEqual({
      status: "ok",
      operationId: "theirs",
      undoable: false,
      message: "confirmado",
    });
  });

  it.each([
    ["a malformed request", { module: "Stock!", command: "adjust", input: null }],
    ["an extra key", { module: "stock", command: "adjust", input: null, as: "admin" }],
    ["an unknown module", { module: "nope", command: "adjust", input: null }],
    ["a module without commands", { module: "plain", command: "adjust", input: null }],
    ["an undeclared command", { module: "stock", command: "toString", input: null }],
  ])("refuse %s with the generic message", async (_name, request) => {
    expect(await run(request)).toEqual({ status: "error", message: "t:views.errors.generic" });
  });

  it("refuse a command of a disabled module", async () => {
    expect(await run({ module: "stock", command: "adjust", input: null }, ["plain"])).toEqual({
      status: "error",
      message: "t:views.errors.generic",
    });
  });

  it("answer a command's error as localized text", async () => {
    expect(await run({ module: "stock", command: "forbidden", input: null })).toEqual({
      status: "error",
      message: "t:errors.permissions.forbidden",
    });
    expect(await run({ module: "stock", command: "stale", input: null })).toEqual({
      status: "error",
      message: "t:errors.records.stale",
    });
  });
});
