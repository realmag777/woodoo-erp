"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Field, FieldDescription, FieldError, FieldLabel, Form } from "@/core/ui/field";
import { buttonVariants } from "@/core/ui/button";
import { Input } from "@/core/ui/input";

import { resetPasswordAction } from "../actions";
import { initialFormState, type AuthErrorKey } from "../form-state";
import { firstIssue, newPasswordSchema, passwordPolicy, type PasswordLinkType } from "../schemas";

import { FormAlert } from "./form-alert";
import { useValidationText } from "./messages";
import { SubmitButton } from "./submit-button";

const spentLinkErrors: ReadonlySet<AuthErrorKey> = new Set([
  "linkInvalid",
  "resetSameAsOld",
  "resetFailed",
]);

export function ResetPasswordForm({
  tokenHash,
  kind,
}: {
  tokenHash: string;
  /** A password reset or the password-setup e-mail of a new user. */
  kind: PasswordLinkType;
}) {
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  const { text, fieldErrors } = useValidationText();
  const [state, action, pending] = useActionState(resetPasswordAction, initialFormState);

  // The link's token is spent or unusable: sending the form again cannot work, so it is
  // replaced by the explanation and the way to get a new link.
  if (state.formError && spentLinkErrors.has(state.formError)) {
    return (
      <div className="flex flex-col gap-4">
        <FormAlert variant="danger" focusKey={state}>
          {t(`errors.${state.formError}`)}
        </FormAlert>
        <Link
          href="/forgot-password"
          className={buttonVariants({ variant: "default", className: "w-full" })}
        >
          {t("reset.requestNew")}
        </Link>
      </div>
    );
  }

  return (
    <Form action={action} errors={fieldErrors(state.fieldErrors)} validationMode="onBlur">
      {state.formError ? (
        <FormAlert variant="danger" focusKey={state}>
          {t(`errors.${state.formError}`)}
        </FormAlert>
      ) : null}
      <p className="text-xs text-muted-foreground">{tc("requiredNote")}</p>
      <input type="hidden" name="tokenHash" value={tokenHash} />
      <input type="hidden" name="kind" value={kind} />
      <Field name="password" validate={(value) => text(firstIssue(newPasswordSchema, value))}>
        <FieldLabel required>{t("reset.password")}</FieldLabel>
        <Input type="password" autoComplete="new-password" aria-required="true" />
        <FieldDescription>{t("reset.hint", { min: passwordPolicy.min })}</FieldDescription>
        <FieldError />
      </Field>
      <Field
        name="confirm"
        validate={(value, values) => {
          if (typeof value !== "string" || value.length === 0) return text("passwordRequired");
          return value === values.password ? null : text("passwordMismatch");
        }}
      >
        <FieldLabel required>{t("reset.confirm")}</FieldLabel>
        <Input type="password" autoComplete="new-password" aria-required="true" />
        <FieldError />
      </Field>
      <SubmitButton pending={pending}>{t("reset.submit")}</SubmitButton>
    </Form>
  );
}
