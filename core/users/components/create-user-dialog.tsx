"use client";

// "Create user" on the users list (Settings > Users, docs/design.md 11.4, 11.8, 13.5): e-mail,
// name, role, language (the company's default language preselected) and how the person gets a
// password — a password-setup e-mail (the default) or a password typed here. Checked with the
// server's own rules as the admin types (core/users/schema.ts) and always again on the server;
// problems come back under their fields. There is no sign-up: this is the way people get in.
import { Loader2, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { passwordPolicy } from "@/core/auth/schemas";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/core/ui/field";
import { Input } from "@/core/ui/input";
import { SelectField, type SelectOption } from "@/core/ui/select";
import { toast } from "@/core/ui/toast";
import { useFocusFirstInvalid } from "@/core/views/use-focus-first-invalid";

import { checkCreateUser, DISPLAY_NAME_MAX, type AccessMode } from "../schema";
import type { CreateUserState } from "../view-types";

export type CreateUserAction = (input: unknown) => Promise<CreateUserState>;

interface Draft {
  email: string;
  displayName: string;
  role: string;
  locale: string;
  access: AccessMode;
  password: string;
}

type Errors = Readonly<Record<string, readonly string[]>>;

/** The limits a validation message names (the same as the server's, core/users/service.ts). */
function paramsFor(key: string): Record<string, number> {
  if (key === "tooLong") return { max: DISPLAY_NAME_MAX };
  if (key === "passwordTooShort") return { min: passwordPolicy.min };
  if (key === "passwordTooLong") return { max: passwordPolicy.max };
  return {};
}

export function CreateUserDialog({
  create,
  roles,
  languages,
  defaultLanguage,
}: {
  create: CreateUserAction;
  /** Role values with their localized names. */
  roles: readonly SelectOption[];
  languages: readonly SelectOption[];
  /** The company's default language (Settings): the new user's language unless changed. */
  defaultLanguage: string;
}) {
  const t = useTranslations("users.create");
  const tv = useTranslations("validation");
  const tc = useTranslations("common");
  const router = useRouter();
  const empty = React.useCallback(
    (): Draft => ({
      email: "",
      displayName: "",
      role: "readonly",
      locale: defaultLanguage,
      access: "invite",
      password: "",
    }),
    [defaultLanguage],
  );
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft>(empty);
  const [errors, setErrors] = React.useState<Errors>({});
  const [message, setMessage] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const formRef = React.useRef<HTMLFormElement>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const focusFirstInvalid = useFocusFirstInvalid(formRef);

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = { ...draft, ...(draft.access === "password" ? {} : { password: undefined }) };
    const check = checkCreateUser(input);
    if (!check.ok) {
      setErrors(
        Object.fromEntries(
          Object.entries(check.issues).map(([field, key]) => [
            field,
            [tv(key as never, paramsFor(key) as never)],
          ]),
        ),
      );
      setMessage(null);
      focusFirstInvalid();
      return;
    }
    startTransition(async () => {
      const result = await create(input);
      if (result.status === "created") {
        toast.add({ title: result.message ?? t("created"), type: "success" });
        setOpen(false);
        setDraft(empty());
        setErrors({});
        setMessage(null);
        router.refresh();
        return;
      }
      setErrors(result.fieldErrors ?? {});
      setMessage(result.fieldErrors ? null : (result.message ?? null));
      focusFirstInvalid();
    });
  };

  const shell = (name: keyof Draft, children: React.ReactNode) => (
    <Field name={name} invalid={Boolean(errors[name])}>
      {children}
      {errors[name] ? <FieldError match>{errors[name]?.join(" ")}</FieldError> : null}
    </Field>
  );

  const accessOptions: SelectOption[] = [
    { value: "invite", label: t("accessInvite") },
    { value: "password", label: t("accessPassword") },
  ];

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <UserPlus aria-hidden="true" />
        {t("button")}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setErrors({});
            setMessage(null);
          }
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-lg">
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
          <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
            {message ? (
              <Alert variant="danger" role="alert">
                {message}
              </Alert>
            ) : null}
            <p className="text-xs text-muted-foreground">{tc("requiredNote")}</p>
            {shell(
              "email",
              <>
                <FieldLabel required>{t("email")}</FieldLabel>
                <Input
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  aria-required="true"
                  value={draft.email}
                  onChange={(event) => set("email", event.target.value)}
                />
              </>,
            )}
            {shell(
              "displayName",
              <>
                <FieldLabel required>{t("displayName")}</FieldLabel>
                <Input
                  autoComplete="off"
                  aria-required="true"
                  maxLength={DISPLAY_NAME_MAX}
                  value={draft.displayName}
                  onChange={(event) => set("displayName", event.target.value)}
                />
              </>,
            )}
            <div className="grid gap-4 md:grid-cols-2">
              {shell(
                "role",
                <>
                  <SelectField
                    label={t("role")}
                    options={roles}
                    value={draft.role}
                    onValueChange={(value) => set("role", value ?? "readonly")}
                  />
                  <FieldDescription>{t("roleHelp")}</FieldDescription>
                </>,
              )}
              {shell(
                "locale",
                <SelectField
                  label={t("locale")}
                  options={languages}
                  value={draft.locale}
                  onValueChange={(value) => set("locale", value ?? defaultLanguage)}
                />,
              )}
            </div>
            {shell(
              "access",
              <>
                <SelectField
                  label={t("access")}
                  options={accessOptions}
                  value={draft.access}
                  onValueChange={(value) =>
                    set("access", value === "password" ? "password" : "invite")
                  }
                />
                <FieldDescription>
                  {draft.access === "invite" ? t("accessInviteHelp") : t("accessPasswordHelp")}
                </FieldDescription>
              </>,
            )}
            {draft.access === "password"
              ? shell(
                  "password",
                  <>
                    <FieldLabel required>{t("password")}</FieldLabel>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      aria-required="true"
                      value={draft.password}
                      onChange={(event) => set("password", event.target.value)}
                    />
                    <FieldDescription>
                      {t("passwordHelp", { min: passwordPolicy.min })}
                    </FieldDescription>
                  </>,
                )
              : null}
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={pending} focusableWhenDisabled aria-busy={pending}>
                {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("submit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
