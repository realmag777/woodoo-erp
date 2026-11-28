// The server side of the access keys page (DIRECTRICES 2.6, 2.4, 14.9): a person's own MCP or
// REST keys, what a new key may be given — the models and capabilities the person's role has, up to its
// level, never the administration ones —, creating a key (its plaintext answered once) and
// revoking one. Agents and integrations never manage keys (RLS refuses them too).
import "server-only";

import { z } from "zod";

import { withActor, type Actor } from "../db";
import type { Engine } from "../engine";
import { toolModels } from "../mcp/model-tools";
import { checkModuleTools } from "../mcp/module-tools";
import { moduleRoutes } from "../rest/module-routes";
import { coreToolNames } from "../mcp/toolset";
import type { ModuleManifest } from "../modules";
import { can } from "../permissions/can";
import { permissionLevels, type PermissionLevel } from "../permissions/types";
import { PermissionError } from "../permissions/errors";
import type { ViewContext } from "../views/format";

import { accessKeyTypes, type AccessKeyType } from "./format";
import { createKey, listOwnKeys, revokeKey, type AccessKeyInfo } from "./index";
import {
  KEY_NAME_MAX,
  keyLevels,
  type AccessKeysPageData,
  type CreateKeyState,
  type KeyCapabilityOption,
  type KeyModelOption,
  type KeyRowView,
  type KeyStatus,
  type RevokeKeyState,
} from "./view-types";

/** Capabilities a key may carry (the administration ones never, 2.6). */
const keyCapabilities = ["custom_fields", "bulk", "undo"] as const;

function statusOf(key: AccessKeyInfo, now = Date.now()): KeyStatus {
  if (key.revokedAt) return "revoked";
  if (key.disabledAt) return "disabled";
  if (key.expiresAt && key.expiresAt.getTime() <= now) return "expired";
  return "active";
}

interface Grantable {
  readonly models: KeyModelOption[];
  readonly capabilities: KeyCapabilityOption[];
  /** Module tools (and, for REST, module routes) whose permission the person has. */
  readonly tools: string[];
}

type Manifests = readonly Pick<ModuleManifest, "id" | "mcpTools" | "restRoutes">[];

/** What the person may give a key: their role's levels on key-usable models, their capabilities. */
async function grantable(
  engine: Engine,
  actor: Actor,
  type: AccessKeyType,
  context: ViewContext,
  manifests: Manifests,
): Promise<Grantable> {
  const rows = await withActor(
    actor,
    (tx) => tx<{ subject: string; read: boolean; write: boolean; delete: boolean }[]>`
      select s.subject, app.can(s.subject, 'read') as read, app.can(s.subject, 'write') as write,
        app.can(s.subject, 'delete') as delete
      from app.core_permission_subjects s
      where s.kind = 'model' and s.key_allowed
    `,
  );
  const levels = new Map(rows.map((row) => [row.subject, row]));
  const models: KeyModelOption[] = [];
  for (const definition of toolModels(engine)) {
    const row = levels.get(definition.subject);
    if (!row?.read) continue;
    models.push({
      subject: definition.subject,
      label: context.label(definition.label.plural),
      max: row.delete ? "delete" : row.write ? "write" : "read",
    });
  }
  const [allowed] = await withActor(
    actor,
    (tx) => tx<Record<string, boolean>[]>`
      select app.can('custom_fields', 'write') as custom_fields,
        app.can('bulk', 'write') as bulk, app.can('undo', 'write') as undo
    `,
  );
  const capabilities = keyCapabilities
    .filter((name) => allowed?.[name] === true)
    .map((name) => ({ name, label: context.t(`keys.create.capability.${name}`) }));
  const tools: string[] = [];
  const trace = await engine.modules.hooks.traceFilters("mcp.tools", []);
  // Module tools are MCP tools and REST actions alike; module routes are REST only.
  const named = [
    ...checkModuleTools(trace, manifests, coreToolNames).map(({ tool }) => tool),
    ...(type === "rest" ? (await moduleRoutes(engine, manifests)).map(({ route }) => route) : []),
  ];
  for (const { name, permission } of named) {
    if (!permission || (await can(actor, permission.subject, permission.level))) {
      if (!tools.includes(name)) tools.push(name);
    }
  }
  return { models, capabilities, tools };
}

