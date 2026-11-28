// Transactions as someone (DIRECTRICES 2.7). Every query of the server runs inside one of:
// - withActor: as role `authenticated` with the acting user's claims → RLS applies;
// - withAnonymous: as role `anon`, before authentication → only the few functions granted to
//   anon (rate limiter, key lookup, module states); no table at all;
// - withSystem: as the connection's own role, bypassing RLS — system jobs only, each listed in
//   docs/service-role-usage.md (a test fails on any other call site).
import "server-only";

import { z } from "zod";

import { logger } from "../logger";

import { applyActor, setLocal, type Actor } from "./actor";
import { sqlClient, type Tx } from "./client";

function transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  // postgres.js types the result as UnwrapPromiseArray<T>; for a Promise<T> callback it is T.
  return sqlClient().begin(fn) as Promise<T>;
}

/** Runs `fn` in a transaction as `actor`, under Row Level Security. */
export function withActor<T>(actor: Actor, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(async (tx) => {
    await applyActor(tx, actor);
    return fn(tx);
  });
}

/** Runs `fn` in a transaction as role `anon`: for checks before authentication. */
export function withAnonymous<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return transaction(async (tx) => {
    await tx`set local role anon`;
    return fn(tx);
  });
}

/**
 * The system jobs allowed to bypass RLS. Each one is listed, with its call site, in
 * docs/service-role-usage.md; tests/security/with-system-guard.test.ts keeps both in sync.
 */
export const systemJobs = [
  "permissions-sync",
  "session-lookup",
  "demo-users-seed",
  "company-logo-store",
  "company-logo-read",
  "users-create",
  "users-password-reset",
  "modules-seed",
  "record-image-store",
  "record-image-read",
  "uploads-cleanup",
  "webhooks-deliver",
] as const;
export type SystemJob = (typeof systemJobs)[number];

const systemJobSchema = z.enum(systemJobs);

// Jobs that run on every request log at debug level, so the log is not one line per page view.
const perRequestJobs: ReadonlySet<SystemJob> = new Set([
  "session-lookup",
  "company-logo-read",
  "record-image-read",
]);

/**
 * Runs `fn` in a transaction as the connection's own role, which bypasses RLS. Only for jobs
 * without an acting user. The transaction carries actor type `system` and the job name, so
 * audit triggers (2.3) record who wrote (DIRECTRICES 3.4).
 */
export async function withSystem<T>(job: SystemJob, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const parsed = systemJobSchema.parse(job);
  (perRequestJobs.has(parsed) ? logger.debug : logger.info)("system job", { job: parsed });
  return transaction(async (tx) => {
    await setLocal(tx, { "app.actor_type": "system", "app.system_job": parsed });
    return fn(tx);
  });
}
