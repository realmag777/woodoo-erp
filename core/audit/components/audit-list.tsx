// The audit log page (DIRECTRICES 3.4, 5.4, 5.5; docs/design.md 11.2, 11.8): every write — who,
// when, which kind of actor, the operation, the model and record, the action — with search,
// filters (person, model, actor type, operation kind, date range), sort by time, pagination,
// the list density, CSV export of the current filter, and the detail drawer of one entry. The
// URL holds the state. The page checks the `audit` capability first; RLS gives the rows.
import { ArrowDown, ArrowUp, Download, X } from "lucide-react";
import Link from "next/link";

import { pageRange } from "@/core/data/query";
import type { Density } from "@/core/preferences/density";
import { buttonVariants } from "@/core/ui/button";
import type { ViewContext } from "@/core/views/format";
import { DensityToggle } from "@/core/views/list/density-toggle";
import { FilterPanel, type FilterDescriptor } from "@/core/views/list/filter-panel";
import { ListPagination } from "@/core/views/list/pagination";
import { SearchBox } from "@/core/views/list/search-box";
import type { ApplyUndoAction, PreviewUndoAction } from "@/core/views/record/undo-dialog";
import { EmptyState, NoResultsState } from "@/core/views/states";

import { AUDIT_PAGE_SIZES, type AuditFilterKey, type AuditQuery } from "../query";
import { auditHref, type AuditEntryView, type AuditListView } from "../view";

import { ActorTypeLabel } from "./actor-type";
import { AuditEntryDrawer } from "./entry-drawer";

const BASE_PATH = "/settings/audit";
const EXPORT_PATH = "/api/audit/export";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function current(query: AuditQuery, field: AuditFilterKey): Record<string, string[]> {
  return Object.fromEntries(
    query.filters
      .filter((filter) => filter.field === field)
      .map((filter) => [filter.operator, [...filter.raw]]),
  );
}

function descriptors(view: AuditListView, context: ViewContext): FilterDescriptor[] {
  const { t } = context;
  const { query, choices } = view;
  const options = (field: "user" | "subject" | "actor" | "kind") => ({
    key: field,
    label: t(`audit.filters.${field}`),
    kind: "options" as const,
    options: choices[`${field}s` as const],
    current: current(query, field),
  });
  // The date range first: the person list may be long.
  return [
    { key: "time", label: t("audit.filters.time"), kind: "date", current: current(query, "time") },
    options("actor"),
    options("user"),
    options("subject"),
    options("kind"),
  ];
}

export interface AuditListProps {
  readonly view: AuditListView;
  /** The entry of `?entry=`: undefined when none was asked for, null when not readable. */
  readonly entry: AuditEntryView | null | undefined;
  readonly density: Density;
  readonly context: ViewContext;
  readonly previewUndo: PreviewUndoAction;
  readonly applyUndo: ApplyUndoAction;
}

