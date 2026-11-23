// Permission vocabulary shared by slots, manifests and (from 2.2) the permission service.

/** Levels per model, each including the previous ones (DIRECTRICES 2.6). */
export const permissionLevels = ["none", "read", "write", "delete"] as const;
export type PermissionLevel = (typeof permissionLevels)[number];

/** What a UI entry or action requires: a model or capability name and the minimum level. */
export interface Permission {
  readonly subject: string;
  readonly level: Exclude<PermissionLevel, "none">;
}

/**
 * Port for permission checks. `Ctx` identifies who is asking (the actor and request).
 * Stage 2.2 implements it with `app.can` inside the actor's transaction; tests use a fake.
 */
export interface PermissionChecker<Ctx> {
  can(ctx: Ctx, permission: Permission): boolean | Promise<boolean>;
}
