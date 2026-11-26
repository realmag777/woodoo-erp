// The pipeline (manifest page /crm/pipeline, docs/design.md 11.5): the stages as columns, in
// their order, and the deals as cards, read through the generic data service as the person (RLS,
// read on deals and stages; up to 200 deals, by expected close date). The board itself is the
// client component; every move is one save of the deal through the app's record action.
import { List, Plus } from "lucide-react";
import Link from "next/link";

import { isoToLocalDateTime } from "@/core/fields/dates";
import { isStatusTone } from "@/core/fields/types";
import { buttonVariants } from "@/core/ui/button";
import type { ModulePageProps } from "@/core/views/module-page";

import { isStageKind } from "../models/stage";
import { boardSignature, type PipelineColumn } from "../pipeline";

import { PipelineBoard } from "./pipeline-board";

const MAX_DEALS = 200;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export default async function PipelinePage({ engine, actor, context, actions }: ModulePageProps) {
  const { t } = context;
  const [stages, deals, dealSchema] = await Promise.all([
    engine.data.list(actor, "crm.stage", {
      pageSize: MAX_DEALS,
      sort: { field: "position", direction: "asc" },
    }),
    engine.data.list(actor, "crm.deal", {
      pageSize: MAX_DEALS,
      sort: { field: "expected_close", direction: "asc" },
    }),
    engine.resolver.getModelSchema("crm.deal", actor),
  ]);

  const columns: PipelineColumn[] = stages.rows.map((stage) => {
    const kind = stage.values.kind;
    const tone = stage.values.color;
    return {
      id: stage.id,
      name: text(stage.values.name),
      kind: isStageKind(kind) ? kind : "open",
      tone: isStatusTone(tone) ? tone : "draft",
      cards: deals.rows
        .filter((deal) => deal.values.stage === stage.id)
        .map((deal) => ({
          id: deal.id,
          title: deal.title,
          contact: deals.relationTitles.get(text(deal.values.contact)) ?? "",
          value: typeof deal.values.expected_value === "number" ? deal.values.expected_value : null,
          close: text(deal.values.expected_close) || null,
          owner: deals.relationTitles.get(text(deal.values.owner)) ?? null,
          version: deal.version,
        })),
    };
  });
  const today = isoToLocalDateTime(new Date().toISOString(), context.timeZone).slice(0, 10);

  return (
    <section aria-labelledby="pipeline-title" className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 id="pipeline-title" className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">
          {t("crm.pipeline.title")}
        </h1>
        <div className="ms-auto flex flex-wrap gap-2">
          <Link href="/crm/deals" className={buttonVariants({ variant: "outline" })}>
            <List aria-hidden="true" />
            {t("crm.pipeline.list")}
          </Link>
          {dealSchema.access.create ? (
            <Link href="/crm/deals/new" className={buttonVariants({ variant: "default" })}>
              <Plus aria-hidden="true" />
              {t("crm.pipeline.newDeal")}
            </Link>
          ) : null}
        </div>
      </div>
      {deals.total > MAX_DEALS ? (
        <p className="text-sm text-muted-foreground">
          {t("crm.pipeline.limited", { shown: MAX_DEALS, total: deals.total })}
        </p>
      ) : null}
      <PipelineBoard
        columns={columns}
        signature={boardSignature(columns)}
        canMove={dealSchema.access.update}
        today={today}
        context={{ locale: context.locale, timeZone: context.timeZone }}
        save={actions.save}
        previewUndo={actions.previewUndo}
        applyUndo={actions.applyUndo}
      />
    </section>
  );
}
