// Input schemas of the auth forms (DIRECTRICES 2.5). The same schemas validate on the client (as
// the user types) and on the server (always). Issue messages are keys of the `validation`
// namespace in messages/*.json, translated where they are shown (DIRECTRICES 4.1).
//
// Written with Zod Mini because they ship to the browser (see core/lib/zod.ts).
import "@/core/lib/zod";
import * as z from "zod/mini";

import type { Messages } from "@/messages";

export type ValidationKey = keyof Messages["validation"];

/**
 * Password policy, mirrored in supabase/config.toml ([auth] minimum_password_length, and
 * password_requirements set to letters and digits). 72 bytes is the bcrypt limit of Supabase Auth.
 */
export const passwordPolicy = { min: 12, max: 72 } as const;

const issue = (key: ValidationKey) => ({ error: key });

export const emailSchema = z.pipe(
  z
    .string(issue("emailRequired"))
    .check(
      z.trim(),
      z.toLowerCase(),
      z.minLength(1, issue("emailRequired")),
      z.maxLength(254, issue("emailInvalid")),
    ),
  z.email(issue("emailInvalid")),
);

/** Signing in checks presence only: the policy is for new passwords, and must not leak here. */
const currentPasswordSchema = z
  .string(issue("passwordRequired"))
  .check(z.minLength(1, issue("passwordRequired")), z.maxLength(1024, issue("passwordRequired")));

const utf8Length = (value: string) => new TextEncoder().encode(value).length;

export const newPasswordSchema = z.string(issue("passwordRequired")).check(
  z.minLength(1, issue("passwordRequired")),
  z.minLength(passwordPolicy.min, issue("passwordTooShort")),
  z.refine((value) => utf8Length(value) <= passwordPolicy.max, issue("passwordTooLong")),
  z.refine(
    (value) => /[A-Za-z]/.test(value) && /[0-9]/.test(value),
    issue("passwordLettersAndDigits"),
  ),
);

export const signInSchema = z.object({
  email: emailSchema,
  password: currentPasswordSchema,
  next: z.optional(z.string().check(z.maxLength(2048))),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

/**
 * The e-mail links that lead to /reset-password: a password reset ("recovery") and the
 * password-setup e-mail of a user an administrator created ("invite", core/users).
 */
export const passwordLinkTypes = ["recovery", "invite"] as const;
export type PasswordLinkType = (typeof passwordLinkTypes)[number];

export const resetPasswordSchema = z
  .object({
    // The token_hash from the e-mail link (hex, "pkce_" prefixed for PKCE flows).
    tokenHash: z
      .string(issue("invalid"))
      .check(z.regex(/^[A-Za-z0-9_-]{8,512}$/, issue("invalid"))),
    kind: z.optional(z.enum(passwordLinkTypes, issue("invalid"))),
    password: newPasswordSchema,
    confirm: z.string(issue("passwordRequired")).check(z.minLength(1, issue("passwordRequired"))),
  })
  .check(
    z.refine((value) => value.password === value.confirm, {
      ...issue("passwordMismatch"),
      path: ["confirm"],
    }),
  );

/** Field name → validation keys, from a failed parse (first issue per field first). */
export type FieldErrors = Partial<Record<string, ValidationKey[]>>;

export const validationKeyList = [
  "emailRequired",
  "emailInvalid",
  "passwordRequired",
  "passwordTooShort",
  "passwordTooLong",
  "passwordLettersAndDigits",
  "passwordMismatch",
  "invalid",
] as const satisfies readonly ValidationKey[];

const validationKeys = new Set<string>(validationKeyList);

export function isValidationKey(value: unknown): value is ValidationKey {
  return typeof value === "string" && validationKeys.has(value);
}

export function fieldErrorsOf(error: z.core.$ZodError): FieldErrors {
  const result: FieldErrors = {};
  for (const item of error.issues) {
    const field = String(item.path[0] ?? "");
    const key = isValidationKey(item.message) ? item.message : "invalid";
    const list = (result[field] ??= []);
    if (!list.includes(key)) list.push(key);
  }
  return result;
}

/** The first validation key for one value, or null when it is valid (client-side checks). */
export function firstIssue(schema: z.core.$ZodType, value: unknown): ValidationKey | null {
  const parsed = z.safeParse(schema, value);
  if (parsed.success) return null;
  const message = parsed.error.issues[0]?.message;
  return isValidationKey(message) ? message : "invalid";
}
