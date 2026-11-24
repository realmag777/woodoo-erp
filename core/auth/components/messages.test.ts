// Validation keys from the server turned into text for the auth forms. next-intl's translator is
// replaced by one that echoes the key and its values, so the test sees exactly what is asked.
// The hook keeps no React state (only useTranslations, mocked), so it runs outside a render.
import { describe, expect, it, vi } from "vitest";

const namespaces = vi.hoisted(() => [] as string[]);
vi.mock("next-intl", () => ({
  useTranslations: (namespace: string) => {
    namespaces.push(namespace);
    return (key: string, values: Record<string, unknown>) => `${key}:${JSON.stringify(values)}`;
  },
}));

import { passwordPolicy } from "../schemas";

import { useValidationText } from "./messages";

const limits = JSON.stringify({ min: passwordPolicy.min, max: passwordPolicy.max });

describe("useValidationText", () => {
  it("reads from the validation messages", () => {
    useValidationText();
    expect(namespaces).toContain("validation");
  });

  it("translates a key with the password policy limits as values", () => {
    expect(useValidationText().text("passwordTooShort")).toBe(`passwordTooShort:${limits}`);
  });

  it.each([null, undefined])("gives no text for %s", (key) => {
    expect(useValidationText().text(key)).toBeNull();
  });

  it("turns server field errors into the shape <Form errors> expects", () => {
    expect(
      useValidationText().fieldErrors({ email: ["emailRequired"], password: undefined }),
    ).toEqual({ email: [`emailRequired:${limits}`], password: [] });
  });

  it("gives no field errors when the server sent none", () => {
    expect(useValidationText().fieldErrors(undefined)).toEqual({});
  });
});
