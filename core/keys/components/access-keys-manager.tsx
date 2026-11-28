"use client";

// The access keys page (DIRECTRICES 2.6, 10.3, docs/design.md 11.8, 13.2–13.6): the person's MCP
// or REST keys — two tabs, one per type — (name, prefix, created, last used, status) with "Revoke" behind a confirmation, and "New key":
// a name, a preset (read only / read and write / same as my role) and one model × level table
// plus the capabilities, never above the person's own role. The plaintext key is shown once,
// with a copy button; afterwards only its prefix is listed.
import { Copy, KeyRound, Loader2, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import type { StatusTone } from "@/core/fields/types";
import { SectionHeader } from "@/core/settings/components/section-header";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/core/ui/field";
import { Input } from "@/core/ui/input";
import { SelectField, type SelectOption } from "@/core/ui/select";
import { StatusBadge } from "@/core/ui/status-badge";
import { Switch } from "@/core/ui/switch";
import { toast } from "@/core/ui/toast";
import { cn } from "@/core/lib/utils";

import {
  KEY_NAME_MAX,
  keyLevels,
  presetMap,
  type AccessKeysPageData,
  type CreateKeyState,
  type KeyPreset,
  type KeyRowView,
  type KeyStatus,
  type RevokeKeyState,
} from "../view-types";

const tones: Record<KeyStatus, StatusTone> = {
  active: "confirmed",
  revoked: "cancelled",
  disabled: "draft",
  expired: "overdue",
};

type Level = (typeof keyLevels)[number];

const tabClass =
  "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

/** Texts that differ by key type: the MCP ones at the top of `keys`, the REST ones in `keys.rest`. */
const restTexts = {
  title: "rest.title",
  description: "rest.description",
  endpoint: "rest.endpoint",
  listLabel: "rest.listLabel",
  "empty.text": "rest.emptyText",
  "create.title": "rest.createTitle",
  "create.description": "rest.createDescription",
  "create.namePlaceholder": "rest.namePlaceholder",
  "create.moduleToolsHelp": "rest.moduleToolsHelp",
  revokeText: "rest.revokeText",
} as const;
type TypedText = keyof typeof restTexts;

interface Draft {
  name: string;
  preset: KeyPreset | "custom";
  models: Record<string, Level>;
  capabilities: Record<string, boolean>;
  moduleTools: boolean;
}

export function AccessKeysManager({
  data,
  create,
  revoke,
}: {
  data: AccessKeysPageData;
  create: (input: unknown) => Promise<CreateKeyState>;
  revoke: (keyId: unknown) => Promise<RevokeKeyState>;
}) {
  const t = useTranslations("keys");
  const tc = useTranslations("common");
  const typed = (key: TypedText) => t(data.type === "rest" ? restTexts[key] : key);
  const router = useRouter();
  const initial = React.useCallback(
    (): Draft => ({
      name: "",
      preset: "read",
      ...presetMap("read", data.models, data.capabilities),
    }),
    [data.models, data.capabilities],
  );
  const [creating, setCreating] = React.useState(false);
  const [draft, setDraft] = React.useState<Draft>(initial);
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<{ name: string; plaintext: string } | null>(null);
  const [revoking, setRevoking] = React.useState<KeyRowView | null>(null);
  const [pending, startTransition] = React.useTransition();
  const nameRef = React.useRef<HTMLInputElement>(null);

  const levelOptions = (max: Level): SelectOption[] =>
    keyLevels
      .slice(0, keyLevels.indexOf(max) + 1)
      .map((level) => ({ value: level, label: t(`create.levels.${level}`) }));
  const presetOptions: SelectOption[] = (["read", "write", "role", "custom"] as const).map(
    (preset) => ({ value: preset, label: t(`create.presets.${preset}`) }),
  );

  const choosePreset = (preset: string | null) => {
    if (preset !== "read" && preset !== "write" && preset !== "role") return;
    setDraft((current) => ({
      ...current,
      preset,
      ...presetMap(preset, data.models, data.capabilities),
    }));
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft.name.trim() === "") {
      setNameError(t("create.nameRequired"));
      nameRef.current?.focus();
      return;
    }
    startTransition(async () => {
      const result = await create({
        type: data.type,
        name: draft.name,
        models: draft.models,
        capabilities: draft.capabilities,
        moduleTools: draft.moduleTools,
      });
      if (result.status === "error") {
        if (result.field === "name") {
          setNameError(result.message);
          nameRef.current?.focus();
        } else setMessage(result.message);
        return;
      }
      setCreating(false);
      setDraft(initial());
      setNameError(null);
      setMessage(null);
      setCreated({ name: result.name, plaintext: result.plaintext });
      router.refresh();
    });
  };

  const confirmRevoke = (key: KeyRowView) =>
    startTransition(async () => {
      const result = await revoke(key.id);
      setRevoking(null);
      toast.add({ title: result.message, type: result.status === "revoked" ? "success" : "error" });
      router.refresh();
    });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.add({ title: t("created.copied"), type: "success" });
    } catch {
      // No clipboard (an insecure origin): the key stays selected for a manual copy.
      toast.add({ title: t("created.copyFailed"), type: "info" });
    }
  };

  return (
    <section className="flex max-w-[960px] flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionHeader title={typed("title")} description={typed("description")} />
        <Button onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" />
          {t("new")}
        </Button>
      </div>
      <nav aria-label={t("types.label")} className="flex gap-1 border-b border-border">
        {(["mcp", "rest"] as const).map((type) =>
          type === data.type ? (
            <span key={type} aria-current="page" className={cn(tabClass, "border-primary")}>
              {t(`types.${type}`)}
            </span>
          ) : (
            <Link
              key={type}
              href={`/settings/access-keys?type=${type}`}
              className={cn(
                tabClass,
                "rounded-t-sm border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`types.${type}`)}
            </Link>
          ),
        )}
      </nav>
      <p className="text-sm text-muted-foreground">
        {typed("endpoint")}{" "}
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all text-foreground">
          {data.endpoint}
        </code>
        {data.type === "rest" ? (
          <>
            {" "}
            <Link
              href="/api/docs"
              prefetch={false}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {t("rest.docs")}
            </Link>
          </>
        ) : null}
      </p>

      {data.keys.length === 0 ? (
        <div
          role="status"
          className="mx-auto flex w-full max-w-[400px] flex-col items-center gap-2 px-4 py-12 text-center"
        >
          <KeyRound aria-hidden="true" className="size-10 text-muted-foreground" />
          <h2 className="text-lg font-semibold">{t("empty.title")}</h2>
          <p className="text-sm text-muted-foreground">{typed("empty.text")}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={typed("listLabel")}>
          {data.keys.map((key) => (
            <li
              key={key.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span className="truncate">{key.name}</span>
                  <StatusBadge tone={tones[key.status]}>{t(`status.${key.status}`)}</StatusBadge>
                </h2>
                <dl className="grid gap-x-4 gap-y-1 text-sm text-muted-foreground md:grid-cols-3">
                  <div className="flex min-w-0 gap-1">
                    <dt>{t("columns.prefix")}</dt>
                    <dd className="truncate font-mono text-xs leading-5 text-foreground">
                      {key.prefix}
                    </dd>
                  </div>
                  <div className="flex min-w-0 gap-1">
                    <dt>{t("columns.created")}</dt>
                    <dd className="truncate text-foreground">{key.created}</dd>
                  </div>
                  <div className="flex min-w-0 gap-1">
                    <dt>{t("columns.lastUsed")}</dt>
                    <dd className="truncate text-foreground">{key.lastUsed ?? t("never")}</dd>
                  </div>
                </dl>
              </div>
              {key.status === "active" || key.status === "disabled" ? (
                <Button
                  variant="outline"
                  aria-label={t("revokeLabel", { name: key.name })}
                  onClick={() => setRevoking(key)}
                >
                  {t("revoke")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          setCreating(open);
          if (!open) {
            setNameError(null);
            setMessage(null);
          }
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-2xl">
          <DialogTitle>{typed("create.title")}</DialogTitle>
          <DialogDescription>{typed("create.description")}</DialogDescription>
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            {message ? (
              <Alert variant="danger" role="alert">
                {message}
              </Alert>
            ) : null}
            <Field name="name" invalid={nameError !== null}>
              <FieldLabel required>{t("create.name")}</FieldLabel>
              <Input
                ref={nameRef}
                autoComplete="off"
                aria-required="true"
                maxLength={KEY_NAME_MAX}
                placeholder={typed("create.namePlaceholder")}
                value={draft.name}
                onChange={(event) => {
                  setNameError(null);
                  setDraft((current) => ({ ...current, name: event.target.value }));
                }}
              />
              {nameError ? <FieldError match>{nameError}</FieldError> : null}
            </Field>
            <Field name="preset">
              <SelectField
                label={t("create.preset")}
                options={presetOptions}
                value={draft.preset}
                onValueChange={choosePreset}
              />
            </Field>
            {data.models.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("create.noModels")}</p>
            ) : (
              <table className="w-full text-sm">
                <caption className="sr-only">{t("create.tableCaption")}</caption>
                <thead>
                  <tr className="border-b border-border text-start text-muted-foreground">
                    <th scope="col" className="py-2 text-start font-medium">
                      {t("create.model")}
                    </th>
                    <th scope="col" className="w-40 py-2 text-start font-medium md:w-48">
                      {t("create.level")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.models.map((model) => (
                    <tr key={model.subject} className="border-b border-border last:border-0">
                      <th scope="row" className="py-1.5 pe-3 text-start font-normal">
                        {model.label}
                      </th>
                      <td className="py-1.5">
                        <SelectField
                          options={levelOptions(model.max)}
                          value={draft.models[model.subject] ?? "none"}
                          triggerProps={{
                            "aria-label": t("create.levelLabel", { model: model.label }),
                          }}
                          onValueChange={(value) =>
                            setDraft((current) => ({
                              ...current,
                              preset: "custom",
                              models: {
                                ...current.models,
                                [model.subject]: (value ?? "none") as Level,
                              },
                            }))
                          }
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {data.capabilities.length > 0 ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">{t("create.capabilities")}</legend>
                {data.capabilities.map((capability) => (
                  <label
                    key={capability.name}
                    className="flex min-h-10 items-center gap-2 text-sm md:min-h-0"
                  >
                    <Switch
                      checked={draft.capabilities[capability.name] === true}
                      onCheckedChange={(checked) =>
                        setDraft((current) => ({
                          ...current,
                          preset: "custom",
                          capabilities: { ...current.capabilities, [capability.name]: checked },
                        }))
                      }
                    />
                    {capability.label}
                  </label>
                ))}
              </fieldset>
            ) : null}
            {data.moduleTools > 0 ? (
              <label className="flex min-h-10 items-start gap-2 text-sm md:min-h-0">
                <Switch
                  className="mt-0.5"
                  checked={draft.moduleTools}
                  onCheckedChange={(checked) =>
                    setDraft((current) => ({ ...current, preset: "custom", moduleTools: checked }))
                  }
                />
                <span className="flex flex-col gap-0.5">
                  {t("create.moduleTools", { count: data.moduleTools })}
                  <span className="text-xs text-muted-foreground">
                    {typed("create.moduleToolsHelp")}
                  </span>
                </span>
              </label>
            ) : null}
            <p className="text-xs text-muted-foreground">{t("create.adminNote")}</p>
            <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
              <Button type="button" variant="outline" onClick={() => setCreating(false)}>
                {t("cancel")}
              </Button>
              <Button type="submit" disabled={pending} focusableWhenDisabled aria-busy={pending}>
                {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                {t("create.submit")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={created !== null} onOpenChange={(open) => (open ? null : setCreated(null))}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-xl">
          <DialogTitle>{t("created.title")}</DialogTitle>
          <DialogDescription>{t("created.text", { name: created?.name ?? "" })}</DialogDescription>
          <Field name="plaintext">
            <FieldLabel>{t("created.label")}</FieldLabel>
            <Input
              readOnly
              value={created?.plaintext ?? ""}
              className="font-mono text-xs md:text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={() => setCreated(null)}>
              {t("created.done")}
            </Button>
            <Button type="button" onClick={() => created && void copy(created.plaintext)}>
              <Copy aria-hidden="true" />
              {t("created.copy")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={revoking !== null} onOpenChange={(open) => (open ? null : setRevoking(null))}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-md">
          <DialogTitle>{t("revokeTitle", { name: revoking?.name ?? "" })}</DialogTitle>
          <DialogDescription>{typed("revokeText")}</DialogDescription>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={() => setRevoking(null)}>
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              focusableWhenDisabled
              aria-busy={pending}
              onClick={() => revoking && confirmRevoke(revoking)}
            >
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              {t("revokeConfirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
