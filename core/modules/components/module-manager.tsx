"use client";

// The module manager (Settings > Modules, DIRECTRICES 1.7, docs/design.md 11.8, 13.2–13.4): one row
// per installed module — name, version, dependencies, the modules that need it — with an enabled
// switch. Turning a module off asks for confirmation and explains what happens; when enabled
// modules still need it, the dialog lists them and offers no confirm button (the registry refuses
// it anyway). Turning one on whose dependencies are off is explained the same way. Every change
// is one operation with "Undo" in the toast.
import { Blocks, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import { useUndoToast } from "@/core/settings/components/use-undo-toast";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { Switch } from "@/core/ui/switch";
import { toast } from "@/core/ui/toast";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";

export interface ModuleRowView {
  readonly id: string;
  /** Localized name (the id when the module has no name in this language). */
  readonly name: string;
  readonly version: string;
  readonly dependencies: readonly string[];
  readonly dependents: readonly string[];
  readonly enabled: boolean;
}

export interface ModuleToggleResult {
  readonly status: "done" | "error";
  readonly message: string;
  readonly operationId?: string | null;
}

export type ToggleModuleAction = (input: {
  id: string;
  enabled: boolean;
}) => Promise<ModuleToggleResult>;

interface Asking {
  readonly module: ModuleRowView;
  readonly enabled: boolean;
}

export function ModuleManager({
  modules,
  toggle,
  previewUndo,
  applyUndo,
}: {
  modules: readonly ModuleRowView[];
  toggle: ToggleModuleAction;
  previewUndo: PreviewUndoAction;
  applyUndo: ApplyUndoAction;
}) {
  const t = useTranslations("settings.modules");
  const tc = useTranslations("common");
  const router = useRouter();
  const { offer, dialog } = useUndoToast(previewUndo, applyUndo);
  const [asking, setAsking] = React.useState<Asking | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, startTransition] = React.useTransition();

  const byId = new Map(modules.map((module) => [module.id, module]));
  const names = (ids: readonly string[]) => ids.map((id) => byId.get(id)?.name ?? id).join(", ");

  if (modules.length === 0) {
    return (
      <div
        role="status"
        className="mx-auto flex w-full max-w-[400px] flex-col items-center gap-2 px-4 py-12 text-center"
      >
        <Blocks aria-hidden="true" className="size-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{t("emptyTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("emptyText")}</p>
      </div>
    );
  }

  const blockers = (ask: Asking): readonly string[] =>
    ask.enabled
      ? ask.module.dependencies.filter((id) => byId.get(id)?.enabled !== true)
      : ask.module.dependents.filter((id) => byId.get(id)?.enabled === true);

  const run = (ask: Asking) =>
    startTransition(async () => {
      setError(null);
      const result = await toggle({ id: ask.module.id, enabled: ask.enabled });
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      setAsking(null);
      if (result.operationId) offer(result.message, result.operationId);
      else toast.add({ title: result.message, type: "info" });
      router.refresh();
    });

  const change = (module: ModuleRowView, enabled: boolean) => {
    const ask = { module, enabled };
    // Turning on with every dependency on: nothing to explain, it applies at once.
    if (enabled && blockers(ask).length === 0) run(ask);
    else setAsking(ask);
  };

  const blocked = asking ? blockers(asking) : [];

  return (
    <>
      <ul className="flex flex-col gap-2">
        {modules.map((module) => (
          <li
            key={module.id}
            className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-lg border border-border bg-card p-4"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 className="text-sm font-semibold">
                {module.name}{" "}
                <span className="font-normal text-muted-foreground">
                  {t("version", { version: module.version })}
                </span>
              </h2>
              <dl className="grid gap-x-4 gap-y-1 text-sm text-muted-foreground md:grid-cols-2">
                <div className="flex min-w-0 gap-1">
                  <dt>{t("dependencies")}</dt>
                  <dd className="truncate text-foreground">
                    {module.dependencies.length > 0 ? names(module.dependencies) : t("none")}
                  </dd>
                </div>
                <div className="flex min-w-0 gap-1">
                  <dt>{t("dependents")}</dt>
                  <dd className="truncate text-foreground">
                    {module.dependents.length > 0 ? names(module.dependents) : t("none")}
                  </dd>
                </div>
              </dl>
            </div>
            <label className="flex min-h-10 items-center gap-2 text-sm font-medium md:min-h-0">
              <Switch
                checked={module.enabled}
                disabled={busy}
                aria-label={t("switch", { name: module.name })}
                onCheckedChange={(checked) => change(module, checked)}
              />
              {module.enabled ? t("on") : t("off")}
            </label>
          </li>
        ))}
      </ul>
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAsking(null);
            setError(null);
          }
        }}
      >
        <DialogContent closeLabel={tc("close")} className="md:max-w-[480px]">
          {asking ? (
            <>
              <DialogTitle>
                {asking.enabled
                  ? t("enableTitle", { name: asking.module.name })
                  : t("disableTitle", { name: asking.module.name })}
              </DialogTitle>
              {blocked.length > 0 ? (
                <Alert variant="warning">
                  {asking.enabled
                    ? t("needsDependencies", { modules: names(blocked) })
                    : t("hasDependents", { modules: names(blocked) })}
                </Alert>
              ) : (
                <DialogDescription>{t("disableText")}</DialogDescription>
              )}
              {error ? <Alert variant="danger">{error}</Alert> : null}
              <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
                <Button variant="outline" autoFocus onClick={() => setAsking(null)}>
                  {t("cancel")}
                </Button>
                {blocked.length === 0 ? (
                  <Button
                    variant="destructive"
                    onClick={() => run(asking)}
                    disabled={busy}
                    focusableWhenDisabled
                    aria-busy={busy}
                  >
                    {busy ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                    {t("disableConfirm", { name: asking.module.name })}
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
