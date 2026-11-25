// Permission vocabulary shared by slots, manifests, the database (app.can) and access keys.

/** Levels per model, each including the previous ones (DIRECTRICES 2.6). */
export const permissionLevels = ["none", "read", "write", "delete"] as const;
export type PermissionLevel = (typeof permissionLevels)[number];

/** A level that can be asked for: asking for "none" is never meaningful. */
export type RequiredLevel = Exclude<PermissionLevel, "none">;

/** User roles (SPEC). Mirrored by the SQL domain app.user_role. */
export const roles = ["admin", "manager", "sales", "warehouse", "readonly"] as const;
export type Role = (typeof roles)[number];

/** The core's own capabilities (non-model permissions). Modules add theirs by name. */
export const coreCapabilities = [
  "settings",
  "users",
  "modules",
  "audit",
  "custom_fields",
  "bulk",
  "undo",
] as const;
export type CoreCapability = (typeof coreCapabilities)[number];

/**
 * Admin capabilities of the core: only people have them, never an access key (DIRECTRICES 2.6).
 * Mirrored in app.can and in a check constraint of app.core_permission_subjects.
 */
export const keyForbiddenCapabilities = ["users", "settings", "modules", "audit"] as const;

/**
 * Every subject no access key may carry: the admin capabilities, the user records (`core.user`:
 * write on it sets roles), the company settings (`core.settings`), the module states
 * (`core.module_state`) and the role permissions (`core.role_permission`). Mirrored by name in
 * app.can and in the same check constraint.
 */
export const keyForbiddenSubjects = [
  ...keyForbiddenCapabilities,
  "core.user",
  "core.settings",
  "core.module_state",
  "core.role_permission",
] as const;

/**
 * A capability is stored with this level when granted ("none" when not), so one function,
 * app.can(subject, level), answers both models and capabilities.
 */
export const CAPABILITY_GRANTED = "write" satisfies RequiredLevel;

/** What a UI entry or action requires: a model or capability name and the minimum level. */
export interface Permission {
  readonly subject: string;
  readonly level: RequiredLevel;
}

/**
 * Port for permission checks. `Ctx` identifies who is asking (the actor and request).
 * core/permissions implements it with app.can inside the actor's transaction; tests use a fake.
 */
export interface PermissionChecker<Ctx> {
  can(ctx: Ctx, permission: Permission): boolean | Promise<boolean>;
}
