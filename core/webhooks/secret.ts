// Webhook secrets and signatures (DIRECTRICES 10.5, 2.1): a random signing secret per webhook,
// shown once and stored encrypted with AES-256-GCM under a key from the environment
// (WEBHOOK_SECRET_KEY, never in the repository); each delivery is signed with HMAC-SHA256 over
// `<timestamp>.<body>` and sent as `X-WooDoo-Signature: t=<timestamp>,v1=<hex>`. The timestamp
// lets a receiver refuse replays (README "Webhooks").
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";

import { base62 } from "../keys/format";

export const SIGNATURE_HEADER = "X-WooDoo-Signature";
const SECRET_PREFIX = "whsec_";
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A new signing secret: `whsec_` + 43 base62 characters (256 bits). */
export function generateWebhookSecret(): string {
  return `${SECRET_PREFIX}${base62(randomBytes(32), 43)}`;
}

/** The 32-byte encryption key from the environment variable's text. */
export function encryptionKey(source = process.env.WEBHOOK_SECRET_KEY): Buffer {
  if (!source || source.length < 32) {
    throw new Error("WEBHOOK_SECRET_KEY must be set (at least 32 characters)");
  }
  return createHash("sha256").update(source, "utf8").digest();
}

/** iv (12) | tag (16) | ciphertext. */
export function encryptSecret(secret: string, key: Buffer = encryptionKey()): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptSecret(stored: Uint8Array, key: Buffer = encryptionKey()): string {
  const data = Buffer.from(stored);
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, IV_BYTES));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(data.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

/** The signature header's value for `body` sent at `timestamp` (seconds). */
export function signatureHeader(secret: string, timestamp: number, body: string): string {
  const digest = createHmac("sha256", secret).update(`${timestamp}.${body}`, "utf8").digest("hex");
  return `t=${timestamp},v1=${digest}`;
}
