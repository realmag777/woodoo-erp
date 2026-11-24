// Confirmation tokens (DIRECTRICES 6.3): 32 random bytes, shown once; only their sha256 is
// stored with the preview. Format: wdc_<43 base64url characters>.
import { createHash, randomBytes } from "node:crypto";

import { canonicalJson } from "../records/values";

const PREFIX = "wdc_";
const format = /^wdc_[A-Za-z0-9_-]{43}$/;

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest();

export interface NewConfirmation {
  /** Given to the caller once. */
  readonly plaintext: string;
  readonly hash: Buffer;
}

export function newConfirmation(): NewConfirmation {
  const plaintext = PREFIX + randomBytes(32).toString("base64url");
  return { plaintext, hash: sha256(plaintext) };
}

/** The stored hash of a presented token; null when it is not a token at all. */
export function confirmationHash(presented: unknown): Buffer | null {
  if (typeof presented !== "string" || !format.test(presented)) return null;
  return sha256(presented);
}

/** sha256 of a change set's canonical JSON (key order does not matter, jsonb reorders). */
export function changeSetHash(changeSet: unknown): Buffer {
  return sha256(canonicalJson(changeSet));
}
