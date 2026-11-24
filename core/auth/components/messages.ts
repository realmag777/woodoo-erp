"use client";

// Turns the validation keys of core/auth/schemas.ts into text in the active language.
import { useTranslations } from "next-intl";

import { passwordPolicy, type FieldErrors, type ValidationKey } from "../schemas";

export function useValidationText() {
  const t = useTranslations("validation");
  const text = (key: ValidationKey | null | undefined): string | null =>
    key ? t(key, { min: passwordPolicy.min, max: passwordPolicy.max }) : null;
  /** Server field errors in the shape Base UI <Form errors> expects: field → messages. */
  const fieldErrors = (errors: FieldErrors | undefined): Record<string, string[]> =>
    Object.fromEntries(
      Object.entries(errors ?? {}).map(([field, keys]) => [
        field,
        (keys ?? []).map((key) => text(key) ?? ""),
      ]),
    );
  return { text, fieldErrors };
}
