// Pagination of a list page (docs/design.md 11.2): rows per page (from 768 px), "1–25 de 312"
// announced politely, previous and next as links (disabled at the ends). Shared by the generic
// list and the audit log.
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type * as React from "react";

import { cn } from "@/core/lib/utils";
import { buttonVariants } from "@/core/ui/button";

import { PageSizeSelect } from "./page-size";

function PageLink({
  href,
  label,
  icon,
  iconAfter = false,
}: {
  href: string | null;
  label: string;
  icon: React.ReactNode;
  iconAfter?: boolean;
}) {
  const content = (
    <>
      {iconAfter ? null : icon}
      <span>{label}</span>
      {iconAfter ? icon : null}
    </>
  );
  if (!href) {
    return (
      <span
        aria-disabled="true"
        className={cn(buttonVariants({ variant: "outline" }), "pointer-events-none opacity-50")}
      >
        {content}
      </span>
    );
  }
  return (
    <Link href={href} scroll={false} className={buttonVariants({ variant: "outline" })}>
      {content}
    </Link>
  );
}

export interface ListPaginationProps {
  readonly label: string;
  readonly rowsPerPage: string;
  readonly sizes: readonly number[];
  readonly pageSize: number;
  /** "1–25 de 312", already localized. */
  readonly range: string;
  readonly previous: { readonly label: string; readonly href: string | null };
  readonly next: { readonly label: string; readonly href: string | null };
}

export function ListPagination(props: ListPaginationProps) {
  return (
    <nav aria-label={props.label} className="flex flex-wrap items-center justify-between gap-3">
      <div className="hidden md:block">
        <PageSizeSelect label={props.rowsPerPage} sizes={props.sizes} current={props.pageSize} />
      </div>
      <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
        {props.range}
      </p>
      <div className="flex gap-2">
        <PageLink
          href={props.previous.href}
          label={props.previous.label}
          icon={<ChevronLeft aria-hidden="true" />}
        />
        <PageLink
          href={props.next.href}
          label={props.next.label}
          icon={<ChevronRight aria-hidden="true" />}
          iconAfter
        />
      </div>
    </nav>
  );
}
