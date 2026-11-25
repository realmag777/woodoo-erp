// The module manager (Settings > Modules, DIRECTRICES 1.7): the installed modules from the
// registry — name, version, dependencies, dependents, enabled — and turning one on or off. Needs
// the `modules` capability and write on core.module_state (RLS checks the same). The registry's
// rules apply: a module others need is disabled only after them, a module is enabled only after
// its dependencies. Each change is one operation of the record service (audited, undoable).
import "server-only";

import { z } from "zod";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { can, requirePermission } from "../permissions/can";

import { ModuleError } from "./errors";
import { MODULE_STATE_SUBJECT } from "./state-model";

export const MODULES_CAPABILITY = "modules";

export interface ModuleView {
  readonly id: string;
  /** i18n key of the module's name (its own catalog). */
  readonly name: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  /** Installed modules that depend on this one. */
  readonly dependents: readonly string[];
  readonly enabled: boolean;
}

/** May `actor` turn modules on and off? */
export async function canManageModules(actor: Actor): Promise<boolean> {
  const [capability, model] = await Promise.all([
    can(actor, MODULES_CAPABILITY, "write"),
    can(actor, MODULE_STATE_SUBJECT, "write"),
  ]);
  return capability && model;
}

async function requireModulesWrite(actor: Actor): Promise<void> {
  await requirePermission(actor, MODULES_CAPABILITY, "write");
  await requirePermission(actor, MODULE_STATE_SUBJECT, "write");
}

/** Every installed module in dependency order, with its dependents. */
export async function listModules(engine: Engine, actor: Actor): Promise<ModuleView[]> {
  await requireModulesWrite(actor);
  const installed = engine.modules.list();
  return installed.map((info) => ({
    ...info,
    dependents: installed
      .filter((other) => other.dependencies.includes(info.id))
      .map((other) => other.id),
  }));
}

const toggleSchema = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .max(64),
  enabled: z.boolean(),
});

/**
 * Turns a module on or off. Refused (ModuleError) by the registry rules, PermissionError without
 * the rights. Returns the operation to offer "Undo" for.
 */
export async function setModuleEnabled(
  engine: Engine,
  actor: Actor,
  input: unknown,
): Promise<{ readonly operationId: string | null }> {
  await requireModulesWrite(actor);
  const parsed = toggleSchema.safeParse(input);
  if (!parsed.success) throw new ModuleError("module_not_found", { module: "" });
  return engine.modules.setEnabled(parsed.data.id, parsed.data.enabled, actor);
}
