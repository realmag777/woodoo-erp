// Access keys for MCP and REST (DIRECTRICES 2.6, 10.3). Keys belong to a user, are stored
// hashed, shown once, revocable; their rights are the key's map ∩ the owner's role (app.can).
// Pages come in stages 7 (MCP) and 8 (REST).
import "server-only";

import { withActor, withAnonymous, isDbError, dbErrorCodes, type Actor } from "../db";
import { PermissionError } from "../permissions/errors";

import { generateKey, parseKey, secretMatches, type AccessKeyType } from "./format";
import {
  createKeySchema,
  keyIdSchema,
  keyPermissionsSchema,
  type KeyPermissions,
  type KeyPermissionsInput,
} from "./schema";

export interface AccessKeyInfo {
  readonly id: string;
  readonly userId: string;
  readonly type: AccessKeyType;
  readonly name: string;
  readonly prefix: string;
  readonly permissions: KeyPermissions;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly revokedAt: Date | null;
  /** Set when the owner was deactivated; only the owner re-enables the key (reenableKey). */
  readonly disabledAt: Date | null;
}

export interface CreatedKey {
  readonly key: AccessKeyInfo;
  /** The full key. Shown to the owner once; only its hash is stored. */
  readonly plaintext: string;
}

interface KeyRow {
  id: string;
  user_id: string;
  type: AccessKeyType;
  name: string;
  prefix: string;
  permissions: unknown;
  created_at: Date;
  last_used_at: Date | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  disabled_at: Date | null;
}

function toInfo(row: KeyRow): AccessKeyInfo {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    name: row.name,
    prefix: row.prefix,
    permissions: keyPermissionsSchema.parse(row.permissions),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    disabledAt: row.disabled_at,
  };
}

const MAX_PREFIX_ATTEMPTS = 3;

/**
 * Creates a key for `owner` (a person — agents and integrations cannot mint keys). Returns
 * the plaintext once. Throws PermissionError `invalid_input` on bad input and `forbidden` when
 * the database refuses (RLS: not a person, inactive user).
 */
export async function createKey(
  owner: Actor,
  type: AccessKeyType,
  name: string,
  permissions: KeyPermissionsInput = {},
  options: { expiresAt?: Date | null } = {},
): Promise<CreatedKey> {
  const parsed = createKeySchema.safeParse({
    type,
    name,
    permissions,
    expiresAt: options.expiresAt ?? null,
  });
  if (!parsed.success) {
    throw new PermissionError("invalid_input", {
      issues: parsed.error.issues.map((issue) => issue.path.join(".") || issue.code),
    });
  }
  if (owner.kind !== "human") throw new PermissionError("forbidden", { subject: "access_keys" });
  const input = parsed.data;
  const models = Object.keys(input.permissions.models);
  const capabilities = Object.keys(input.permissions.capabilities);

  for (let attempt = 1; ; attempt++) {
    const generated = generateKey(input.type);
    try {
      const [row] = await withActor(owner, async (tx) => {
        // Only models and capabilities declared as usable by keys
        // (app.core_permission_subjects, written by the permission sync).
        const declared = await tx<{ subject: string; kind: string; key_allowed: boolean }[]>`
          select subject, kind, key_allowed from app.core_permission_subjects
        `;
        const isModel = (name: string) =>
          declared.some((s) => s.subject === name && s.kind === "model" && s.key_allowed);
        const isKeyCapability = (name: string) =>
          declared.some((s) => s.subject === name && s.kind === "capability" && s.key_allowed);
        const issues = [
          ...models.filter((name) => !isModel(name)).map((name) => `permissions.models.${name}`),
          ...capabilities
            .filter((name) => !isKeyCapability(name))
            .map((name) => `permissions.capabilities.${name}`),
        ];
        if (issues.length > 0) throw new PermissionError("invalid_input", { issues });
        return tx<KeyRow[]>`
          insert into app.core_access_keys
            (user_id, type, name, prefix, secret_hash, permissions, expires_at)
          values (
            ${owner.userId}, ${input.type}, ${input.name}, ${generated.prefix},
            ${generated.secretHash}, ${tx.json(input.permissions)}, ${input.expiresAt}
          )
          returning id, user_id, type, name, prefix, permissions, created_at, last_used_at,
            expires_at, revoked_at, disabled_at
        `;
      });
      if (!row) throw new Error("insert returned no row");
      return { key: toInfo(row), plaintext: generated.plaintext };
    } catch (error) {
      // Two keys with the same random prefix: practically impossible, but retry.
      if (isDbError(error, dbErrorCodes.uniqueViolation) && attempt < MAX_PREFIX_ATTEMPTS) continue;
      if (isDbError(error, dbErrorCodes.insufficientPrivilege)) {
        throw new PermissionError("forbidden", { subject: "access_keys" }, { cause: error });
      }
      throw error;
    }
  }
}

