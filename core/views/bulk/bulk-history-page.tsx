// The history page of a model's bulk operations (docs/design.md 11.7; DIRECTRICES 13.2): newest
// first, 50 a page, each with "Undo" where the person may undo it (13.3: the preview warns that
// later changes are overwritten). For people who may read the model and hold `bulk` (the bulk
// editor's own people); anyone else gets the refused state. The bulk editor links here.
import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import { can } from "@/core/permissions/can";
import { buttonVariants } from "@/core/ui/button";

import type { ViewContext } from "../format";
import type { SearchParamsRecord } from "../list/list-view";
import type { RecordActions } from "../module-page";
import { EmptyState, PermissionDenied } from "../states";

import { HistoryList } from "./components/history-list";
import { bulkHistoryForView } from "./service";

export interface BulkHistoryPageProps {
  readonly engine: Engine;
  readonly actor: Actor;
  readonly context: ViewContext;
  readonly searchParams: SearchParamsRecord;
  readonly actions: RecordActions;
  readonly subject: string;
  readonly basePath: string;
  readonly editorHref: string;
}

export async function BulkHistoryPage(props: BulkHistoryPageProps) {
  const { engine, actor, context } = props;
  const { t } = context;
  const schema = await engine.resolver.getModelSchema(props.subject, actor);
  const heading = (
    <h1 id="bulk-history-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
      {t("views.bulk.history.title")}
    </h1>
  );
  const back = (
    <Link
      href={props.editorHref}
      className="inline-flex items-center gap-1 self-start rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ChevronLeft aria-hidden="true" className="size-4" />
      {t("views.bulk.history.back")}
    </Link>
  );
  if (!schema.access.read || !(await can(actor, "bulk", "write"))) {
    return (
      <section aria-labelledby="bulk-history-title" className="flex flex-col gap-4">
        {back}
        {heading}
        <PermissionDenied title={t("views.denied.title")} text={t("views.denied.text")} />
      </section>
    );
  }
  const raw = props.searchParams.page;
  const page = Number(typeof raw === "string" ? raw : "1") || 1;
  const history = await bulkHistoryForView(engine, actor, props.subject, page, context);
  const link = (target: number) => `${props.basePath}${target > 1 ? `?page=${target}` : ""}`;
  return (
    <section aria-labelledby="bulk-history-title" className="flex min-w-0 flex-col gap-4">
      {back}
      {heading}
      <p className="text-sm text-muted-foreground">{t("views.bulk.history.warning")}</p>
      {history.rows.length === 0 ? (
        <EmptyState title={t("views.bulk.history.empty")} text={t("views.bulk.history.warning")} />
      ) : (
        <HistoryList
          rows={history.rows}
          previewUndo={props.actions.previewUndo}
          applyUndo={props.actions.applyUndo}
        />
      )}
      <nav className="flex justify-between gap-2" aria-label={t("views.bulk.history.title")}>
        {history.page > 1 ? (
          <Link href={link(history.page - 1)} className={buttonVariants({ variant: "outline" })}>
            {t("views.bulk.history.previous")}
          </Link>
        ) : (
          <span />
        )}
        {history.hasMore ? (
          <Link href={link(history.page + 1)} className={buttonVariants({ variant: "outline" })}>
            {t("views.bulk.history.next")}
          </Link>
        ) : null}
      </nav>
    </section>
  );
}