export function AuditList({
  view,
  entry,
  density,
  context,
  previewUndo,
  applyUndo,
}: AuditListProps) {
  const { t } = context;
  const { query, rows, total } = view;
  const title = t("settings.sections.audit.title");
  const filtered = query.q !== "" || query.filters.length > 0;
  const href = (changes: Partial<AuditQuery>, entryId?: string) =>
    auditHref(BASE_PATH, { ...query, ...changes }, entryId);
  const exportParams = new URL(href({ page: 1 }), "http://x").searchParams;
  exportParams.delete("size");
  exportParams.delete("page");
  const exportHref = `${EXPORT_PATH}${exportParams.size > 0 ? `?${exportParams.toString()}` : ""}`;
  const { first, last } = pageRange(query, rows.length);
  const pages = Math.max(1, Math.ceil(total / query.pageSize));
  const sortLabel = t("audit.columns.time");
  const nextDirection = query.direction === "desc" ? "asc" : "desc";
  const SortIcon = query.direction === "desc" ? ArrowDown : ArrowUp;
  const cell = "px-3 py-2 md:compact:px-2 md:compact:py-1 md:compact:text-cell";

  return (
    <section aria-labelledby="audit-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 id="audit-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {title}
        </h1>
        <span
          className="text-sm text-muted-foreground tabular-nums"
          aria-label={t("views.list.total", { count: total })}
        >
          {context.formatters.number(total)}
        </span>
        <div className="ms-auto flex flex-wrap gap-2">
          <a href={exportHref} download className={buttonVariants({ variant: "outline" })}>
            <Download aria-hidden="true" />
            {t("views.list.export")}
          </a>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{t("settings.audit.description")}</p>

      <div className="flex flex-wrap items-center gap-2">
        <SearchBox
          label={t("views.list.searchLabel")}
          placeholder={t("audit.searchPlaceholder")}
          term={query.q}
        />
        <FilterPanel
          key={href({ page: 1 })}
          filters={descriptors(view, context)}
          activeCount={query.filters.length}
          sort={{
            options: [
              { value: "time:desc", label: t("views.list.sortDesc", { field: sortLabel }) },
              { value: "time:asc", label: t("views.list.sortAsc", { field: sortLabel }) },
            ],
            current: query.direction === "asc" ? "time:asc" : "",
          }}
          dates={{ locale: context.locale, timeZone: context.timeZone }}
        />
        {view.chips.map(({ filter, text }) => (
          <Link
            key={`${filter.field}:${filter.operator}`}
            href={href({ page: 1, filters: query.filters.filter((other) => other !== filter) })}
            scroll={false}
            aria-label={t("views.filters.remove", { filter: text })}
            className={`inline-flex h-8 max-w-full items-center gap-1 rounded-full border border-border bg-muted px-3 text-xs font-medium hover:bg-accent ${focusRing}`}
          >
            <span className="truncate">{text}</span>
            <X aria-hidden="true" className="size-3.5 shrink-0" />
          </Link>
        ))}
        {filtered ? (
          <Link
            href={href({ q: "", page: 1, filters: [] })}
            scroll={false}
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            {t("views.filters.clear")}
          </Link>
        ) : null}
        <div className="ms-auto hidden md:block">
          <DensityToggle initial={density} label={t("views.list.compact")} />
        </div>
      </div>

      {rows.length === 0 ? (
        filtered || total > 0 ? (
          <NoResultsState
            title={t("views.list.noResultsTitle")}
            text={t("views.list.noResultsText")}
            clear={{ href: BASE_PATH, label: t("views.filters.clear") }}
          />
        ) : (
          <EmptyState title={t("audit.emptyTitle")} text={t("audit.emptyText")} />
        )
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-border bg-card md:block">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{title}</caption>
              <thead className="border-b border-border">
                <tr className="text-xs text-muted-foreground">
                  <th
                    scope="col"
                    aria-sort={query.direction === "desc" ? "descending" : "ascending"}
                    className="h-10 px-3 text-start font-medium whitespace-nowrap"
                  >
                    <Link
                      href={href({ page: 1, direction: nextDirection })}
                      scroll={false}
                      aria-label={t("views.list.sortBy", { field: sortLabel })}
                      className={`inline-flex items-center gap-1 rounded-sm text-foreground hover:text-foreground ${focusRing}`}
                    >
                      {sortLabel}
                      <SortIcon aria-hidden="true" className="size-3.5" />
                    </Link>
                  </th>
                  {(
                    ["actor", "actorType", "operation", "record", "subject", "action"] as const
                  ).map((key) => (
                    <th
                      key={key}
                      scope="col"
                      className="h-10 px-3 text-start font-medium whitespace-nowrap"
                    >
                      {t(`audit.columns.${key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="h-10 border-b border-border align-middle last:border-b-0 hover:bg-muted/50 md:compact:h-8"
                  >
                    <td className={`${cell} whitespace-nowrap`}>
                      <Link
                        href={href({}, row.id)}
                        scroll={false}
                        aria-label={t("audit.openEntry", { time: row.time })}
                        className={`font-medium text-primary tabular-nums underline-offset-4 hover:underline ${focusRing}`}
                      >
                        <time dateTime={row.timeIso}>{row.time}</time>
                      </Link>
                    </td>
                    <td className={`${cell} max-w-44 truncate`} title={row.actor}>
                      {row.actor}
                    </td>
                    <td className={`${cell} whitespace-nowrap`}>
                      <ActorTypeLabel type={row.actorType} label={row.actorTypeLabel} />
                    </td>
                    <td className={`${cell} max-w-52 truncate`} title={row.summary}>
                      {row.summary}
                    </td>
                    <td className={`${cell} max-w-44 truncate`} title={row.record}>
                      {row.record}
                    </td>
                    <td className={`${cell} whitespace-nowrap`}>{row.subjectLabel}</td>
                    <td className={`${cell} whitespace-nowrap`}>{row.actionLabel}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card md:hidden">
            {rows.map((row) => (
              <li key={row.id}>
                <Link
                  href={href({}, row.id)}
                  scroll={false}
                  className={`flex min-h-14 min-w-0 flex-col gap-1 rounded-sm px-3 py-3 ${focusRing}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{row.summary}</span>
                    <time
                      dateTime={row.timeIso}
                      className="shrink-0 text-xs text-muted-foreground tabular-nums"
                    >
                      {row.time}
                    </time>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {/* Who, then "·" on the same line; the system is named once. */}
                    <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
                      <ActorTypeLabel type={row.actorType} label={row.actorTypeLabel} />
                      {row.actorType === "system" ? null : (
                        <span className="min-w-0 truncate">{row.actor}</span>
                      )}
                      <span aria-hidden="true">·</span>
                    </span>
                    <span className="min-w-0 truncate">
                      {row.subjectLabel}: {row.record}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      {rows.length > 0 ? (
        <ListPagination
          label={t("views.list.pagination")}
          rowsPerPage={t("views.list.rowsPerPage")}
          sizes={AUDIT_PAGE_SIZES}
          pageSize={query.pageSize}
          range={t("views.list.range", { first, last, total })}
          previous={{
            label: t("views.list.previous"),
            href: query.page > 1 ? href({ page: query.page - 1 }) : null,
          }}
          next={{
            label: t("views.list.next"),
            href: query.page < pages ? href({ page: query.page + 1 }) : null,
          }}
        />
      ) : null}

      {entry !== undefined ? (
        <AuditEntryDrawer
          key={entry?.id ?? "none"}
          entry={entry}
          closeHref={href({})}
          previewUndo={previewUndo}
          applyUndo={applyUndo}
        />
      ) : null}
    </section>
  );
}
