// "My activities" (manifest page /crm/activities/mine, SPEC): the activities assigned to the person
// — Overdue, Today, Upcoming, Done (the 10 latest) — read through the generic data service as the
// person (RLS, read on activities; up to 200), each with its due time in the company's time zone,
// its contact or deal, and a quick "Mark done" (one save, undoable).
import { CalendarCheck, List, Plus } from "lucide-react";
import Link from "next/link";

import { cn } from "@/core/lib/utils";
import { buttonVariants } from "@/core/ui/button";
import type { ModulePageProps } from "@/core/views/module-page";
import { EmptyState } from "@/core/views/states";

import { activityGroups, groupActivities } from "../activities";

import { MarkDone } from "./mark-done";
import { UndoHost } from "./undo-host";

const MAX = 200;
const DONE_SHOWN = 10;

export default async function MyActivitiesPage({
  engine,
  actor,
  context,
  actions,
}: ModulePageProps) {
  const { t } = context;
  const [result, schema] = await Promise.all([
    engine.data.list(
      actor,
      "crm.activity",
      {
        filters: [{ field: "assigned_to", operator: "in", values: [actor.userId] }],
        sort: { field: "due_at", direction: "asc" },
        pageSize: MAX,
      },
      "strict",
    ),
    engine.resolver.getModelSchema("crm.activity", actor),
  ]);
  const kinds = schema.field("kind");
  const kindLabel = (value: unknown) => {
    const option =
      kinds?.type === "choice" ? kinds.options.find((o) => o.value === value) : undefined;
    return option ? context.label(option.label) : "";
  };
  const rows = result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    kind: kindLabel(row.values.kind),
    due: String(row.values.due_at ?? ""),
    done: row.values.done === true,
    related:
      result.relationTitles.get(String(row.values.deal ?? "")) ??
      result.relationTitles.get(String(row.values.contact ?? "")) ??
      "",
  }));
  const groups = groupActivities(rows, new Date(), context.timeZone);
  groups.done = groups.done.reverse().slice(0, DONE_SHOWN);
  const empty = activityGroups.every((group) => groups[group].length === 0);

  return (
    <section aria-labelledby="mine-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 id="mine-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {t("crm.mine.title")}
        </h1>
        <div className="ms-auto flex flex-wrap gap-2">
          <Link href="/crm/activities" className={buttonVariants({ variant: "outline" })}>
            <List aria-hidden="true" />
            {t("crm.mine.all")}
          </Link>
          {schema.access.create ? (
            <Link
              href={`/crm/activities/new?assigned_to=${actor.userId}`}
              className={buttonVariants({ variant: "default" })}
            >
              <Plus aria-hidden="true" />
              {t("crm.mine.new")}
            </Link>
          ) : null}
        </div>
      </div>
      <UndoHost previewUndo={actions.previewUndo} applyUndo={actions.applyUndo}>
        {empty ? (
          <EmptyState title={t("crm.mine.emptyTitle")} text={t("crm.mine.emptyText")} />
        ) : (
          activityGroups.map((group) =>
            groups[group].length === 0 ? null : (
              <section
                key={group}
                aria-labelledby={`mine-${group}`}
                data-group={group}
                className="flex flex-col gap-2"
              >
                <h2
                  id={`mine-${group}`}
                  className={cn(
                    "flex items-center gap-2 text-sm font-semibold",
                    group === "overdue" && "text-danger",
                  )}
                >
                  {t(`crm.mine.groups.${group}`)}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {context.formatters.number(groups[group].length)}
                  </span>
                </h2>
                <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
                  {groups[group].map((activity) => (
                    <li
                      key={activity.id}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
                    >
                      {activity.done ? (
                        <CalendarCheck
                          aria-hidden="true"
                          className="size-4 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                      <div className="flex min-w-0 flex-1 flex-col">
                        <Link
                          href={`/crm/activities/${activity.id}`}
                          className={cn(
                            "truncate rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                            activity.done && "text-muted-foreground line-through",
                          )}
                        >
                          {activity.title}
                        </Link>
                        <span className="truncate text-xs text-muted-foreground">
                          {[
                            activity.kind,
                            activity.due ? context.formatters.dateTime(activity.due) : "",
                            activity.related,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      {activity.done ? null : (
                        <MarkDone id={activity.id} title={activity.title} save={actions.save} />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ),
          )
        )}
      </UndoHost>
    </section>
  );
}
