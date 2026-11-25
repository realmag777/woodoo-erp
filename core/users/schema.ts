// Input of "Create user" (Settings > Users, DIRECTRICES 2.5): checked in the browser as the
// admin types and always again on the server. Issue messages are keys of the `validation`
// namespace (DIRECTRICES 4.1). Zod Mini: it ships to the browser (core/lib/zod.ts).
import "@/core/lib/zod";
import * as z from "zod/mini";

import { emailSchema, newPasswordSchema, type ValidationKey } from "../auth/schemas";
import { locales, type Locale } from "../i18n/config";
import { roles, type Role } from "../permissions/types";

const issue = (key: ValidationKey) => ({ error: key });

/** How the new person gets a password: typed by the admin, or chosen by them from an e-mail. */
export const accessModes = ["invite", "password"] as const;
export type AccessMode = (typeof accessModes)[number];

export const DISPLAY_NAME_MAX = 120;

export const displayNameSchema = z
  .string(issue("required"))
  .check(
    z.trim(),
    z.minLength(1, issue("required")),
    z.maxLength(DISPLAY_NAME_MAX, issue("tooLong")),
  );

const baseSchema = z.object({
  email: emailSchema,
  displayName: displayNameSchema,
  role: z.enum(roles, issue("invalidChoice")),
  locale: z.enum(locales, issue("invalidChoice")),
  access: z.enum(accessModes, issue("invalidChoice")),
});

export interface CreateUserInput {
  readonly email: string;
  readonly displayName: string;
  readonly role: Role;
  readonly locale: Locale;
  readonly access: AccessMode;
  /** Only with access "password". */
  readonly password?: string;
}

export type CreateUserIssues = Partial<Record<keyof CreateUserInput, ValidationKey>>;

export type CreateUserCheck =
  | { readonly ok: true; readonly value: CreateUserInput }
  | { readonly ok: false; readonly issues: CreateUserIssues };

/** The validation key of an issue (its message), or "invalid". */
function keyOf(issue: { readonly message?: string } | undefined): ValidationKey {
  return (issue?.message as ValidationKey | undefined) || "invalid";
}

/** Validates the create form: the first problem of each field, as a validation key. */
export function checkCreateUser(raw: unknown): CreateUserCheck {
  const issues: CreateUserIssues = {};
  const parsed = z.safeParse(baseSchema, raw);
  if (!parsed.success) {
    for (const item of parsed.error.issues) {
      const field = String(item.path[0] ?? "") as keyof CreateUserInput;
      issues[field] ??= keyOf(item);
    }
  }
  const password =
    raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>).password : undefined;
  const access = parsed.success ? parsed.data.access : undefined;
  if (access === "password") {
    const checked = z.safeParse(newPasswordSchema, password);
    if (!checked.success) {
      issues.password = keyOf(checked.error.issues[0]);
    }
  }
  if (!parsed.success || Object.keys(issues).length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: {
      ...parsed.data,
      ...(access === "password" ? { password: password as string } : {}),
    },
  };
}