function rowView(key: AccessKeyInfo, context: ViewContext): KeyRowView {
  return {
    id: key.id,
    name: key.name,
    prefix: `wd_${key.type}_${key.prefix}_…`,
    created: context.formatters.dateTime(key.createdAt),
    lastUsed: key.lastUsedAt ? context.formatters.dateTime(key.lastUsedAt) : null,
    status: statusOf(key),
  };
}

/** The page's data for a person; null for anyone else (agents, integrations). */
export async function accessKeysPageData(
  engine: Engine,
  actor: Actor,
  type: AccessKeyType,
  endpoint: string,
  context: ViewContext,
  manifests: Manifests,
): Promise<AccessKeysPageData | null> {
  if (actor.kind !== "human") return null;
  const [keys, allowed] = await Promise.all([
    listOwnKeys(actor),
    grantable(engine, actor, type, context, manifests),
  ]);
  return {
    type,
    endpoint,
    keys: keys.filter((key) => key.type === type).map((key) => rowView(key, context)),
    models: allowed.models,
    capabilities: allowed.capabilities,
    moduleTools: allowed.tools.length,
  };
}

const createSchema = z.strictObject({
  type: z.enum(accessKeyTypes).default("mcp"),
  name: z.string().trim().min(1).max(KEY_NAME_MAX),
  models: z.record(z.string().max(64), z.enum(permissionLevels)),
  capabilities: z.record(z.string().max(64), z.boolean()),
  // All module tools the person may use, or none (they only preview; apply commits).
  moduleTools: z.boolean().default(false),
});

/** Creates an MCP or REST key with at most what the person has; the plaintext is answered once. */
export async function createKeyForView(
  engine: Engine,
  actor: Actor,
  input: unknown,
  context: ViewContext,
  manifests: Manifests,
): Promise<CreateKeyState> {
  const generic = { status: "error", message: context.t("keys.errors.generic") } as const;
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const nameIssue = parsed.error.issues.some((issue) => issue.path[0] === "name");
    return nameIssue
      ? { status: "error", message: context.t("keys.create.nameRequired"), field: "name" }
      : generic;
  }
  if (actor.kind !== "human") return generic;
  const allowed = await grantable(engine, actor, parsed.data.type, context, manifests);
  const max = new Map(allowed.models.map((model) => [model.subject, model.max]));
  const rank = (level: PermissionLevel) => keyLevels.indexOf(level);
  const models: Record<string, PermissionLevel> = {};
  for (const [subject, level] of Object.entries(parsed.data.models)) {
    if (level === "none") continue;
    const limit = max.get(subject);
    // Never more than the person has, and only models a key may carry (2.6).
    if (!limit || rank(level) > rank(limit)) return generic;
    models[subject] = level;
  }
  const capabilities: Record<string, boolean> = {};
  const offered = new Set(allowed.capabilities.map((capability) => capability.name));
  for (const [name, granted] of Object.entries(parsed.data.capabilities)) {
    if (!granted) continue;
    if (!offered.has(name)) return generic;
    capabilities[name] = true;
  }
  try {
    const tools = parsed.data.moduleTools
      ? Object.fromEntries(allowed.tools.map((name) => [name, true]))
      : {};
    const created = await createKey(actor, parsed.data.type, parsed.data.name, {
      models,
      capabilities,
      ...(Object.keys(tools).length > 0 ? { tools } : {}),
    });
    return { status: "created", plaintext: created.plaintext, name: created.key.name };
  } catch (error) {
    if (error instanceof PermissionError) return generic;
    throw error;
  }
}

/** Revokes one of the person's keys (the database allows only the owner or `users`). */
export async function revokeKeyForView(
  actor: Actor,
  keyId: unknown,
  context: ViewContext,
): Promise<RevokeKeyState> {
  if (actor.kind !== "human" || typeof keyId !== "string") {
    return { status: "error", message: context.t("keys.errors.notFound") };
  }
  const done = await revokeKey(actor, keyId);
  return done
    ? { status: "revoked", message: context.t("keys.revoked") }
    : { status: "error", message: context.t("keys.errors.notFound") };
}
