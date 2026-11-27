// Manifest validation at registry build time (DIRECTRICES 1.2, 2.5).
import { z } from "zod";

import { corePages, publicPages, publicPrefixes } from "../auth/proxy-routes";
import { CORE_OWNER, httpMethods } from "../hooks/registry";
import { coreModels } from "../models/core";
import { isModelSubject } from "../models/subject";
import type { ModelDefinition } from "../models/types";
import { permissionLevels } from "../permissions/types";
import { isSlotName } from "../slots/names";

import { ModuleError } from "./errors";
import type { ModuleManifest } from "./types";

const idPattern = /^[a-z][a-z0-9_]*$/;
// Semantic Versioning 2.0.0 (semver.org).
const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
// Dotted i18n key with at least two parts, e.g. "contacts.module.name".
const i18nKeyPattern = /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/;
// Hook and event names: dotted lowercase parts, e.g. "sales.order.confirmed".
const hookNamePattern = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
// MCP tool names: no dots (DIRECTRICES 6.2).
const toolNamePattern = /^[a-zA-Z0-9_-]{1,64}$/;

const id = z.string().regex(idPattern);

function uniqueList<T extends z.ZodType>(item: T, key: (value: z.infer<T>) => string = String) {
  return z
    .array(item)
    .refine((values) => new Set(values.map(key)).size === values.length, { error: "duplicate" });
}

const isFunction = (value: unknown) => typeof value === "function";

const manifestSchema = z.strictObject({
  id: id.refine((value) => value !== CORE_OWNER, { error: "reserved" }),
  name: z.string().regex(i18nKeyPattern),
  messages: z
    .record(
      z.string().regex(/^[a-z]{2}$/),
      z.custom<Readonly<Record<string, unknown>>>(
        (value) => typeof value === "object" && value !== null && !Array.isArray(value),
        { error: "not_object" },
      ),
    )
    .optional(),
  version: z.string().regex(semverPattern),
  dependencies: uniqueList(id).optional(),
  models: uniqueList(
    z.custom<ModelDefinition>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        isModelSubject((value as { subject?: unknown }).subject),
      { error: "not_a_model" },
    ),
    (model) => model.subject,
  ).optional(),
  pages: uniqueList(
    z.strictObject({
      // Two static lowercase segments or more ("/crm/pipeline"): the app's generic module route
      // starts at two (app/(app)/[module]/[...path]).
      path: z.string().regex(/^(?:\/[a-z0-9][a-z0-9-]*){2,}$/),
      title: z.string().regex(i18nKeyPattern),
      permission: z
        .strictObject({ subject: z.string().max(64), level: z.enum(["read", "write", "delete"]) })
        .optional(),
      component: z.custom<() => Promise<unknown>>(isFunction, { error: "not_function" }),
    }),
    (page) => page.path,
  ).optional(),
  commands: z
    .record(
      z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
      z.custom<() => Promise<unknown>>(isFunction, { error: "not_function" }),
    )
    .optional(),
  documents: z
    .record(
      z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
      z.custom<() => Promise<unknown>>(isFunction, { error: "not_function" }),
    )
    .optional(),
  hooks: uniqueList(z.string().regex(hookNamePattern)).optional(),
  slots: uniqueList(z.string().refine(isSlotName, { error: "unknown_slot" })).optional(),
  mcpTools: uniqueList(z.string().regex(toolNamePattern)).optional(),
  restRoutes: uniqueList(
    z.strictObject({ method: z.enum(httpMethods), path: z.string().regex(/^\/\S*$/) }),
    (route) => `${route.method} ${route.path}`,
  ).optional(),
  webhookEvents: uniqueList(z.string().regex(hookNamePattern)).optional(),
  permissions: z
    .strictObject({
      capabilities: uniqueList(id).optional(),
      keyAllowed: uniqueList(id).optional(),
      defaults: z.record(id, z.record(id, z.enum(permissionLevels))).optional(),
    })
    .optional(),
  api: z
    .custom<object>((value) => typeof value === "object" && value !== null, { error: "not_object" })
    .refine((value) => Object.values(value).every(isFunction), { error: "not_functions" })
    .optional(),
  register: z.custom<ModuleManifest["register"]>(isFunction, { error: "not_function" }).optional(),
});

