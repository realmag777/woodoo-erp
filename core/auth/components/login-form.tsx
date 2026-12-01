"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import { Field, FieldError, FieldLabel, Form } from "@/core/ui/field";
import { Input } from "@/core/ui/input";

import { signInAction } from "../actions";
import { initialFormState } from "../form-state";
import { emailSchema, firstIssue } from "../schemas";

import { FormAlert } from "./form-alert";
import { useValidationText } from "./messages";
import { SubmitButton } from "./submit-button";

export const authLinkClass =
  "self-start rounded-sm text-sm text-primary underline-offset-4 hover:underline";

export function LoginForm({ next }: { next: string }) {
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  const { text, fieldErrors } = useValidationText();
  const [state, action, pending] = useActionState(signInAction, initialFormState);

  return (
    <Form action={action} errors={fieldErrors(state.fieldErrors)} validationMode="onBlur">
      {state.formError ? (
        <FormAlert variant="danger" focusKey={state}>
          {t(`errors.${state.formError}`)}
        </FormAlert>
      ) : null}
      <p className="text-xs text-muted-foreground">{tc("requiredNote")}</p>
      <input type="hidden" name="next" value={next} />
      <Field name="email" validate={(value) => text(firstIssue(emailSchema, value))}>
        <FieldLabel required>{t("login.email")}</FieldLabel>
        <Input
          type="text"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          aria-required="true"
          defaultValue={state.email ?? ""}
        />
        <FieldError />
      </Field>
      {/* A new field after every answer (`attempt`): the cleared password is not an error. */}
      <Field
        key={state.attempt ?? 0}
        name="password"
        validate={(value) =>
          typeof value === "string" && value.length > 0 ? null : text("passwordRequired")
        }
      >
        <FieldLabel required>{t("login.password")}</FieldLabel>
        <Input type="password" autoComplete="current-password" aria-required="true" />
        <FieldError />
      </Field>
      <SubmitButton pending={pending}>{t("login.submit")}</SubmitButton>
      <Link href="/forgot-password" className={authLinkClass}>
        {t("login.forgot")}
      </Link>
    </Form>
  );
}
