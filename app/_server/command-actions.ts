"use server";

// The server action of module commands (core/modules/commands.ts, DIRECTRICES 1.9, 2.4, 14.3):
// authenticates (requireUser), refuses cross-origin requests, then runs the module's command as
// the signed-in person; the command checks its permissions, and the record service and RLS check
// them again.
import { headers } from "next/headers";

import { isSameOrigin } from "@/core/auth/request";
import { requireUser } from "@/core/auth/session";
import { runModuleCommand } from "@/core/modules/commands";
import type { ModuleCommandResult } from "@/core/modules";
import { viewContext } from "@/core/views/format";

import { modules } from "@/modules";

import { getEngine } from "./engine";

export async function runModuleCommandAction(request: {
  module: string;
  command: string;
  input: unknown;
}): Promise<ModuleCommandResult> {
  const { actor } = await requireUser();
  const context = await viewContext();
  if (!isSameOrigin(await headers()))
    return { status: "error", message: context.t("views.errors.generic") };
  return runModuleCommand(await getEngine(), modules, actor, request, context);
}
