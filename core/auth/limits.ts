// Rate limits of the auth forms (DIRECTRICES 14.3), counted in Postgres by core/rate-limit.
// Each attempt counts against every bucket of its form; any bucket over its limit refuses it.
// Bucket names hold e-mail addresses and IPs, but core/rate-limit stores only their sha256.

export interface Limit {
  readonly max: number;
  readonly windowSeconds: number;
}

export const authLimits = {
  /** Sign-in: 5 per 5 min for one e-mail from one IP, 20 per 5 min per IP, and 10 per 15 min
   *  per e-mail from anywhere (a changing client IP cannot lift the per-account limit). */
  signInEmailIp: { max: 5, windowSeconds: 300 },
  signInIp: { max: 20, windowSeconds: 300 },
  signInEmail: { max: 10, windowSeconds: 900 },
  /** Password reset request: 3 per 15 min per e-mail, 10 per 15 min per IP. */
  resetRequestEmail: { max: 3, windowSeconds: 900 },
  resetRequestIp: { max: 10, windowSeconds: 900 },
  /** Setting the new password from the e-mail link: 10 per 15 min per IP. */
  resetConfirmIp: { max: 10, windowSeconds: 900 },
} as const satisfies Record<string, Limit>;

export type AuthLimitName = keyof typeof authLimits;

export interface BucketHit {
  readonly bucket: string;
  readonly limit: Limit;
}

/** Buckets counted for one sign-in attempt. `email` is already normalised (lower case). */
export function signInBuckets(email: string, ip: string): BucketHit[] {
  return [
    { bucket: `auth:signin:email-ip:${email}|${ip}`, limit: authLimits.signInEmailIp },
    { bucket: `auth:signin:ip:${ip}`, limit: authLimits.signInIp },
    { bucket: `auth:signin:email:${email}`, limit: authLimits.signInEmail },
  ];
}

/** Buckets counted for one password reset request. */
export function resetRequestBuckets(email: string, ip: string): BucketHit[] {
  return [
    { bucket: `auth:reset:email:${email}`, limit: authLimits.resetRequestEmail },
    { bucket: `auth:reset:ip:${ip}`, limit: authLimits.resetRequestIp },
  ];
}

/** Buckets counted for one new-password submission. */
export function resetConfirmBuckets(ip: string): BucketHit[] {
  return [{ bucket: `auth:reset-confirm:ip:${ip}`, limit: authLimits.resetConfirmIp }];
}
