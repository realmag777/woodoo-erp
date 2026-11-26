"use client";

// The preview of a bulk change (docs/design.md 3.7, 13.1; DIRECTRICES 13.1): server-made — every
// record with its fields before → after (and the difference for numbers and money), records changed
// since the grid loaded them (flagged, included with their current values), records excluded with
// their reasons (not counted), and the exact count. Applying needs the count: shown in the button,
// and typed when it is more than 50. An expired preview offers "Refresh preview". The list is
// virtualised: every record, not a sample.
import { useVirtualizer } from "@tanstack/react-virtual";
import { Loader2, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";

import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/core/ui/dialog";
import { inputClassName } from "@/core/ui/input";
import { cn } from "@/core/lib/utils";

import { TYPED_COUNT_FROM, type BulkPreviewView } from "../types";

type T = (key: string, values?: Record<string, string | number>) => string;

const ROW_HEIGHT = 30;

export interface PreviewDialogProps {
  /** Null: closed. `loading`: the server is preparing it. */
  readonly preview: BulkPreviewView | "loading" | null;
  readonly applying: boolean;
  readonly onApply: (token: string, count: number) => void;
  readonly onRefresh: () => void;
  readonly onClose: () => void;
  readonly formatTime: (iso: string) => string;
}

/** One line of the virtualised list: a record's title, or one of its changes. */
type Line =
  | { readonly kind: "record"; readonly title: string; readonly changed: boolean }
  | {
      readonly kind: "change";
      readonly label: string;
      readonly before: string;
      readonly after: string;
      readonly delta?: string;
    };

export function PreviewDialog(props: PreviewDialogProps) {
  const t = useTranslations("views.bulk.preview") as unknown as T;
  const tc = useTranslations("common") as unknown as T;
  const view = props.preview === "loading" ? null : props.preview;
  const [typed, setTyped] = React.useState("");
  const [now, setNow] = React.useState(() => Date.now());
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const token = view?.token;
  // A new preview starts with nothing typed.
  const [seen, setSeen] = React.useState(token);
  if (seen !== token) {
    setSeen(token);
    setTyped("");
  }
  const lines = React.useMemo<Line[]>(
    () =>
      (view?.records ?? []).flatMap((record) => [
        { kind: "record" as const, title: record.title, changed: record.changedSinceLoaded },
        ...record.changes.map((change) => ({ kind: "change" as const, ...change })),
      ]),
    [view],
  );
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer re-renders the list itself
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });
  const expired = view?.expiresAt ? new Date(view.expiresAt).getTime() <= now : false;
  const count = view?.count ?? 0;
  const needsTyping = count >= TYPED_COUNT_FROM;
  const confirmed = !needsTyping || typed.trim() === String(count);

  return (
    <Dialog
      open={props.preview !== null}
      onOpenChange={(open) => {
        if (!open && !props.applying) props.onClose();
      }}
    >
      <DialogContent
        closeLabel={tc("close")}
        className="flex max-h-[85dvh] flex-col md:max-w-[960px]"
        aria-busy={props.preview === "loading"}
      >
        <DialogTitle>{t("title")}</DialogTitle>
        {view === null ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {t("loading")}
          </p>
        ) : view.status === "error" ? (
          <>
            <Alert variant="danger" data-testid="preview-error">
              {view.message}
            </Alert>
            {view.refresh ? (
              <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
                <Button type="button" variant="outline" onClick={props.onClose}>
                  {t("cancel")}
                </Button>
                <Button type="button" onClick={props.onRefresh}>
                  {t("newPreview")}
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <DialogDescription className="flex flex-wrap gap-x-4 gap-y-1">
              <span data-testid="preview-counts">
                {t("counts", { records: view.count, changes: view.changes })}
              </span>
              {view.expiresAt ? (
                <span>{t("expires", { time: props.formatTime(view.expiresAt) })}</span>
              ) : null}
            </DialogDescription>
            {view.status === "empty" && view.message ? (
              <Alert variant="info">{view.message}</Alert>
            ) : null}
            {view.changedSinceLoaded > 0 ? (
              <Alert variant="warning" data-testid="preview-changed">
                {t("changed", { count: view.changedSinceLoaded })}
              </Alert>
            ) : null}
            {view.excluded.length > 0 ? (
              <Alert variant="danger" data-testid="preview-excluded">
                <p>{t("excluded", { count: view.excluded.length })}</p>
                <ul className="mt-1 max-h-24 list-disc overflow-y-auto ps-5 text-xs">
                  {view.excluded.slice(0, 50).map((item, index) => (
                    <li key={`${item.id ?? "x"}-${index}`}>
                      {item.title}: {item.reason}
                    </li>
                  ))}
                </ul>
              </Alert>
            ) : null}
            {lines.length > 0 ? (
              <div
                ref={scrollRef}
                role="list"
                aria-label={t("title")}
                className="min-h-24 flex-1 overflow-y-auto rounded-md border border-border"
              >
                <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((item) => {
                    const line = lines[item.index] as Line;
                    return (
                      <div
                        key={item.key}
                        role="listitem"
                        className={cn(
                          "absolute inset-x-0 flex items-center gap-2 px-3 text-sm",
                          line.kind === "record"
                            ? "border-t border-border bg-muted/40 font-medium"
                            : "ps-6",
                        )}
                        style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
                      >
                        {line.kind === "record" ? (
                          <>
                            {line.changed ? (
                              <TriangleAlert
                                aria-label={t("changedMark")}
                                className="size-4 shrink-0 text-warning"
                              />
                            ) : null}
                            <span className="truncate">{line.title}</span>
                          </>
                        ) : (
                          <>
                            <span className="w-40 shrink-0 truncate text-muted-foreground">
                              {line.label}
                            </span>
                            <span className="min-w-0 truncate text-muted-foreground tabular-nums">
                              {line.before}
                            </span>
                            <span aria-hidden="true">→</span>
                            <span className="min-w-0 truncate font-medium tabular-nums">
                              {line.after}
                            </span>
                            {line.delta ? (
                              <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                                {line.delta}
                              </span>
                            ) : null}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {expired ? <Alert variant="warning">{t("expired")}</Alert> : null}
            <form
              className="flex flex-col gap-2 md:flex-row md:items-end md:justify-end"
              onSubmit={(event) => {
                event.preventDefault();
                setNow(Date.now());
                if (view.expiresAt && new Date(view.expiresAt).getTime() <= Date.now()) return;
                if (token && confirmed) props.onApply(token, count);
              }}
            >
              {needsTyping && token && !expired ? (
                <label className="flex flex-col gap-1.5 text-sm font-medium md:me-auto">
                  {t("typeCount", { count })}
                  <input
                    value={typed}
                    onChange={(event) => setTyped(event.target.value)}
                    inputMode="numeric"
                    autoComplete="off"
                    className={cn(inputClassName, "md:w-40")}
                  />
                </label>
              ) : null}
              <Button
                type="button"
                variant="outline"
                disabled={props.applying}
                onClick={props.onClose}
              >
                {t("cancel")}
              </Button>
              {expired ? (
                <Button type="button" onClick={props.onRefresh}>
                  {t("refresh")}
                </Button>
              ) : token ? (
                <Button
                  type="submit"
                  disabled={!confirmed || props.applying}
                  focusableWhenDisabled
                  aria-busy={props.applying || undefined}
                >
                  {props.applying ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
                  {t("apply", { count })}
                </Button>
              ) : null}
            </form>
            {props.applying ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t("applying")}
              </p>
            ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
