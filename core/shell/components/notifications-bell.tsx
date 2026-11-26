"use client";

// The notifications bell (DIRECTRICES 12.2; docs/design.md 11.1): mentions only. The unread count
// comes from a server action every 60 s while the tab is visible (no realtime service), and at
// once when the tab becomes visible again; the badge shows up to "9+". The list opens in a
// popover from 1024 px and in a full-height drawer below, from the same trigger; each item says
// who mentioned you, on which record, the start of the note and when. Opening one asks the server
// again whether the record is still readable: if not, the item shows that instead of leading
// anywhere. "Mark all as read", announced by a live region.
import { Bell, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";

import type { NotificationRow } from "@/core/timeline/types";
import { RelativeTimeText } from "@/core/timeline/components/relative-time";
import { Alert } from "@/core/ui/alert";
import { Button } from "@/core/ui/button";
import { DrawerTitle, SheetDrawer, SheetDrawerContent } from "@/core/ui/drawer";
import { lockedClass, usePendingLock } from "@/core/ui/leave-guard";
import { Popover, PopoverContent, PopoverTitle } from "@/core/ui/popover";
import { Tooltip } from "@/core/ui/tooltip";
import { cn } from "@/core/lib/utils";

import { useShell } from "./shell-context";
import { SHELL_DESKTOP, useMediaQuery } from "./use-media-query";

/** How often the unread count is asked for while the tab is visible. */
export const POLL_MS = 60_000;

type ListState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ok"; readonly items: readonly NotificationRow[] };

function badgeText(count: number): string {
  return count > 9 ? "9+" : String(count);
}

function NotificationList({
  state,
  refused,
  onOpen,
  onRetry,
  onMarkAll,
  marking,
}: {
  state: ListState;
  refused: ReadonlySet<string>;
  onOpen: (item: NotificationRow) => void;
  onRetry: () => void;
  onMarkAll: () => void;
  marking: boolean;
}) {
  const t = useTranslations("shell.notifications");
  // While a page holds unsaved work, opening a record elsewhere is disabled (leave-guard.ts).
  const locked = usePendingLock();
  const tl = useTranslations("views.leaveGuard");
  if (state.status === "loading" || state.status === "idle") {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
        <Loader2 aria-hidden="true" className="size-4 animate-spin" />
        {t("loading")}
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <Alert variant="danger" className="flex flex-col items-start gap-2">
        <span>{t("error")}</span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t("retry")}
        </Button>
      </Alert>
    );
  }
  if (state.items.length === 0) {
    return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  }
  const unread = state.items.some((item) => !item.read);
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {unread ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-end"
          onClick={onMarkAll}
          disabled={marking}
          focusableWhenDisabled
          aria-busy={marking || undefined}
        >
          {t("markAll")}
        </Button>
      ) : null}
      <ul className="-mx-2 flex flex-col">
        {state.items.map((item) => {
          const denied = !item.readable || refused.has(item.id);
          const who = t("mentioned", { name: item.actorName ?? t("someone") });
          return (
            <li key={item.id}>
              <button
                type="button"
                data-notification={item.id}
                onClick={() => (locked ? undefined : onOpen(item))}
                {...(locked ? { "aria-disabled": true, title: tl("cue") } : {})}
                className={cn(
                  "flex w-full min-h-10 items-start gap-2 rounded-md px-2 py-2 text-start outline-none hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  lockedClass,
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    item.read ? "bg-transparent" : "bg-primary",
                  )}
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-sm font-medium">
                    {who}
                    {!item.read ? <span className="sr-only"> ({t("unread")})</span> : null}
                  </span>
                  {denied ? (
                    <span className="text-sm text-muted-foreground">{t("refused")}</span>
                  ) : (
                    <>
                      {item.title ? <span className="truncate text-sm">{item.title}</span> : null}
                      {item.excerpt ? (
                        <span className="line-clamp-2 text-sm text-muted-foreground">
                          {item.excerpt}
                        </span>
                      ) : null}
                    </>
                  )}
                  <RelativeTimeText at={item.createdAt} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function NotificationsBell() {
  const t = useTranslations("shell.notifications");
  const tc = useTranslations("common");
  const router = useRouter();
  const desktop = useMediaQuery(SHELL_DESKTOP);
  const { actions } = useShell();
  const [unread, setUnread] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const [list, setList] = React.useState<ListState>({ status: "idle" });
  const [refused, setRefused] = React.useState<ReadonlySet<string>>(new Set());
  const [marking, startMarking] = React.useTransition();
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const panelId = React.useId();
  // Announced by a polite live region ("All marked as read").
  const [announcement, setAnnouncement] = React.useState("");

  // The unread count: now, every 60 s while visible, and when the tab becomes visible again.
  React.useEffect(() => {
    let cancelled = false;
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      actions.notificationsSummary().then(
        (result) => {
          if (!cancelled && result.status === "ok") setUnread(result.unread);
        },
        () => {},
      );
    };
    poll();
    const timer = window.setInterval(poll, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [actions]);

  const load = React.useCallback(() => {
    setList({ status: "loading" });
    actions.notificationsList().then(
      (result) => {
        if (result.status !== "ok") {
          setList({ status: "error" });
          return;
        }
        setList({ status: "ok", items: result.items });
        setUnread(result.unread);
      },
      () => setList({ status: "error" }),
    );
  }, [actions]);

  function onOpenChange(next: boolean) {
    setOpen(next);
    setAnnouncement("");
    if (next) load();
  }

  function markLocally(ids: ReadonlySet<string> | "all") {
    setList((current) =>
      current.status === "ok"
        ? {
            status: "ok",
            items: current.items.map((item) =>
              ids === "all" || ids.has(item.id) ? { ...item, read: true } : item,
            ),
          }
        : current,
    );
  }

  function openItem(item: NotificationRow) {
    void actions.openNotification(item.id).then(
      (result) => {
        if (!item.read) setUnread((count) => Math.max(0, count - 1));
        markLocally(new Set([item.id]));
        if (result.status === "ok") {
          setOpen(false);
          router.push(result.href);
          return;
        }
        setRefused((current) => new Set([...current, item.id]));
      },
      () => setRefused((current) => new Set([...current, item.id])),
    );
  }

  function markAll() {
    startMarking(async () => {
      const result = await actions.markNotificationsRead("all");
      if (result.status !== "ok") return;
      setUnread(0);
      markLocally("all");
      setAnnouncement(t("markedAll"));
    });
  }

  const label = unread > 0 ? t("labelUnread", { count: unread }) : t("label");
  const trigger = (
    <Button
      ref={triggerRef}
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      className="relative"
      onClick={() => onOpenChange(!open)}
    >
      <Bell aria-hidden="true" />
      {unread > 0 ? (
        <span
          aria-hidden="true"
          data-testid="notifications-badge"
          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[0.625rem] leading-none font-semibold text-destructive-foreground tabular-nums"
        >
          {badgeText(unread)}
        </span>
      ) : null}
    </Button>
  );
  // The live region sits inside the open list: a modal drawer hides everything outside it.
  const body = (
    <>
      <NotificationList
        state={list}
        refused={refused}
        onOpen={openItem}
        onRetry={load}
        onMarkAll={markAll}
        marking={marking}
      />
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );

  // Back to the bell on close — unless the person has already moved on (clicked the user menu,
  // pressed Ctrl+K): the focus is then elsewhere and stays there.
  const returnFocus = () => {
    const active = document.activeElement;
    const popup = active?.closest("[data-slot=popover]");
    return !active || active === document.body || popup ? triggerRef.current : false;
  };

  // One plain trigger at every width: it never remounts when the page learns the screen size, so
  // a click right after loading opens the list. The containers only follow the shared state: a
  // popover anchored to the trigger from 1024 px; below, a drawer, with no popover mounted at all
  // (its outside-press and focus-out dismissal would close the drawer on every tap inside it).
  return (
    <>
      <Tooltip label={label}>{trigger}</Tooltip>
      {desktop ? (
        <Popover
          open={open}
          onOpenChange={(next, details) => {
            // A press on the bell itself is its own toggle (the trigger's click).
            const target = details.event?.target;
            if (!next && target instanceof Node && triggerRef.current?.contains(target)) return;
            onOpenChange(next);
          }}
        >
          <PopoverContent
            id={panelId}
            align="end"
            anchor={triggerRef}
            finalFocus={returnFocus}
            className="w-[360px]"
          >
            <PopoverTitle>{t("title")}</PopoverTitle>
            {body}
          </PopoverContent>
        </Popover>
      ) : (
        <SheetDrawer open={open} onOpenChange={onOpenChange}>
          <SheetDrawerContent id={panelId} closeLabel={tc("close")}>
            <DrawerTitle>{t("title")}</DrawerTitle>
            {body}
          </SheetDrawerContent>
        </SheetDrawer>
      )}
    </>
  );
}
