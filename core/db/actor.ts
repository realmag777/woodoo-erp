// Who acts in a transaction (DIRECTRICES 2.7, 3.4): a person, an agent (MCP key) or an
// integration (REST key). Every request reaches the database as one of them, under RLS.
import { z } from "zod";

import type { Tx } from "./client";

export type Actor =
  | { readonly kind: "human"; readonly userId: string }
  | {
      readonly kind: "agent" | "integration";
      readonly userId: string;
      readonly keyId: string;
      readonly keyName: string;
    };

export type ActorKind = Actor["kind"];

const keyName = z.string().trim().min(1).max(100);

export const actorSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("human"), userId: z.uuid() }),
  z.strictObject({ kind: z.literal("agent"), userId: z.uuid(), keyId: z.uuid(), keyName }),
  z.strictObject({ kind: z.literal("integration"), userId: z.uuid(), keyId: z.uuid(), keyName }),
]);

/** The transaction settings for an actor; read by auth.uid(), app.can and (2.3) audit triggers. */
export function actorSettings(actor: Actor): Record<string, string> {
  return {
    "request.jwt.claims": JSON.stringify({
      sub: actor.userId,
      role: "authenticated",
      aud: "authenticated",
    }),
    "app.actor_type": actor.kind,
    "app.key_id": actor.kind === "human" ? "" : actor.keyId,
    "app.key_name": actor.kind === "human" ? "" : actor.keyName,
    "app.operation_id": "", // set by app.operation_begin / operation_resume (core/records)
  };
}

/**
 * Switches the current transaction to the actor: role `authenticated` plus the actor's
 * settings, all transaction-local (SET LOCAL / set_config(..., true)), so nothing outlives the
 * transaction on a pooled connection.
 */
export async function applyActor(tx: Tx, actor: Actor): Promise<void> {
  const settings = actorSettings(actorSchema.parse(actor));
  await tx`set local role authenticated`;
  await setLocal(tx, settings);
}

/** Sets transaction-local settings with bound parameters, one statement. */
export async function setLocal(tx: Tx, settings: Record<string, string>): Promise<void> {
  const entries = Object.entries(settings);
  if (entries.length === 0) return;
  const rows = entries.map(([name, value]) => ({ name, value }));
  await tx`
    select set_config(s.name, s.value, true)
    from jsonb_to_recordset(${tx.json(rows)}) as s(name text, value text)
  `;
}
