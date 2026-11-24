"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Field, FieldError, FieldLabel, Form } from "@/core/ui/field";
import { Input } from "@/core/ui/input";

import { forgotPasswordAction } from "../actions";
import { initialFormState } from "../form-state";
import { emailSchema, firstIssue } from "../schemas";

import { FormAlert } from "./form-alert";
import { authLinkClass } from "./login-form";
import { useValidationText } from "./messages";
import { SubmitButton } from "./submit-button";

export function ForgotPasswordForm() {
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  const { text, fieldErrors } = useValidationText();
  const [state, action, pending] = useActionState(forgotPasswordAction, initialFormState);

  const back = (
    <Link href="/login" className={authLinkClass}>
      {t("forgot.back")}
    </Link>
  );

  if (state.status === "sent") {
    return (
      <div className="flex flex-col gap-4">
        <FormAlert variant="success" focusKey={state}>
          {t("forgot.sent")}
        </FormAlert>
        {back}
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
      <Field name="email" validate={(value) => text(firstIssue(emailSchema, value))}>
        <FieldLabel required>{t("login.email")}</FieldLabel>
        <Input
          type="text"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          aria-required="true"
          defaultValue={state.email ?? ""}
        />
        <FieldError />
      </Field>
      <SubmitButton pending={pending}>{t("forgot.submit")}</SubmitButton>
      {back}
    </Form>
  );
}
