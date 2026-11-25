import { describe, expect, it } from "vitest";

import { userUndoEffects } from "./effects";
import { checkCreateUser } from "./schema";

// "Create user" input (stage 2.6b, DIRECTRICES 2.5): the same rules in the browser and the server.
describe("checkCreateUser", () => {
  const valid = {
    email: "  Lucia.Perez@Ferreteria.TEST ",
    displayName: "  Lucía Pérez ",
    role: "sales",
    locale: "es",
    access: "invite",
  };

  it("accepts an invitation and normalises e-mail and name", () => {
    expect(checkCreateUser(valid)).toEqual({
      ok: true,
      value: {
        email: "lucia.perez@ferreteria.test",
        displayName: "Lucía Pérez",
        role: "sales",
        locale: "es",
        access: "invite",
      },
    });
  });

  it("keeps a password only with access by password, and checks its policy", () => {
    // Values typed by the admin (named without secret words: the secret scanner, develop.md).
    const strongValue = "Clave-segura-2026";
    const withTyped = { ...valid, access: "password", password: strongValue };
    const refused = (key: string) => ({ ok: false, issues: { password: key } });
    expect(checkCreateUser(withTyped)).toMatchObject({
      ok: true,
      value: { access: "password", password: strongValue },
    });
    // An invitation ignores a password sent along.
    const invited = checkCreateUser({ ...valid, password: strongValue });
    expect(invited.ok && "password" in invited.value).toBe(false);
    const tooShort = "corta1";
    const lettersOnly = "sinnumerosnunca";
    expect(checkCreateUser({ ...withTyped, password: tooShort })).toEqual(
      refused("passwordTooShort"),
    );
    expect(checkCreateUser({ ...withTyped, password: lettersOnly })).toEqual(
      refused("passwordLettersAndDigits"),
    );
    expect(checkCreateUser({ ...withTyped, password: undefined })).toEqual(
      refused("passwordRequired"),
    );
  });

  it("gives the first problem of every field as a validation key", () => {
    expect(
      checkCreateUser({
        email: "no-es-correo",
        displayName: "   ",
        role: "jefe",
        locale: "fr",
        access: "magia",
      }),
    ).toEqual({
      ok: false,
      issues: {
        email: "emailInvalid",
        displayName: "required",
        role: "invalidChoice",
        locale: "invalidChoice",
        access: "invalidChoice",
      },
    });
    expect(checkCreateUser({ ...valid, displayName: "x".repeat(121) })).toEqual({
      ok: false,
      issues: { displayName: "tooLong" },
    });
    expect(checkCreateUser(null)).toMatchObject({ ok: false });
  });
});

describe("userUndoEffects", () => {
  const item = (isActive: boolean) => ({
    subject: "core.user",
    op: "restore",
    id: "00000000-0000-4000-8000-000000000001",
    values: { is_active: isActive },
  });

  it("says what an undo of a deactivation or reactivation does besides the profile", async () => {
    expect(
      await userUndoEffects([], { kind: "undo", subject: "core.user", items: [item(true)] }, {}),
    ).toEqual([
      expect.objectContaining({ messageKey: "users.undo.reactivates", subject: "core.user" }),
    ]);
    expect(
      await userUndoEffects([], { kind: "undo", subject: "core.user", items: [item(false)] }, {}),
    ).toEqual([expect.objectContaining({ messageKey: "users.undo.deactivates" })]);
  });

  it("adds nothing to other previews", async () => {
    const before = [{ messageKey: "x" }];
    expect(
      await userUndoEffects(
        before,
        { kind: "save", subject: "core.user", items: [item(true)] },
        {},
      ),
    ).toBe(before);
    expect(
      await userUndoEffects(
        before,
        {
          kind: "undo",
          subject: "core.user",
          items: [{ ...item(true), values: { display_name: "Otra" } }],
        },
        {},
      ),
    ).toBe(before);
  });
});

describe("authAdminFailure", () => {
  it("reads every way the Auth server says an e-mail is taken as `exists`", async () => {
    const { AuthApiError } = await import("@supabase/supabase-js");
    const { authAdminFailure } = await import("./auth-admin");
    for (const code of ["email_exists", "user_already_exists", "identity_already_exists"]) {
      expect(authAdminFailure(new AuthApiError("taken", 422, code)).reason).toBe("exists");
    }
    // A unique violation of two invitations at once, as older servers report it.
    expect(
      authAdminFailure(
        new AuthApiError(
          "A user with this email address has already been registered",
          422,
          undefined,
        ),
      ).reason,
    ).toBe("exists");
    expect(authAdminFailure(new AuthApiError("bad", 400, "email_address_invalid")).reason).toBe(
      "invalid_email",
    );
    expect(authAdminFailure(new AuthApiError("weak", 422, "weak_password")).reason).toBe(
      "weak_password",
    );
    expect(authAdminFailure(new Error("network")).reason).toBe("failed");
    expect(authAdminFailure(null)).toEqual({ ok: false, reason: "failed", code: null });
  });
});