/**
 * The actor a presented key acts as, or null: wrong format, wrong type, unknown prefix, wrong
 * secret, revoked, expired, disabled (its owner was deactivated), or owner inactive. Runs before authentication (role anon); the
 * secret is compared in constant time against the stored hash.
 */
export async function verifyKey(
  plaintext: string,
  expectedType: AccessKeyType,
): Promise<Actor | null> {
  const parsed = typeof plaintext === "string" ? parseKey(plaintext) : null;
  if (!parsed || parsed.type !== expectedType) return null;

  const [row] = await withAnonymous(
    (tx) =>
      tx<
        {
          id: string;
          user_id: string;
          type: AccessKeyType;
          name: string;
          secret_hash: Uint8Array;
          usable: boolean;
        }[]
      >`select id, user_id, type, name, secret_hash, usable from app.access_key_lookup(${parsed.prefix})`,
  );
  // Compare even when no key matched, so timing does not tell whether a prefix exists.
  const matches = secretMatches(row?.secret_hash ?? Buffer.alloc(32), parsed.secret);
  if (!row || !matches || !row.usable || row.type !== expectedType) return null;

  const actor: Actor = {
    kind: expectedType === "mcp" ? "agent" : "integration",
    userId: row.user_id,
    keyId: row.id,
    keyName: row.name,
  };
  await withActor(actor, (tx) => tx`select app.access_key_touch()`);
  return actor;
}

/** Revokes a key. Owners revoke their own; `users` revokes any. False when not found / not allowed. */
export async function revokeKey(actor: Actor, keyId: string): Promise<boolean> {
  if (!keyIdSchema.safeParse(keyId).success) return false;
  try {
    const rows = await withActor(
      actor,
      (tx) => tx`
        update app.core_access_keys set revoked_at = now()
        where id = ${keyId} and revoked_at is null
        returning id
      `,
    );
    return rows.length === 1;
  } catch (error) {
    if (isDbError(error, dbErrorCodes.insufficientPrivilege)) return false;
    throw error;
  }
}

/**
 * Re-enables a key that was disabled when its owner was deactivated (DIRECTRICES 2.6): only the
 * owner, in person and active again (the database checks the same). False when not found, not
 * disabled or not allowed. The key pages of stages 7 and 8 offer it.
 */
export async function reenableKey(actor: Actor, keyId: string): Promise<boolean> {
  if (!keyIdSchema.safeParse(keyId).success || actor.kind !== "human") return false;
  try {
    const rows = await withActor(
      actor,
      (tx) => tx`
        update app.core_access_keys set disabled_at = null
        where id = ${keyId} and user_id = ${actor.userId} and disabled_at is not null
        returning id
      `,
    );
    return rows.length === 1;
  } catch (error) {
    if (isDbError(error, dbErrorCodes.insufficientPrivilege)) return false;
    throw error;
  }
}

/** The acting person's own keys, newest first. Never the hash. */
export async function listOwnKeys(actor: Actor): Promise<AccessKeyInfo[]> {
  const rows = await withActor(
    actor,
    (tx) => tx<KeyRow[]>`
      select id, user_id, type, name, prefix, permissions, created_at, last_used_at, expires_at,
        revoked_at, disabled_at
      from app.core_access_keys
      where user_id = ${actor.userId}
      order by created_at desc
    `,
  );
  return rows.map(toInfo);
}
