import { describe, expect, it } from "vitest";

import { validationKeys as fieldValidationKeys } from "@/core/fields/validate";
import es from "@/messages/es.json";

import {
  emailSchema,
  fieldErrorsOf,
  firstIssue,
  forgotPasswordSchema,
  newPasswordSchema,
  passwordPolicy,
  resetPasswordSchema,
  signInSchema,
  validationKeyList,
} from "./schemas";

const strong = "Nueva-clave-2027";

describe("validation keys", () => {
  it("with the field type keys, match the validation namespace of the messages exactly", () => {
    // The namespace is shared with the field type registry (core/fields/validate.ts) and the
    // generated adapters ("notWritable").
    const all = new Set<string>([...validationKeyList, ...fieldValidationKeys, "notWritable"]);
    expect([...all].sort()).toEqual(Object.keys(es.validation).sort());
  });
});

describe("emailSchema", () => {
  it("trims and lower-cases", () => {
    expect(emailSchema.parse("  Ana.Garcia@WooDoo.TEST ")).toBe("ana.garcia@woodoo.test");
  });

  it.each([
    ["", "emailRequired"],
    ["   ", "emailRequired"],
    ["ana", "emailInvalid"],
    ["ana@", "emailInvalid"],
    ["ana@woodoo", "emailInvalid"],
    [`${"a".repeat(250)}@x.es`, "emailInvalid"],
    [42, "emailRequired"],
  ])("refuses %j with %s", (value, key) => {
    expect(firstIssue(emailSchema, value)).toBe(key);
  });
});

describe("signInSchema", () => {
  it("accepts e-mail, password and an optional next", () => {
    expect(
      signInSchema.parse({ email: "ana@woodoo.test", password: "x", next: "/contacts" }),
    ).toEqual({ email: "ana@woodoo.test", password: "x", next: "/contacts" });
  });

  it("does not apply the new-password policy to sign-in", () => {
    expect(signInSchema.safeParse({ email: "ana@woodoo.test", password: "short" }).success).toBe(
      true,
    );
  });

  it("reports each field with its key", () => {
    const parsed = signInSchema.safeParse({ email: "nope", password: "" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(fieldErrorsOf(parsed.error)).toEqual({
        email: ["emailInvalid"],
        password: ["passwordRequired"],
      });
    }
  });
});

describe("forgotPasswordSchema", () => {
  it("needs a valid e-mail", () => {
    expect(forgotPasswordSchema.safeParse({ email: "x" }).success).toBe(false);
    expect(forgotPasswordSchema.parse({ email: "Ana@WooDoo.test" })).toEqual({
      email: "ana@woodoo.test",
    });
  });
});

describe("newPasswordSchema", () => {
  it("accepts letters and digits of the minimum length", () => {
    expect(newPasswordSchema.safeParse(strong).success).toBe(true);
    expect(newPasswordSchema.safeParse("abcdefghij12").success).toBe(true);
  });

  it.each([
    ["", "passwordRequired"],
    ["abc123", "passwordTooShort"],
    ["onlyletterssss", "passwordLettersAndDigits"],
    ["123456789012", "passwordLettersAndDigits"],
    [`a1${"x".repeat(passwordPolicy.max)}`, "passwordTooLong"],
    // 25 four-byte characters: 100 bytes, over the 72-byte limit of Supabase Auth.
    [`a1${"😀".repeat(25)}`, "passwordTooLong"],
  ])("refuses %j with %s", (value, key) => {
    expect(firstIssue(newPasswordSchema, value)).toBe(key);
  });
});

describe("resetPasswordSchema", () => {
  const linkHash = "pkce_0123456789abcdef";

  it("accepts a token and two equal strong passwords", () => {
    expect(
      resetPasswordSchema.safeParse({ tokenHash: linkHash, password: strong, confirm: strong })
        .success,
    ).toBe(true);
  });

  it("reports a mismatch on the confirmation field", () => {
    const parsed = resetPasswordSchema.safeParse({
      tokenHash: linkHash,
      password: strong,
      confirm: `${strong}x`,
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success)
      expect(fieldErrorsOf(parsed.error)).toEqual({ confirm: ["passwordMismatch"] });
  });

  it.each([["short"], ["has spaces in it"], ["<script>"], [""]])(
    "refuses the token %j",
    (tokenHash) => {
      const parsed = resetPasswordSchema.safeParse({
        tokenHash,
        password: strong,
        confirm: strong,
      });
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(fieldErrorsOf(parsed.error).tokenHash).toEqual(["invalid"]);
    },
  );
});
