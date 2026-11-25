// The shell's language switch (DIRECTRICES 4.3, 1.9): a signed-in person's choice goes into their
// profile through the record service's own-record path (`saveOwn`, operation kind profile_self:
// their row, the `locale` field, no write on core.user needed, audited as them). The cookie is set
// too, so the sign-in page keeps the language after signing out. A guest only gets the cookie.
//
// No "Undo" toast: switching back is the same one click, and the page already re-renders in the
// new language; the operation stays in the history like any other (its author may undo it there).
import type { Actor } from "../db/actor";
import { isLocale, type Locale } from "../i18n/config";

export type LanguageSwitchResult =
  | { readonly status: "saved"; readonly locale: Locale }
  | { readonly status: "invalid" }
  | { readonly status: "error" };

export interface LanguageSwitchDeps {
  /** The signed-in person, or null for a guest. */
  readonly actor: (Actor & { kind: "human" }) | null;
  readonly saveOwn: (actor: Actor, subject: string, values: unknown) => Promise<unknown>;
  readonly setCookie: (locale: Locale) => Promise<void>;
  readonly onError?: (error: unknown) => void;
}

export const PROFILE_SUBJECT = "core.user";

export async function switchLanguage(
  deps: LanguageSwitchDeps,
  input: unknown,
): Promise<LanguageSwitchResult> {
  if (!isLocale(input)) return { status: "invalid" };
  try {
    if (deps.actor) await deps.saveOwn(deps.actor, PROFILE_SUBJECT, { locale: input });
    await deps.setCookie(input);
    return { status: "saved", locale: input };
  } catch (error) {
    deps.onError?.(error);
    return { status: "error" };
  }
}
