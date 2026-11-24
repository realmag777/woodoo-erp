// Access key format (DIRECTRICES 2.6): wd_<mcp|rest>_<prefix>_<secret>.
// - prefix: 8 random base62 characters, unique, stored in clear to find the key;
// - secret: 32 random bytes in base62 (43 characters), stored only as sha256.
// The format is reported by the secret scanner (.gitleaks.toml rule `woodoo-access-key`) and
// redacted by the logger.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const accessKeyTypes = ["mcp", "rest"] as const;
export type AccessKeyType = (typeof accessKeyTypes)[number];

export const KEY_PREFIX_LENGTH = 8;
export const KEY_SECRET_LENGTH = 43; // ceil(256 / log2(62))

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** The whole key, anchored. Kept in sync with the gitleaks rule by a unit test. */
export const ACCESS_KEY_PATTERN = new RegExp(
  `^wd_(mcp|rest)_([0-9A-Za-z]{${KEY_PREFIX_LENGTH}})_([0-9A-Za-z]{${KEY_SECRET_LENGTH}})$`,
);

/** Base62 of a byte string, left-padded to `length` characters. */
export function base62(bytes: Uint8Array, length: number): string {
  let value = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let text = "";
  while (value > 0n) {
    text = ALPHABET[Number(value % 62n)] + text;
    value /= 62n;
  }
  return text.padStart(length, ALPHABET[0]);
}

/** 8 base62 characters without modulo bias (rejection sampling). */
export function randomPrefix(): string {
  let prefix = "";
  while (prefix.length < KEY_PREFIX_LENGTH) {
    for (const byte of randomBytes(KEY_PREFIX_LENGTH * 2)) {
      if (byte < 248 && prefix.length < KEY_PREFIX_LENGTH) prefix += ALPHABET[byte % 62];
    }
  }
  return prefix;
}

export interface GeneratedKey {
  readonly plaintext: string;
  readonly prefix: string;
  readonly secretHash: Buffer;
}

export function hashSecret(secret: string): Buffer {
  return createHash("sha256").update(secret, "utf8").digest();
}

export function generateKey(type: AccessKeyType): GeneratedKey {
  const prefix = randomPrefix();
  const secret = base62(randomBytes(32), KEY_SECRET_LENGTH);
  return { plaintext: `wd_${type}_${prefix}_${secret}`, prefix, secretHash: hashSecret(secret) };
}

export interface ParsedKey {
  readonly type: AccessKeyType;
  readonly prefix: string;
  readonly secret: string;
}

/** Splits a presented key; null when it does not have the exact format. */
export function parseKey(plaintext: string): ParsedKey | null {
  const match = ACCESS_KEY_PATTERN.exec(plaintext);
  if (!match) return null;
  const [, type, prefix, secret] = match as unknown as [string, AccessKeyType, string, string];
  return { type, prefix, secret };
}

/** Constant-time comparison of a presented secret with a stored hash. */
export function secretMatches(storedHash: Uint8Array, secret: string): boolean {
  const presented = hashSecret(secret);
  const stored = Buffer.from(storedHash);
  // Both are sha256 digests; a stored value of another length is never equal.
  if (stored.length !== presented.length) return false;
  return timingSafeEqual(stored, presented);
}
