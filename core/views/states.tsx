// Screen states (DIRECTRICES 5.5, docs/design.md 12): empty (nothing yet / no results),
// permission denied and loading skeletons, shared by every generic view.
import { Inbox, Lock, SearchX } from "lucide-react";
import Link from "next/link";
import type * as React from "react";

import { cn } from "@/core/lib/utils";
import { buttonVariants } from "@/core/ui/button";

function StateBlock({
  icon: Icon,
  title,
  text,
  children,
  role,
  iconClass = "text-muted-foreground",
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  title: string;
  text: string;
  children?: React.ReactNode;
  role?: "status" | "alert";
  iconClass?: string;
}) {
  return (
    <div
      role={role}
      className="mx-auto flex w-full max-w-[400px] flex-col items-center gap-2 px-4 py-12 text-center"
    >
      <Icon aria-hidden="true" className={cn("size-10", iconClass)} />
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-sm text-muted-foreground">{text}</p>
      {children ? <div className="flex flex-wrap justify-center gap-2 pt-2">{children}</div> : null}
    </div>
  );
}

/** Nothing yet: optionally a create action when the user may create. */
export function EmptyState({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: { href: string; label: string };
}) {
  return (
    <StateBlock icon={Inbox} title={title} text={text} role="status">
      {action ? (
        <Link href={action.href} className={buttonVariants()}>
          {action.label}
        </Link>
      ) : null}
    </StateBlock>
  );
}

/** No results for this search or filter, with a way back to the whole list. */
export function NoResultsState({
  title,
  text,
  clear,
}: {
  title: string;
  text: string;
  clear: { href: string; label: string };
}) {
  return (
    <StateBlock icon={SearchX} title={title} text={text} role="status">
      <Link href={clear.href} className={buttonVariants({ variant: "outline" })}>
        {clear.label}
      </Link>
    </StateBlock>
  );
}

/** Permission denied (design.md 12): no data, no hint of what exists. */
export function PermissionDenied({ title, text }: { title: string; text: string }) {
  return <StateBlock icon={Lock} title={title} text={text} role="alert" />;
}

/** Skeleton of a list page: header, toolbar and rows at the person's density (no jump). */
export function ListSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className="flex flex-col gap-4 motion-safe:animate-pulse"
    >
      <div className="h-8 w-48 rounded-md bg-muted" />
      <div className="flex gap-2">
        <div className="h-9 flex-1 rounded-md bg-muted md:max-w-sm" />
        <div className="h-9 w-24 rounded-md bg-muted" />
      </div>
      <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-border">
        {Array.from({ length: 8 }, (_, index) => (
          // The rows the list will draw: 40 px, 32 px in compact density (desktop only).
          <div key={index} className="h-10 bg-muted/60 md:compact:h-8" />
        ))}
      </div>
    </div>
  );
}

/** Skeleton of a record page: header block and form fields. */
export function RecordSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className="flex flex-col gap-4 motion-safe:animate-pulse"
    >
      <div className="h-4 w-24 rounded bg-muted" />
      <div className="h-8 w-64 rounded-md bg-muted" />
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="flex flex-col gap-2">
            <div className="h-4 w-24 rounded bg-muted" />
            <div className="h-9 rounded-md bg-muted" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Skeleton of any page inside the shell: a title, a line of text and content blocks. */
export function PageSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      aria-busy="true"
      className="flex flex-col gap-4 motion-safe:animate-pulse"
    >
      <div className="h-8 w-56 rounded-md bg-muted" />
      <div className="h-4 w-72 max-w-full rounded bg-muted" />
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="h-28 rounded-lg bg-muted/60" />
        ))}
      </div>
    </div>
  );
}