/** One line per problem: "<path>: <code>", e.g. "dependencies.1: invalid_format". */
function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.join(".") || "(manifest)";
    return `${path}: ${issue.code === "custom" ? issue.message : issue.code}`;
  });
}

// A module's models carry its id: `<module id>.<model>` (core/models/subject).
const ownedModels = manifestSchema.superRefine((manifest, ctx) => {
  manifest.models?.forEach((model, index) => {
    if (!model.subject.startsWith(`${manifest.id}.`)) {
      ctx.addIssue({ code: "custom", path: ["models", index], message: "subject_not_owned" });
    }
  });
  // A model's record page sits where the generic module routes reach: two segments or more.
  manifest.models?.forEach((model, index) => {
    if (model.recordPath !== undefined && model.recordPath.split("/").length < 3) {
      ctx.addIssue({ code: "custom", path: ["models", index], message: "record_path_too_short" });
    }
  });
  // A page's title is a key of the module's own catalog.
  manifest.pages?.forEach((page, index) => {
    if (!page.title.startsWith(`${manifest.id}.`)) {
      ctx.addIssue({ code: "custom", path: ["pages", index], message: "title_not_owned" });
    }
  });
});

/** Throws ModuleError `module_manifest_invalid` naming the module and every problem. */
export function validateManifest(manifest: unknown, index: number): ModuleManifest {
  const result = ownedModels.safeParse(manifest);
  if (!result.success) {
    const candidate = (manifest as { id?: unknown } | null)?.id;
    throw new ModuleError(
      "module_manifest_invalid",
      {
        module: typeof candidate === "string" ? candidate : `#${index}`,
        issues: describeIssues(result.error),
      },
      { cause: result.error },
    );
  }
  // The original object is kept: it carries the functions (api, register) by reference.
  return manifest as ModuleManifest;
}

/** What two modules may not both declare; each kind has a translated label in the message. */
export const conflictKinds = ["model", "mcpTool", "restRoute", "path"] as const;
type ConflictKind = (typeof conflictKinds)[number];

/** The page addresses a module serves: its models' lists and new-record pages, its own pages. */
export function modulePaths(manifest: ModuleManifest): string[] {
  return [
    ...(manifest.models ?? []).flatMap((model) =>
      model.recordPath ? [model.recordPath, `${model.recordPath}/new`] : [],
    ),
    ...(manifest.pages ?? []).map((page) => page.path),
  ];
}

/**
 * Whether a module path belongs to the core: one of its pages, a public page or prefix, or under
 * a core model's record pages (`/settings/users/…`), whose routes win over the modules'.
 */
export function isReservedPath(path: string): boolean {
  const coreRecords = coreModels.flatMap((model) => (model.recordPath ? [model.recordPath] : []));
  return (
    corePages.includes(path) ||
    publicPages.includes(path) ||
    path === "/api" ||
    publicPrefixes.some((prefix) => path.startsWith(prefix)) ||
    coreRecords.some((base) => path === base || path.startsWith(`${base}/`))
  );
}

/**
 * Checks what must be unique across modules: ids, models, MCP tool names, REST routes and page
 * addresses — and that no module address belongs to the core.
 */
export function checkUniqueness(manifests: readonly ModuleManifest[]): void {
  const seenIds = new Set<string>();
  for (const { id: moduleId } of manifests) {
    if (seenIds.has(moduleId)) throw new ModuleError("module_duplicate_id", { module: moduleId });
    seenIds.add(moduleId);
  }

  const owners = new Map<string, string>();
  const claim = (kind: ConflictKind, name: string, moduleId: string) => {
    const key = `${kind}:${name}`;
    const owner = owners.get(key);
    if (owner !== undefined) {
      throw new ModuleError("module_conflict", { kind, name, modules: [owner, moduleId] });
    }
    owners.set(key, moduleId);
  };

  for (const manifest of manifests) {
    for (const model of manifest.models ?? []) claim("model", model.subject, manifest.id);
    for (const tool of manifest.mcpTools ?? []) claim("mcpTool", tool, manifest.id);
    for (const route of manifest.restRoutes ?? []) {
      claim("restRoute", `${route.method} ${route.path}`, manifest.id);
    }
    for (const path of modulePaths(manifest)) {
      if (isReservedPath(path)) {
        throw new ModuleError("module_path_reserved", { module: manifest.id, path });
      }
      claim("path", path, manifest.id);
    }
  }
}
