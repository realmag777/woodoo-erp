"use client";

// Add / edit a custom field (docs/design.md 11.4, 11.8, 13.1, 13.5): labels and help per enabled
// language (the default language required, the others fall back to it — DIRECTRICES 11.4),
// key (new fields only), type, a type-specific editor for choices, default value with the
// type's own parsing, flags. "Review changes" asks the server for a preview; its problems come
// back under the inputs; a ready preview shows before → after in the same dialog, and applying
// it confirms with the preview's token and exact count.
import { ArrowLeft, Loader2, Plus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";

import type { FieldDef } from "@/core/fields/types";
import { formatInput, parseInput, UNREADABLE } from "@/core/fields/input";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Checkbox } from "@/core/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/core/ui/field";
import { Input } from "@/core/ui/input";
import { SelectField } from "@/core/ui/select";
import { Switch } from "@/core/ui/switch";
import { Textarea } from "@/core/ui/textarea";
import { useFocusFirstInvalid } from "@/core/views/use-focus-first-invalid";

import {
  choiceTypes,
  customFieldTypes,
  suggestKey,
  type CustomFieldType,
  type LocalizedText,
} from "../types";
import type {
  CustomFieldDraft,
  CustomFieldPreviewView,
  CustomFieldRequest,
  CustomFieldRowView,
  LanguageView,
} from "../view-types";

import { ReviewDetails } from "./review";

type Errors = Readonly<Record<string, readonly string[]>>;

interface OptionState {
  readonly value: string;
  readonly labels: Record<string, string>;
  /** The value was typed (or stored): the label no longer proposes it (user testing L). */
  readonly valueTouched?: boolean;
}

interface DraftState {
  readonly key: string;
  readonly keyTouched: boolean;
  readonly type: CustomFieldType;
  readonly labels: Record<string, string>;
  readonly help: Record<string, string>;
  readonly required: boolean;
  readonly showInList: boolean;
  readonly searchable: boolean;
  readonly options: readonly OptionState[];
  /** Default value as typed (text types, numbers, dates, single choice). */
  readonly defaultText: string;
  readonly defaultList: readonly string[];
  readonly defaultYes: boolean;
}

const TIME_ZONE = "Europe/Madrid";

function asDef(type: CustomFieldType): FieldDef {
  return type === "choice" || type === "multichoice"
    ? { type, label: "", options: [] }
    : ({ type, label: "" } as FieldDef);
}

function initialState(row: CustomFieldRowView | null, locale: string): DraftState {
  const draft = row?.draft;
  const type = draft?.type ?? "text";
  const value = draft?.defaultValue;
  return {
    key: row?.key ?? "",
    keyTouched: row !== null,
    type,
    labels: { ...(draft?.labels ?? {}) },
    help: { ...(draft?.help ?? {}) },
    required: draft?.required ?? false,
    showInList: draft?.showInList ?? false,
    searchable: draft?.searchable ?? false,
    options: (draft?.options ?? []).map((option) => ({
      value: option.value,
      labels: { ...option.labels },
      valueTouched: true,
    })),
    defaultText:
      type === "multichoice" || type === "boolean"
        ? ""
        : formatInput(asDef(type), value, { locale, timeZone: TIME_ZONE }),
    defaultList: Array.isArray(value) ? value.map(String) : [],
    defaultYes: value === true,
  };
}

const text = (record: Record<string, string>): LocalizedText =>
  Object.fromEntries(Object.entries(record).filter(([, value]) => value.trim() !== ""));

export interface FieldDialogProps {
  readonly open: boolean;
  /** The field being edited; null for a new one. */
  readonly row: CustomFieldRowView | null;
  readonly subject: string;
  readonly languages: readonly LanguageView[];
  readonly defaultLanguage: string;
  readonly onClose: () => void;
  readonly preview: (request: CustomFieldRequest) => Promise<CustomFieldPreviewView>;
  /** Applies a ready preview; resolves to an error message or null on success. */
  readonly apply: (
    preview: Extract<CustomFieldPreviewView, { status: "ready" }>,
    action: CustomFieldRequest["action"],
  ) => Promise<string | null>;
}

