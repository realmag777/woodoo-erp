// The core's dashboard widget "Recent operations" (slot `dashboard.widgets`, docs/design.md 11.6):
// the last five operations the person may see, each with what it did, who did it (an agent or an
// integration by its key's name and owner, with the actor type's icon), when, how many records,
// and an "undone" mark; each row opens the operation in the audit log. Shown only to holders of
// `audit` (the slot's permission), and the query checks again.
import Link from "next/link";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { viewContext } from "@/core/views/format";

import { recentOperations } from "../recent";
import { actorText, kindLabel, summaryFieldLabels, summaryText } from "../view";

import { ActorTypeLabel } from "./actor-type";

const AUDIT_PATH = "/settings/audit";
const card = "flex h-full flex-col gap-2 rounded-lg border border-border bg-card p-4";
const more =
  "mt-auto self-start rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export async function RecentOperationsWidget({ actor, engine }: { actor: Actor; engine: Engine }) {
  const [context, recent] = await Promise.all([viewContext(), recentOperations(actor)]);
  if (!recent) return null;
  const { t, formatters } = context;
  const schemas = new Map(
    await Promise.all(
      [...new Set(recent.items.map((item) => item.subject))].map(
        async (subject) =>
          [
            subject,
            await engine.resolver.getModelSchema(subject, actor).catch(() => null),
          ] as const,
      ),
    ),
  );
  return (
    <section aria-labelledby="widget-recent-ops" className={card} data-testid="widget-recent-ops">
      <h2 id="widget-recent-ops" className="text-sm text-muted-foreground">
        {t("shell.dashboard.recent.title")}
      </h2>
      {recent.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("shell.dashboard.recent.none")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {recent.items.map((item) => {
            const summary = item.summary?.key
              ? summaryText(
                  { summary: item.summary, action: "update" },
                  context,
                  summaryFieldLabels(schemas.get(item.subject) ?? null, context),
                )
              : kindLabel(item.kind, context);
            return (
              <li
                key={item.id}
                className="flex min-h-10 flex-col gap-0.5 py-1.5 text-sm"
                data-operation={item.id}
                data-actor-type={item.actorType}
              >
                <Link
                  href={`${AUDIT_PATH}?f[operation][eq]=${item.id}`}
                  className="min-w-0 truncate rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {summary}
                </Link>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                  <span className="min-w-0 max-w-full">
                    <ActorTypeLabel
                      type={item.actorType}
                      label={actorText(item, recent.people, context)}
                    />
                  </span>
                  <span className="sr-only">{t(`audit.actorTypes.${item.actorType}`)}</span>
                  <time dateTime={item.createdAt} className="tabular-nums">
                    {formatters.dateTime(item.createdAt)}
                  </time>
                  <span className="tabular-nums">
                    {t("shell.dashboard.recent.records", { count: item.recordCount })}
                  </span>
                  {item.status === "undone" ? (
                    <span className="rounded-full bg-status-cancelled-bg px-2 text-status-cancelled-fg">
                      {t("audit.statuses.undone")}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <Link href={AUDIT_PATH} className={more}>
        {t("shell.dashboard.recent.viewAll")}
      </Link>
    </section>
  );
}
