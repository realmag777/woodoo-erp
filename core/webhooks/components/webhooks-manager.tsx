"use client";

// Settings > Webhooks (DIRECTRICES 10.5, docs/design.md 11.8, 13.2–13.6): the webhooks (URL,
// events, status) with "Deactivate"/"Activate" and "Delete" behind a confirmation; "New webhook":
// an https URL and the events to send, then the signing secret shown once with a copy button;
// and the delivery log (newest first) with "Retry" for a failed delivery.
import { Copy, Loader2, Plus, Webhook } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import type { StatusTone } from "@/core/fields/types";
import { SectionHeader } from "@/core/settings/components/section-header";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Checkbox } from "@/core/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/core/ui/field";
import { Input } from "@/core/ui/input";
import { StatusBadge } from "@/core/ui/status-badge";
import { toast } from "@/core/ui/toast";

import {
  WEBHOOK_URL_MAX,
  type CreateWebhookState,
  type DeliveryStatus,
  type WebhookActionState,
  type WebhookRowView,
  type WebhooksPageData,
} from "../types";

const deliveryTones: Record<DeliveryStatus, StatusTone> = {
  pending: "sent",
  delivered: "confirmed",
  failed: "cancelled",
};

export function WebhooksManager({
  data,
  create,
  setActive,
  remove,
  retry,
}: {
  data: WebhooksPageData;
  create: (input: unknown) => Promise<CreateWebhookState>;
  setActive: (id: unknown, active: boolean) => Promise<WebhookActionState>;
  remove: (id: unknown) => Promise<WebhookActionState>;
  retry: (id: unknown) => Promise<WebhookActionState>;
}) {
  const t = useTranslations("webhooks");
  const tc = useTranslations("common");
  const router = useRouter();
  const [creating, setCreating] = React.useState(false);
  const [url, setUrl] = React.useState("");
  const [events, setEvents] = React.useState<string[]>([]);
  const [errors, setErrors] = React.useState<{ url?: string; events?: string; form?: string }>({});
  const [secret, setSecret] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<WebhookRowView | null>(null);
  const [pending, startTransition] = React.useTransition();
  const urlRef = React.useRef<HTMLInputElement>(null);

  const notify = (result: WebhookActionState) => {
    toast.add({ title: result.message, type: result.status === "done" ? "success" : "error" });
    router.refresh();
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (url.trim() === "") {
      setErrors({ url: t("errors.url") });
      urlRef.current?.focus();
      return;
    }
    if (events.length === 0) {
      setErrors({ events: t("errors.events") });
      return;
    }
    startTransition(async () => {
      const result = await create({ url, events });
      if (result.status === "error") {
        setErrors(result.field ? { [result.field]: result.message } : { form: result.message });
        if (result.field === "url") urlRef.current?.focus();
        return;
      }
      setCreating(false);
      setUrl("");
      setEvents([]);
      setErrors({});
      setSecret(result.secret);
      router.refresh();
    });
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.add({ title: t("secret.copied"), type: "success" });
    } catch {
      toast.add({ title: t("secret.copyFailed"), type: "info" });
    }
  };

  return (
    <section className="flex max-w-[960px] flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <SectionHeader title={t("title")} description={t("description")} />
        <Button onClick={() => setCreating(true)} disabled={data.events.length === 0}>
          <Plus aria-hidden="true" />
          {t("new")}
        </Button>
      </div>

      {data.webhooks.length === 0 ? (
        <div
          role="status"
          className="mx-auto flex w-full max-w-[400px] flex-col items-center gap-2 px-4 py-12 text-center"
        >
          <Webhook aria-hidden="true" className="size-10 text-muted-foreground" />
          <h2 className="text-lg font-semibold">{t("empty.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("empty.text")}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2" aria-label={t("listLabel")}>
          {data.webhooks.map((webhook) => (
            <li
              key={webhook.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <span className="font-mono text-xs break-all">{webhook.url}</span>
                  <StatusBadge tone={webhook.active ? "confirmed" : "draft"}>
                    {t(webhook.active ? "status.active" : "status.inactive")}
                  </StatusBadge>
                </h2>
                <p className="text-sm break-words text-muted-foreground">
                  {webhook.events.join(", ")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("created", { date: webhook.created })}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={pending}
                  aria-label={t(webhook.active ? "deactivateLabel" : "activateLabel", {
                    url: webhook.url,
                  })}
                  onClick={() =>
                    startTransition(async () =>
                      notify(await setActive(webhook.id, !webhook.active)),
                    )
                  }
                >
                  {t(webhook.active ? "deactivate" : "activate")}
                </Button>
                <Button
                  variant="outline"
                  aria-label={t("deleteLabel", { url: webhook.url })}
                  onClick={() => setDeleting(webhook)}
                >
                  {t("delete")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="deliveries" className="flex flex-col gap-3">
        <h2 id="deliveries" className="text-lg font-semibold">
          {t("log.title")}
        </h2>
        {data.deliveries.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("log.empty")}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            {/* Four columns and the action, so the whole log fits its box at 1280 px: the URL
                under its event, the attempts under the status, the answer as its code (the
                whole text in a tooltip). */}
            <table className="w-full text-sm">
              <caption className="sr-only">{t("log.title")}</caption>
              <thead className="border-b border-border bg-muted/50">
                <tr>
                  {(["event", "status", "last", "answer"] as const).map((column) => (
                    <th
                      key={column}
                      scope="col"
                      className="px-3 py-2 text-start font-medium text-muted-foreground"
                    >
                      {t(`log.columns.${column}`)}
                    </th>
                  ))}
                  {/* relative: the hidden label stays inside the scroll box (no page scroll). */}
                  <th scope="col" className="relative px-3 py-2">
                    <span className="sr-only">{t("log.columns.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.deliveries.map((delivery) => {
                  const answer = [delivery.code, delivery.error]
                    .filter((part) => part !== null)
                    .join(" · ");
                  return (
                    <tr key={delivery.id} className="border-b border-border last:border-0">
                      <td className="max-w-[16rem] px-3 py-2">
                        <div className="truncate font-mono text-xs">{delivery.event}</div>
                        <div
                          className="truncate font-mono text-xs text-muted-foreground"
                          title={delivery.url}
                        >
                          {delivery.url}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge tone={deliveryTones[delivery.status]}>
                          {t(`log.status.${delivery.status}`)}
                        </StatusBadge>
                        <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                          {t("log.columns.attempts")}: {delivery.attempts}
                        </div>
                      </td>
                      <td className="px-3 py-2">{delivery.lastAttempt ?? "—"}</td>
                      <td
                        className="max-w-[10rem] truncate px-3 py-2 tabular-nums"
                        title={answer || undefined}
                      >
                        {delivery.code ?? delivery.error ?? "—"}
                      </td>
                      <td className="px-3 py-2 text-end">
                        {delivery.retryable ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={pending}
                            aria-label={t("log.retryLabel", { event: delivery.event })}
                            onClick={() =>
                              startTransition(async () => notify(await retry(delivery.id)))
                            }
                          >
                            {t("log.retry")}
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Dialog
        open={creating}
        onOpenChange={(open) => {
          setCreating(open);
          if (!open) setErrors({});
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-xl">
          <DialogTitle>{t("create.title")}</DialogTitle>
          <DialogDescription>{t("create.description")}</DialogDescription>
          <form noValidate onSubmit={submit} className="flex flex-col gap-4">
            {errors.form ? (
              <Alert variant="danger" role="alert">
                {errors.form}
              </Alert>
            ) : null}
            <Field name="url" invalid={errors.url !== undefined}>
              <FieldLabel required>{t("create.url")}</FieldLabel>
              <Input
                ref={urlRef}
                type="url"
                inputMode="url"
                autoComplete="off"
                aria-required="true"
                maxLength={WEBHOOK_URL_MAX}
                placeholder="https://"
                value={url}
                onChange={(event) => {
                  setErrors({});
                  setUrl(event.target.value);
                }}
              />
              {errors.url ? <FieldError match>{errors.url}</FieldError> : null}
            </Field>
            <fieldset
              className="flex flex-col gap-2"
              aria-invalid={errors.events !== undefined}
              aria-describedby={errors.events ? "webhook-events-error" : undefined}
            >
              <legend className="mb-1 text-sm font-medium">{t("create.events")}</legend>
              {data.events.map((name) => (
                <label key={name} className="flex min-h-10 items-center gap-2 text-sm md:min-h-0">
                  <Checkbox
                    checked={events.includes(name)}
                    onCheckedChange={(checked) => {
                      setErrors({});
                      setEvents((current) =>
                        checked ? [...current, name] : current.filter((entry) => entry !== name),
                      );
                    }}
                  />
                  <span className="font-mono text-xs">{name}</span>
                </label>
              ))}
              {errors.events ? (
                <p id="webhook-events-error" role="alert" className="text-sm text-danger">
                  {errors.events}
                </p>
              ) : null}
            </fieldset>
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

      <Dialog open={secret !== null} onOpenChange={(open) => (open ? null : setSecret(null))}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-xl">
          <DialogTitle>{t("secret.title")}</DialogTitle>
          <DialogDescription>{t("secret.text")}</DialogDescription>
          <Field name="secret">
            <FieldLabel>{t("secret.label")}</FieldLabel>
            <Input
              readOnly
              value={secret ?? ""}
              className="font-mono text-xs md:text-xs"
              onFocus={(event) => event.currentTarget.select()}
            />
          </Field>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={() => setSecret(null)}>
              {t("secret.done")}
            </Button>
            <Button type="button" onClick={() => secret && void copy(secret)}>
              <Copy aria-hidden="true" />
              {t("secret.copy")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => (open ? null : setDeleting(null))}>
        <DialogContent closeLabel={tc("close")} className="md:max-w-md">
          <DialogTitle>{t("deleteTitle")}</DialogTitle>
          <DialogDescription>{t("deleteText", { url: deleting?.url ?? "" })}</DialogDescription>
          <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
            <Button type="button" variant="outline" onClick={() => setDeleting(null)}>
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending}
              focusableWhenDisabled
              aria-busy={pending}
              onClick={() =>
                deleting &&
                startTransition(async () => {
                  const result = await remove(deleting.id);
                  setDeleting(null);
                  notify(result);
                })
              }
            >
              {t("deleteConfirm")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
