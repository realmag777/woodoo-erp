// Default role permissions: the core's own plus what module manifests declare (DIRECTRICES 1.2,
// 2.6). `npm run db:sync-permissions` writes them to app.core_permission_subjects and
// app.core_role_permissions.
import { coreModels } from "../models/core";
import type { ModelDefinition } from "../models/types";
import type { ModuleManifest } from "../modules";

import { PermissionError } from "./errors";
import {
  CAPABILITY_GRANTED,
  coreCapabilities,
  keyForbiddenCapabilities,
  keyForbiddenSubjects,
  roles,
  type CoreCapability,
  type PermissionLevel,
  type Role,
} from "./types";

export type SubjectKind = "model" | "capability";

export interface PermissionSubject {
  readonly subject: string;
  readonly kind: SubjectKind;
  /** For capabilities: may an access key carry it? Models are always governed by level. */
  readonly keyAllowed: boolean;
  /** A model with a record page: its records have a timeline (notes, mentions; stage 2.8). */
  readonly timeline: boolean;
  /**
   * A model with a relation to people (`core.user`, e.g. an owner): its readers may see the
   * names of the people who read it (app.subject_people, stage 3a). No other subject answers.
   */
  readonly people: boolean;
}

export interface RolePermissionRow {
  readonly role: Role;
  readonly subject: string;
  readonly kind: SubjectKind;
  readonly level: PermissionLevel;
}

export interface PermissionDefaults {
  readonly subjects: readonly PermissionSubject[];
  readonly rows: readonly RolePermissionRow[];
}

/**
 * The core's capabilities per role. Admin is not listed: it gets everything (Ross: one admin
 * with full rights), including every model and capability modules add. `custom_fields` stays
 * with the admin by default (changing the data model is an owner's decision); an admin may grant
 * it to managers in Settings.
 */
export const coreCapabilityDefaults: Readonly<
  Record<Exclude<Role, "admin">, readonly CoreCapability[]>
> = {
  manager: ["audit", "bulk", "undo"],
  sales: ["undo"],
  warehouse: ["bulk", "undo"],
  readonly: [],
};

const isRole = (value: string): value is Role => (roles as readonly string[]).includes(value);
const isKeyForbiddenSubject = (subject: string) =>
  (keyForbiddenSubjects as readonly string[]).includes(subject);
const isKeyForbidden = (subject: string) =>
  (keyForbiddenCapabilities as readonly string[]).includes(subject);

function invalid(module: string, problem: string): never {
  throw new PermissionError("permission_defaults_invalid", { module, problem });
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Every subject, and every (role, subject) pair with its default level, sorted: the core's
 * capabilities and models (`coreModels`), then each module's. Model levels come from each
 * model definition's `permissions`; capability levels from the manifest's
 * `permissions.defaults`. Pairs nobody mentions get "none". Throws PermissionError
 * `permission_defaults_invalid` on an unknown role, a default for a subject the module does not
 * declare (or for a model: those belong in the definition), a capability level other than
 * none/write, a subject declared twice, or a keyAllowed entry that is not one of the module's
 * capabilities.
 */
export function computePermissionDefaults(
  manifests: readonly ModuleManifest[],
  coreModelDefinitions: readonly ModelDefinition[] = coreModels,
): PermissionDefaults {
  const subjects = new Map<string, PermissionSubject>(
    coreCapabilities.map((capability) => [
      capability,
      {
        subject: capability,
        kind: "capability",
        keyAllowed: !isKeyForbidden(capability),
        timeline: false,
        people: false,
      },
    ]),
  );
  const levels = new Map<string, PermissionLevel>(); // `${role}:${subject}`
  const declare = (module: string, subject: PermissionSubject) => {
    if (subjects.has(subject.subject)) {
      invalid(module, `subject "${subject.subject}" is declared twice`);
    }
    subjects.set(subject.subject, subject);
  };

  for (const role of roles) {
    if (role === "admin") continue;
    for (const capability of coreCapabilityDefaults[role]) {
      levels.set(`${role}:${capability}`, CAPABILITY_GRANTED);
    }
  }

  const declareModels = (module: string, models: readonly ModelDefinition[]) => {
    for (const model of models) {
      declare(module, {
        subject: model.subject,
        kind: "model",
        keyAllowed: (model.keyAccess ?? true) && !isKeyForbiddenSubject(model.subject),
        timeline: typeof model.recordPath === "string",
        people: Object.values(model.fields).some(
          (field) => field.type === "relation" && field.target === "core.user",
        ),
      });
      for (const [role, level] of Object.entries(model.permissions ?? {})) {
        if (!isRole(role) || role === "admin") invalid(module, `unknown role "${role}"`);
        levels.set(`${role}:${model.subject}`, level);
      }
    }
  };
  declareModels("core", coreModelDefinitions);

  for (const manifest of manifests) {
    const own = new Set<string>();
    const capabilities = manifest.permissions?.capabilities ?? [];
    const keyAllowed = manifest.permissions?.keyAllowed ?? [];
    for (const name of keyAllowed) {
      if (!capabilities.includes(name)) {
        invalid(manifest.id, `keyAllowed "${name}" is not a capability of the module`);
      }
    }
    declareModels(manifest.id, manifest.models ?? []);
    for (const capability of capabilities) {
      declare(manifest.id, {
        subject: capability,
        kind: "capability",
        keyAllowed: keyAllowed.includes(capability),
        timeline: false,
        people: false,
      });
      own.add(capability);
    }
    for (const [role, defaults] of Object.entries(manifest.permissions?.defaults ?? {})) {
      if (!isRole(role)) invalid(manifest.id, `unknown role "${role}"`);
      for (const [subject, level] of Object.entries(defaults)) {
        if (!own.has(subject)) invalid(manifest.id, `"${subject}" is not declared by the module`);
        if (level !== "none" && level !== CAPABILITY_GRANTED) {
          invalid(manifest.id, `capability "${subject}" takes "none" or "${CAPABILITY_GRANTED}"`);
        }
        levels.set(`${role}:${subject}`, level);
      }
    }
  }

  const rows: RolePermissionRow[] = [];
  for (const role of roles) {
    for (const { subject, kind } of subjects.values()) {
      const full: PermissionLevel = kind === "model" ? "delete" : CAPABILITY_GRANTED;
      const level = role === "admin" ? full : (levels.get(`${role}:${subject}`) ?? "none");
      rows.push({ role, subject, kind, level });
    }
  }
  return {
    subjects: [...subjects.values()].sort((a, b) => byName(a.subject, b.subject)),
    rows: rows.sort((a, b) =>
      a.role === b.role ? byName(a.subject, b.subject) : byName(a.role, b.role),
    ),
  };
}

/** The role rows of computePermissionDefaults. */
export function computeRolePermissions(
  manifests: readonly ModuleManifest[],
  coreModelDefinitions: readonly ModelDefinition[] = coreModels,
): readonly RolePermissionRow[] {
  return computePermissionDefaults(manifests, coreModelDefinitions).rows;
}
