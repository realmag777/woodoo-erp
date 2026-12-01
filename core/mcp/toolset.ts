// The tools one actor may use (DIRECTRICES 6.2, 2.6), built per request from the schema resolver
// and the actor's rights (key ∩ role): generated model tools, the core tools, and module tools.
// A tool the key may not use is not listed and cannot be called — a call answers "unknown tool",
// the same as a name that does not exist.
import "server-only";

import type { Actor } from "../db";
import type { Engine } from "../engine";
import type { ModelSchema } from "../models/resolver";
import type { ModuleManifest } from "../modules";
import { can } from "../permissions/can";
import { BULK_MAX_RECORDS } from "../views/bulk/types";
import type { ViewContext } from "../views/format";

import { applyTool, companyTool, describeTool, operationsTool, undoTool } from "./core-tools";
import {
  modelToolSuffixes,
  modelTools,
  parseModelToolName,
  toolBase,
  toolModels,
} from "./model-tools";
import { moduleTools } from "./module-tools";
import type { McpTool } from "./tool";
import { bulkTool, customFieldTools } from "./write-tools";

/** Names of the core tools: no module may take them. */
export const coreToolNames: ReadonlySet<string> = new Set([
  "describe",
  "company_get",
  "apply",
  "undo",
  "operations_list",
  "bulk_preview",
  "custom_fields_list",
  "custom_fields_create",
  "custom_fields_update",
  "custom_fields_archive",
]);

export interface Toolset {
  /** Every tool the actor may use. */
  list(): Promise<McpTool[]>;
  /** One tool by name, building only what it needs; undefined when the actor has no such tool. */
  find(name: string): Promise<McpTool | undefined>;
}

export interface ToolsetDeps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly manifests: readonly Pick<ModuleManifest, "id" | "mcpTools">[];
  readonly context: ViewContext;
}

/** Core and generated tool names: they belong to the core, a module tool never shadows one. */
export function reservedToolNames(engine: Engine): ReadonlySet<string> {
  return new Set([
    ...coreToolNames,
    ...toolModels(engine).flatMap((definition) =>
      modelToolSuffixes.map((suffix) => `${toolBase(definition.subject)}_${suffix}`),
    ),
  ]);
}

export function createToolset({ engine, actor, manifests, context }: ToolsetDeps): Toolset {
  const definitions = toolModels(engine);
  const subjects = definitions.map((definition) => definition.subject);
  const reserved = reservedToolNames(engine);

  const schemaOf = (subject: string): Promise<ModelSchema | null> =>
    engine.resolver.getModelSchema(subject, actor).catch(() => null);

  async function toolsOfModel(subject: string): Promise<McpTool[]> {
    const definition = definitions.find((candidate) => candidate.subject === subject);
    const schema = definition ? await schemaOf(subject) : null;
    if (!definition || !schema) return [];
    // A relation names a list tool only when this actor has it (round 2 L04).
    const listable = new Set((await readable()).map((readableSchema) => readableSchema.subject));
    return modelTools(engine, actor, definition, schema, context, listable);
  }

  async function capabilities() {
    const [customFields, bulk, undo] = await Promise.all([
      can(actor, "custom_fields", "write"),
      can(actor, "bulk", "write"),
      can(actor, "undo", "write"),
    ]);
    return { custom_fields: customFields, bulk, undo };
  }

  /** Readable schemas of every tool model (cached per actor by the resolver). */
  async function readable(): Promise<ModelSchema[]> {
    const schemas = await Promise.all(subjects.map(schemaOf));
    return schemas.filter((schema): schema is ModelSchema => !!schema?.access.read);
  }

  async function coreTools(): Promise<McpTool[]> {
    const [rights, schemas] = await Promise.all([capabilities(), readable()]);
    const writable = schemas.filter((schema) => schema.access.update);
    const tools: McpTool[] = [
      companyTool(actor),
      applyTool(engine, actor, context),
      operationsTool(engine, actor, context),
    ];
    if (rights.undo) tools.push(undoTool(engine, actor, context));
    if (rights.bulk && writable.length > 0) {
      tools.push(
        bulkTool(
          engine,
          actor,
          context,
          writable
            .filter((schema) => !engine.models.get(schema.subject)?.serviceWrites)
            .map((schema) => schema.subject),
        ),
      );
    }
    tools.push(
      ...customFieldTools(engine, actor, context, {
        readable: schemas.map((schema) => schema.subject),
        managed: rights.custom_fields ? writable.map((schema) => schema.subject) : [],
      }),
    );
    return tools;
  }

  async function list(): Promise<McpTool[]> {
    const schemas = await readable();
    const perModel = await Promise.all(schemas.map((schema) => toolsOfModel(schema.subject)));
    const core = await coreTools();
    const modules = await moduleTools(engine, actor, manifests, reserved, context);
    const all: McpTool[] = [];
    const describe = describeTool(
      actor,
      {
        models: schemas.map((schema, index) => ({
          schema,
          tools: (perModel[index] ?? []).map((tool) => tool.name),
        })),
        capabilities: await capabilities(),
        tools: () => all.map((tool) => tool.name),
        bulkMaxRecords: BULK_MAX_RECORDS,
      },
      context,
    );
    all.push(describe, ...core, ...perModel.flat(), ...modules);
    return all;
  }

  return {
    list,
    async find(name) {
      const model = parseModelToolName(name, subjects);
      if (model) {
        return (await toolsOfModel(model.subject)).find((tool) => tool.name === name);
      }
      if (name === "describe") return (await list()).find((tool) => tool.name === name);
      if (coreToolNames.has(name)) {
        return (await coreTools()).find((tool) => tool.name === name);
      }
      const modules = await moduleTools(engine, actor, manifests, reserved, context);
      return modules.find((tool) => tool.name === name);
    },
  };
}
