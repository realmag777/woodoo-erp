// The crm module's domain events (SPEC, manifest `webhookEvents`), emitted from the core's
// `record.<subject>.saved` events inside the write's transaction, so each commits — and reaches
// the outbox for webhooks — with the change that caused it, or not at all (DIRECTRICES 1.4):
// - `crm.contact.created` when a contact is created;
// - `crm.deal.stage_changed` when a deal is created or its stage changes (an undo included);
// - `crm.deal.won` when a deal enters a won stage from any other kind.
// The previous stage comes from the write's own audit entry (the only store of before-values,
// 3.6), read as the actor: their own entry, on a model they write.
import "server-only";

import type { EmitContext, EventName, EventPayload, RecordSavedEvent } from "@/core/hooks";
import { isWriteContext } from "@/core/records";

import { isStageKind, type StageKind } from "./models/stage";

export type Emit = <N extends EventName>(
  event: N,
  payload: EventPayload<N>,
  context?: EmitContext,
) => Promise<void>;

/** `crm.contact.created` for a created contact. */
export async function onContactSaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action !== "create" || !isWriteContext(context)) return;
  const [row] = await context.tx<{ kind: string; name: string }[]>`
    select kind, name from app.crm_contacts where id = ${saved.recordId}::uuid
  `;
  if (!row || (row.kind !== "company" && row.kind !== "person")) return;
  await emit(
    "crm.contact.created",
    { contactId: saved.recordId, kind: row.kind, name: row.name, operationId: saved.operationId },
    context,
  );
}

/** The stage a deal had before and has after this operation's last write of it. */
interface StageMove {
  readonly from: string | null;
  readonly to: string;
}

/** Pure: whether a move between two stage kinds wins the deal. */
export function winsDeal(from: StageKind | null, to: StageKind | null): boolean {
  return to === "won" && from !== "won";
}

/** `crm.deal.stage_changed` (and `crm.deal.won`) for a deal whose stage this write changed. */
export async function onDealSaved(
  saved: RecordSavedEvent,
  context: EmitContext | undefined,
  emit: Emit,
): Promise<void> {
  if (saved.action === "delete" || saved.action === "cancel" || !isWriteContext(context)) return;
  const { tx } = context;
  const [entry] = await tx<{ before_stage: string | null; after_stage: string | null }[]>`
    select before ->> 'stage_id' as before_stage, after ->> 'stage_id' as after_stage
    from app.core_audit_log
    where operation_id = ${saved.operationId}::uuid
      and subject = 'crm.deal'
      and record_id = ${saved.recordId}::uuid
    order by id desc
    limit 1
  `;
  if (!entry?.after_stage || entry.before_stage === entry.after_stage) return;
  const move: StageMove = { from: entry.before_stage, to: entry.after_stage };

  const stages = await tx<{ id: string; kind: string }[]>`
    select id::text, kind from app.crm_stages
    where id = any(array[${move.to}, ${move.from ?? move.to}]::uuid[])
  `;
  const kindOf = (id: string | null): StageKind | null => {
    const kind = stages.find((stage) => stage.id === id)?.kind;
    return isStageKind(kind) ? kind : null;
  };
  const toKind = kindOf(move.to);
  await emit(
    "crm.deal.stage_changed",
    {
      dealId: saved.recordId,
      fromStageId: move.from,
      toStageId: move.to,
      toKind,
      operationId: saved.operationId,
    },
    context,
  );
  if (!winsDeal(move.from ? kindOf(move.from) : null, toKind)) return;
  const [deal] = await tx<{ contact_id: string; expected_value: string | null }[]>`
    select contact_id::text, expected_value::text from app.crm_deals where id = ${saved.recordId}::uuid
  `;
  if (!deal) return;
  await emit(
    "crm.deal.won",
    {
      dealId: saved.recordId,
      contactId: deal.contact_id,
      stageId: move.to,
      expectedValue: deal.expected_value === null ? null : Number(deal.expected_value),
      currency: "EUR",
      operationId: saved.operationId,
    },
    context,
  );
}
