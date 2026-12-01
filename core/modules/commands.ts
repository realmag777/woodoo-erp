// Module commands (core/modules/types.ts ModuleCommand): the one generic path from the browser to
// a module's own server-side command. The app's server action signs the person in and refuses
// cross-origin requests; this checks the input's shape, that the module is installed and enabled
// (DIRECTRICES 1.7) and declares the command, then runs it as the person. Whatever the command
// throws comes back as localized text (2.5), never SQL or a stack trace.
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import type { ViewContext } from "../views/format";
import { errorText } from "../views/record-actions";

import type { ModuleCommandResult, ModuleManifest } from "./types";

const requestSchema = z.strictObject({
  module: z.string().regex(/^[a-z][a-z0-9_]*$/),
  command: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
  input: z.unknown(),
});

export type ModuleCommandRequest = z.infer<typeof requestSchema>;

/** Runs `module`'s command `command` with `input` as `actor`. */
export async function runModuleCommand(
  engine: Engine,
  manifests: readonly ModuleManifest[],
  actor: Actor,
  request: unknown,
  context: ViewContext,
): Promise<ModuleCommandResult> {
  const refused: ModuleCommandResult = {
    status: "error",
    message: context.t("views.errors.generic"),
  };
  const parsed = requestSchema.safeParse(request);
  if (!parsed.success) return refused;
  const { module, command, input } = parsed.data;
  const manifest = manifests.find((candidate) => candidate.id === module);
  const load =
    manifest?.commands && Object.hasOwn(manifest.commands, command)
      ? manifest.commands[command]
      : undefined;
  if (!load || !engine.modules.isEnabled(module)) return refused;
  try {
    const { default: implementation } = await load();
    const result = await implementation.run({ engine, actor, context }, input);
    // "Undo" is offered only to who may undo it (the sales role confirms an order, whose stock
    // reservations it cannot undo).
    if (result.status === "ok" && result.operationId) {
      return { ...result, undoable: await engine.changes.mayUndo(actor, result.operationId) };
    }
    return result;
  } catch (error) {
    return { status: "error", message: errorText(error, context) };
  }
}
