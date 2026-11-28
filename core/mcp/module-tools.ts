// Module tools (DIRECTRICES 1.7, 6.2, 2.6): the tools enabled modules add through the filter
// `mcp.tools`, checked against the manifest of the module whose callback added each one — a
// well-formed tool whose name matches ^[a-zA-Z0-9_-]{1,64}$ and is declared in that module's
// `mcpTools` (carried over from 2.1). Anything else is dropped and logged, so one faulty module
// never breaks the gateway. A kept tool is offered to a key only when its map names the tool
// (app.key_tool_allowed) and the tool's own permission holds (app.can: key ∩ role).
import "server-only";

import { z } from "zod";

import { withActor, type Actor } from "../db";
import type { Engine } from "../engine";
import type { FilterTrace } from "../hooks";
import { logger } from "../logger";
import type { ModuleManifest } from "../modules";
import { can } from "../permissions/can";
import { permissionLevels } from "../permissions/types";
import type { ViewContext } from "../views/format";

import { dataAnswer, previewAnswer, ToolRefusal } from "./answers";
import type { McpTool } from "./tool";
import { MCP_TOOL_NAME, type McpToolDefinition } from "./types";

const definitionSchema = z.object({
  name: z.string().regex(MCP_TOOL_NAME),
  title: z.string().max(200).optional(),
  description: z.string().min(1).max(4000),
  inputSchema: z.looseObject({ type: z.literal("object") }),
  permission: z
    .strictObject({
      subject: z.string().max(64),
      level: z.enum(permissionLevels).exclude(["none"]),
    })
    .optional(),
  write: z.boolean(),
  needs: z
    .array(
      z.strictObject({
        subject: z.string().max(64),
        level: z.enum(permissionLevels).exclude(["none"]),
      }),
    )
    .max(20)
    .optional(),
  run: z.custom<McpToolDefinition["run"]>((value) => typeof value === "function"),
});

export interface CheckedModuleTool {
  readonly owner: string;
  readonly tool: McpToolDefinition;
}

/**
 * The tools of the filter's final value that pass the checks, each with its owner (the module
 * whose callback first returned it). Dropped ones are logged by name and reason only.
 */
export function checkModuleTools(
  trace: FilterTrace<"mcp.tools">,
  manifests: readonly Pick<ModuleManifest, "id" | "mcpTools">[],
  reserved: ReadonlySet<string>,
): CheckedModuleTool[] {
  const owners = new Map<unknown, string>();
  for (const step of trace.steps) {
    for (const tool of Array.isArray(step.value) ? step.value : []) {
      if (!owners.has(tool)) owners.set(tool, step.owner);
    }
  }
  const declared = new Map(manifests.map((manifest) => [manifest.id, manifest.mcpTools ?? []]));
  const seen = new Set<string>();
  const kept: CheckedModuleTool[] = [];
  for (const candidate of Array.isArray(trace.value) ? trace.value : []) {
    const owner = owners.get(candidate) ?? null;
    const name =
      typeof (candidate as { name?: unknown })?.name === "string"
        ? String((candidate as { name: string }).name).slice(0, 80)
        : "(no name)";
    const drop = (reason: string) => logger.warn("mcp tool dropped", { owner, tool: name, reason });
    if (!owner) {
      drop("no owner");
      continue;
    }
    const parsed = definitionSchema.safeParse(candidate);
    if (!parsed.success) {
      drop("malformed");
      continue;
    }
    if (!(declared.get(owner) ?? []).includes(parsed.data.name)) {
      drop("not declared in the manifest");
      continue;
    }
    if (reserved.has(parsed.data.name) || seen.has(parsed.data.name)) {
      drop("name taken");
      continue;
    }
    seen.add(parsed.data.name);
    kept.push({ owner, tool: candidate as McpToolDefinition });
  }
  return kept;
}

/** Does the acting key name `tool` (a module tool or REST route) in its map (people: always)? */
export async function keyAllows(actor: Actor, tool: string): Promise<boolean> {
  const [row] = await withActor(
    actor,
    (tx) => tx<{ allowed: boolean }[]>`select app.key_tool_allowed(${tool}) as allowed`,
  );
  return row?.allowed === true;
}

/**
 * The module tools this actor may use: checked, their permission held and named by the key.
 * MCP serves them as tools, REST as `POST /api/v1/actions/<name>`.
 */
export async function usableModuleTools(
  engine: Engine,
  actor: Actor,
  manifests: readonly Pick<ModuleManifest, "id" | "mcpTools">[],
  reserved: ReadonlySet<string>,
): Promise<McpToolDefinition[]> {
  const trace = await engine.modules.hooks.traceFilters("mcp.tools", []);
  const usable: McpToolDefinition[] = [];
  for (const { tool } of checkModuleTools(trace, manifests, reserved)) {
    if (tool.permission && !(await can(actor, tool.permission.subject, tool.permission.level))) {
      continue;
    }
    if (await keyAllows(actor, tool.name)) usable.push(tool);
  }
  return usable;
}

/**
 * Refuses, before any preview, an action the actor lacks a needed right for (e.g. a key that
 * confirms orders without read on stock moves): a clear refusal naming the model and level,
 * instead of a failure later. Models of a disabled module are not touched, so not asked for.
 */
export async function requireActionNeeds(
  engine: Engine,
  actor: Actor,
  tool: Pick<McpToolDefinition, "needs">,
  context: ViewContext,
): Promise<void> {
  for (const { subject, level } of tool.needs ?? []) {
    if (!engine.isAvailable(subject) || (await can(actor, subject, level))) continue;
    const definition = engine.models.get(subject);
    const name = definition ? `${context.label(definition.label.plural)} (${subject})` : subject;
    throw new ToolRefusal(
      "forbidden",
      `This action also needs ${level} on ${name}, which this access key does not have: give ` +
        "the key that level, or let a person do it in WooDoo.",
    );
  }
}

/** The module tools this actor may use, bound to the actor. */
export async function moduleTools(
  engine: Engine,
  actor: Actor,
  manifests: readonly Pick<ModuleManifest, "id" | "mcpTools">[],
  reserved: ReadonlySet<string>,
  context: ViewContext,
): Promise<McpTool[]> {
  const tools: McpTool[] = [];
  for (const tool of await usableModuleTools(engine, actor, manifests, reserved)) {
    tools.push({
      name: tool.name,
      title: tool.title ?? tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      readOnly: true,
      async run(input) {
        await requireActionNeeds(engine, actor, tool, context);
        const output = await tool.run({ engine, actor }, input);
        if (output.kind === "preview") {
          return previewAnswer(
            engine,
            actor,
            output.preview,
            context,
            output.meta ?? {},
            output.summary,
          );
        }
        // A write tool answers a preview, never data (6.3).
        if (tool.write)
          throw new ToolRefusal("internal_error", "The tool did not answer a preview.");
        return dataAnswer(output.data, output.meta ?? {});
      },
    });
  }
  return tools;
}