export function FieldDialog(props: FieldDialogProps) {
  const { open, row, languages, defaultLanguage } = props;
  const t = useTranslations("customFields");
  const tc = useTranslations("common");
  const tv = useTranslations("validation");
  const locale = useLocale();
  const [state, setState] = React.useState<DraftState>(() => initialState(row, locale));
  const [errors, setErrors] = React.useState<Errors>({});
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [ready, setReady] = React.useState<Extract<
    CustomFieldPreviewView,
    { status: "ready" }
  > | null>(null);
  const formRef = React.useRef<HTMLFormElement>(null);
  const focusFirstInvalid = useFocusFirstInvalid(formRef);
  const isChoice = choiceTypes.includes(state.type);
  const defaultName = languages.find((l) => l.code === defaultLanguage)?.name ?? defaultLanguage;

  const set = <K extends keyof DraftState>(name: K, value: DraftState[K]) =>
    setState((current) => ({ ...current, [name]: value }));

  const draft = (): CustomFieldDraft | null => {
    let defaultValue: unknown = null;
    if (state.type === "boolean") defaultValue = state.defaultYes ? true : null;
    else if (state.type === "multichoice") defaultValue = [...state.defaultList];
    else {
      const parsed = parseInput(asDef(state.type), state.defaultText, {
        locale,
        timeZone: TIME_ZONE,
      });
      if (parsed === UNREADABLE) {
        setErrors({ defaultValue: [tv("invalidNumber")] });
        return null;
      }
      defaultValue = parsed;
    }
    return {
      type: state.type,
      labels: text(state.labels),
      help: text(state.help),
      required: state.required,
      defaultValue,
      options: isChoice
        ? state.options.map((option) => ({
            value: option.value.trim(),
            labels: text(option.labels),
          }))
        : [],
      showInList: state.showInList,
      searchable: state.searchable,
    };
  };

  async function review(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    const values = draft();
    if (!values) return;
    const request: CustomFieldRequest = row
      ? { action: "update", id: row.id, draft: values }
      : { action: "create", subject: props.subject, key: state.key.trim(), draft: values };
    setBusy(true);
    try {
      const result = await props.preview(request);
      if (result.status === "ready") {
        setErrors({});
        setReady(result);
      } else if (result.status === "nothing") {
        setErrors({});
        setMessage(result.message);
      } else {
        setErrors(result.fieldErrors ?? {});
        setMessage(result.fieldErrors ? t("form.fixErrors") : result.message);
        // Focus the first input the server marked, once it shows (design.md 13.5).
        focusFirstInvalid();
      }
    } catch {
      setMessage(t("review.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!ready) return;
    setBusy(true);
    try {
      const failure = await props.apply(ready, row ? "update" : "create");
      if (failure) setMessage(failure);
    } finally {
      setBusy(false);
    }
  }

  const errorOf = (name: string) => errors[name];
  const shell = (name: string, children: React.ReactNode, className?: string) => (
    <Field key={name} name={name} invalid={Boolean(errorOf(name))} className={className}>
      {children}
      {errorOf(name) ? <FieldError match>{errorOf(name)?.join(" ")}</FieldError> : null}
    </Field>
  );

  const typeOptions = customFieldTypes.map((type) => ({ value: type, label: t(`types.${type}`) }));
  const optionChoices = state.options
    .filter((option) => option.value.trim() !== "")
    .map((option) => ({
      value: option.value.trim(),
      label: option.labels[locale] || option.labels[defaultLanguage] || option.value,
    }));

  const defaultInput = () => {
    switch (state.type) {
      case "boolean":
        return (
          <Field name="defaultValue">
            <FieldLabel className="flex items-center gap-3">
              <Switch checked={state.defaultYes} onCheckedChange={(on) => set("defaultYes", on)} />
              {t("form.defaultValue")}
            </FieldLabel>
            <FieldDescription>{t("form.defaultHelp")}</FieldDescription>
          </Field>
        );
      case "multichoice":
        return (
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="text-sm leading-5 font-medium">{t("form.defaultValue")}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
              {optionChoices.map((option) => (
                <label
                  key={option.value}
                  className="flex min-h-10 items-center gap-2 text-sm md:min-h-0"
                >
                  <Checkbox
                    checked={state.defaultList.includes(option.value)}
                    onCheckedChange={(on) =>
                      set(
                        "defaultList",
                        on
                          ? [...state.defaultList, option.value]
                          : state.defaultList.filter((value) => value !== option.value),
                      )
                    }
                  />
                  {option.label}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("form.defaultHelp")}</p>
          </fieldset>
        );
      case "choice":
        return shell(
          "defaultValue",
          <>
            <SelectField
              label={t("form.defaultValue")}
              options={[{ value: "", label: t("form.none") }, ...optionChoices]}
              value={state.defaultText}
              onValueChange={(value) => set("defaultText", value ?? "")}
            />
            <FieldDescription>{t("form.defaultHelp")}</FieldDescription>
          </>,
        );
      default:
        return shell(
          "defaultValue",
          <>
            <FieldLabel>{t("form.defaultValue")}</FieldLabel>
            {state.type === "longtext" ? (
              <Textarea
                value={state.defaultText}
                onChange={(event) => set("defaultText", event.target.value)}
              />
            ) : (
              <Input
                type={state.type === "date" ? "date" : "text"}
                inputMode={
                  state.type === "number" || state.type === "money" ? "decimal" : undefined
                }
                value={state.defaultText}
                onChange={(event) => set("defaultText", event.target.value)}
                className={
                  state.type === "number" || state.type === "money"
                    ? "text-end tabular-nums"
                    : undefined
                }
              />
            )}
            <FieldDescription>{t("form.defaultHelp")}</FieldDescription>
          </>,
        );
    }
  };

  const title = row ? t("form.editTitle", { field: row.label }) : t("form.createTitle");

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : props.onClose())}>
      <DialogContent closeLabel={tc("close")} className="md:max-w-3xl">
        <DialogTitle>{ready ? t("review.title") : title}</DialogTitle>
        {ready ? (
          <>
            <DialogDescription>{t("review.description", { count: ready.count })}</DialogDescription>
            <ReviewDetails preview={ready} />
            {message ? <Alert variant="danger">{message}</Alert> : null}
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button variant="outline" onClick={() => setReady(null)} disabled={busy}>
                <ArrowLeft aria-hidden="true" />
                {t("buttons.back")}
              </Button>
              <Button onClick={confirm} disabled={busy} focusableWhenDisabled aria-busy={busy}>
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("review.apply", { count: ready.count })}
              </Button>
            </div>
          </>
        ) : (
          <form ref={formRef} onSubmit={review} noValidate className="flex min-w-0 flex-col gap-4">
            {message ? <Alert variant="danger">{message}</Alert> : null}
            <div className="grid gap-4 md:grid-cols-2">
              {languages.map((language) =>
                shell(
                  `labels.${language.code}`,
                  <>
                    <FieldLabel required={language.code === defaultLanguage}>
                      {t("form.label", { language: language.name })}
                    </FieldLabel>
                    <Input
                      value={state.labels[language.code] ?? ""}
                      maxLength={240}
                      aria-required={language.code === defaultLanguage || undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setState((current) => ({
                          ...current,
                          labels: { ...current.labels, [language.code]: value },
                          // The key follows the default-language label until edited.
                          ...(!row && !current.keyTouched && language.code === defaultLanguage
                            ? { key: suggestKey(value) }
                            : {}),
                        }));
                      }}
                    />
                    {language.code !== defaultLanguage ? (
                      <FieldDescription>
                        {t("form.labelFallback", { language: defaultName })}
                      </FieldDescription>
                    ) : null}
                  </>,
                ),
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              {shell(
                "key",
                <>
                  <FieldLabel required={!row}>{t("key")}</FieldLabel>
                  <Input
                    value={state.key}
                    disabled={row !== null}
                    maxLength={40}
                    autoComplete="off"
                    spellCheck={false}
                    aria-required={!row || undefined}
                    className="font-mono"
                    onChange={(event) =>
                      setState((current) => ({
                        ...current,
                        key: event.target.value,
                        keyTouched: true,
                      }))
                    }
                  />
                  <FieldDescription>{t("form.keyHelp")}</FieldDescription>
                </>,
              )}
              {shell(
                "type",
                <>
                  <SelectField
                    label={t("form.type")}
                    options={typeOptions}
                    value={state.type}
                    onValueChange={(value) =>
                      setState((current) => ({
                        ...current,
                        type: (value ?? "text") as CustomFieldType,
                        defaultText: "",
                        defaultList: [],
                        defaultYes: false,
                        options:
                          choiceTypes.includes(value as CustomFieldType) &&
                          current.options.length === 0
                            ? [{ value: "", labels: {} }]
                            : current.options,
                      }))
                    }
                  />
                  {row ? <FieldDescription>{t("form.typeHelp")}</FieldDescription> : null}
                </>,
              )}
            </div>

            {isChoice ? (
              <fieldset
                className="flex min-w-0 flex-col gap-3"
                aria-invalid={errorOf("options") ? true : undefined}
              >
                <legend className="pb-1 text-sm font-medium">{t("form.options")}</legend>
                <p className="-mt-1 text-xs text-muted-foreground">{t("form.optionsHelp")}</p>
                {errorOf("options") ? (
                  <p role="alert" className="text-xs text-danger">
                    {errorOf("options")?.join(" ")}
                  </p>
                ) : null}
                {state.options.map((option, index) => {
                  const number = index + 1;
                  const update = (next: OptionState) =>
                    set(
                      "options",
                      state.options.map((other, at) => (at === index ? next : other)),
                    );
                  return (
                    <div
                      key={index}
                      className="grid items-start gap-2 rounded-md border border-border p-2 md:grid-cols-[8rem_1fr_1fr_auto] md:border-0 md:p-0"
                    >
                      {shell(
                        `options.${index}.value`,
                        <>
                          <FieldLabel className="text-xs" required>
                            {t("form.optionValue", { number })}
                          </FieldLabel>
                          <Input
                            value={option.value}
                            maxLength={40}
                            autoComplete="off"
                            spellCheck={false}
                            className="font-mono"
                            onChange={(event) =>
                              update({ ...option, value: event.target.value, valueTouched: true })
                            }
                          />
                        </>,
                      )}
                      {languages.map((language) =>
                        shell(
                          `options.${index}.labels.${language.code}`,
                          <>
                            <FieldLabel
                              className="text-xs"
                              required={language.code === defaultLanguage}
                            >
                              {t("form.optionLabel", { number, language: language.name })}
                            </FieldLabel>
                            <Input
                              value={option.labels[language.code] ?? ""}
                              maxLength={240}
                              onChange={(event) =>
                                update({
                                  ...option,
                                  labels: { ...option.labels, [language.code]: event.target.value },
                                  // The value follows the main language's text until typed.
                                  ...(language.code === defaultLanguage && !option.valueTouched
                                    ? { value: suggestKey(event.target.value) }
                                    : {}),
                                })
                              }
                            />
                          </>,
                        ),
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="justify-self-end md:mt-5"
                        aria-label={t("form.removeOption", { number })}
                        title={t("form.removeOption", { number })}
                        onClick={() =>
                          set(
                            "options",
                            state.options.filter((_, at) => at !== index),
                          )
                        }
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  );
                })}
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  onClick={() => set("options", [...state.options, { value: "", labels: {} }])}
                >
                  <Plus aria-hidden="true" />
                  {t("form.addOption")}
                </Button>
              </fieldset>
            ) : null}

            {defaultInput()}

            <div className="grid gap-4 md:grid-cols-2">
              {languages.map((language) =>
                shell(
                  `help.${language.code}`,
                  <>
                    <FieldLabel>{t("form.help", { language: language.name })}</FieldLabel>
                    <Input
                      value={state.help[language.code] ?? ""}
                      maxLength={500}
                      onChange={(event) =>
                        set("help", { ...state.help, [language.code]: event.target.value })
                      }
                    />
                  </>,
                ),
              )}
            </div>

            <div className="flex flex-col gap-3">
              <Field name="required">
                <FieldLabel className="flex items-center gap-3">
                  <Switch checked={state.required} onCheckedChange={(on) => set("required", on)} />
                  {t("form.required")}
                </FieldLabel>
                <FieldDescription>{t("form.requiredHelp")}</FieldDescription>
              </Field>
              <Field name="showInList">
                <FieldLabel className="flex items-center gap-3">
                  <Switch
                    checked={state.showInList}
                    onCheckedChange={(on) => set("showInList", on)}
                  />
                  {t("form.showInList")}
                </FieldLabel>
              </Field>
              <Field name="searchable">
                <FieldLabel className="flex items-center gap-3">
                  <Switch
                    checked={state.searchable}
                    onCheckedChange={(on) => set("searchable", on)}
                  />
                  {t("form.searchable")}
                </FieldLabel>
              </Field>
            </div>

            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button type="button" variant="outline" onClick={props.onClose}>
                {t("form.cancel")}
              </Button>
              <Button type="submit" disabled={busy} focusableWhenDisabled aria-busy={busy}>
                {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("form.review")}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
