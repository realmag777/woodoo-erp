// Server logic of the module manager's switch (DIRECTRICES 2.4, 2.5, 4.1): turning a module on or
// off as a localized result for the browser. The app wraps it in a server action after
// authentication and the same-origin check; the manager, the record service and RLS check every
// right again.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import { logger } from "../logger";
import { PermissionError } from "../permissions/errors";
import { RecordError } from "../records/errors";
import type { ViewContext } from "../views/format";
import { errorText } from "../views/record-actions";

import { ModuleError } from "./errors";
import { setModuleEnabled } from "./manager";

const log = logger.child({ area: "modules" });

export interface ModuleToggleState {
  readonly status: "done" | "error";
  readonly message: string;
  readonly operationId?: string | null;
}

/** A module error's text with its lists joined (params of ModuleError may be arrays). */
function moduleErrorText(error: ModuleError, context: ViewContext): string {
  const params = Object.fromEntries(
    Object.entries(error.params).map(([name, value]) => [
      name,
      Array.isArray(value) ? value.join(", ") : (value as string | number),
    ]),
  );
  return context.t(error.messageKey, params);
}

export async function setModuleEnabledForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
): Promise<ModuleToggleState> {
  try {
    const { operationId } = await setModuleEnabled(engine, actor, input);
    const enabled = (input as { enabled?: unknown } | null)?.enabled === true;
    return {
      status: "done",
      operationId,
      message: context.t(
        enabled ? "settings.modules.enabledDone" : "settings.modules.disabledDone",
      ),
    };
  } catch (error) {
    if (error instanceof ModuleError)
      return { status: "error", message: moduleErrorText(error, context) };
    if (!(error instanceof PermissionError || error instanceof RecordError)) {
      log.error("module toggle failed", { error });
    }
    return { status: "error", message: errorText(error, context) };
  }
}
