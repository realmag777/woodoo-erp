// The TypeScript side of app.can (DIRECTRICES 2.4, 2.6): for UI decisions and early refusal.
// It asks the database, so there is one source of truth; RLS enforces the same rule on every
// query anyway. Results are cached per actor object, and core/auth creates one actor object per
// request, so the cache lives exactly as long as the request.
import "server-only";

import { withActor, type Actor, type Tx } from "../db";

import { PermissionError } from "./errors";
import {
  CAPABILITY_GRANTED,
  type Permission,
  type PermissionChecker,
  type RequiredLevel,
} from "./types";

/** app.can inside a transaction that already runs as the actor. */
export async function canInTransaction(
  tx: Tx,
  subject: string,
  level: RequiredLevel,
): Promise<boolean> {
  const [row] = await tx<{ allowed: boolean }[]>`select app.can(${subject}, ${level}) as allowed`;
  return row?.allowed === true;
}

type Check = (actor: Actor, subject: string, level: RequiredLevel) => Promise<boolean>;

const checkInDatabase: Check = (actor, subject, level) =>
  withActor(actor, (tx) => canInTransaction(tx, subject, level));

/** A `can` with its own per-actor cache. Exported for tests; use `can`. */
export function createCan(check: Check = checkInDatabase) {
  const cache = new WeakMap<Actor, Map<string, Promise<boolean>>>();
  return (actor: Actor, subject: string, level: RequiredLevel): Promise<boolean> => {
    let results = cache.get(actor);
    if (!results) {
      results = new Map();
      cache.set(actor, results);
    }
    const key = `${subject}\u0000${level}`;
    const cached = results.get(key);
    if (cached) return cached;
    const result = check(actor, subject, level);
    results.set(key, result);
    // A failed check (e.g. the database is down) is not remembered.
    result.catch(() => results.delete(key));
    return result;
  };
}

/** May `actor` do `level` on `subject` (a model or capability)? */
export const can = createCan();

/** May `actor` use a capability (settings, users, modules, audit, custom_fields, bulk, undo…)? */
export function hasCapability(actor: Actor, capability: string): Promise<boolean> {
  return can(actor, capability, CAPABILITY_GRANTED);
}

/** Throws PermissionError `forbidden` unless `actor` may do `level` on `subject`. */
export async function requirePermission(
  actor: Actor,
  subject: string,
  level: RequiredLevel,
): Promise<void> {
  if (!(await can(actor, subject, level))) {
    throw new PermissionError("forbidden", { subject, level });
  }
}

/** The PermissionChecker port (slots, module registry) backed by `can`. */
export function createPermissionChecker<Ctx>(actorOf: (ctx: Ctx) => Actor): PermissionChecker<Ctx> {
  return {
    can: (ctx: Ctx, permission: Permission) =>
      can(actorOf(ctx), permission.subject, permission.level),
  };
}
