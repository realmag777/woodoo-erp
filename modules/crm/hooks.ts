// Event names of the crm module, added to the core registry by module augmentation (DIRECTRICES
// 1.4), so a misspelt name or a wrong payload fails typecheck. All three are deliverable to
// webhooks (manifest `webhookEvents`); payloads carry ids and the few fields an integration needs,
// never notes or contact details beyond the name.
import type { StageKind } from "./models/stage";

export interface ContactCreatedEvent {
  readonly contactId: string;
  readonly kind: "company" | "person";
  readonly name: string;
  readonly operationId: string;
}

export interface DealStageChangedEvent {
  readonly dealId: string;
  /** Null for a new deal. */
  readonly fromStageId: string | null;
  readonly toStageId: string;
  /** Null when the actor may not read the stage (a key without read on stages). */
  readonly toKind: StageKind | null;
  readonly operationId: string;
}

export interface DealWonEvent {
  readonly dealId: string;
  readonly contactId: string;
  readonly stageId: string;
  /** Integer cents, or null when not set. */
  readonly expectedValue: number | null;
  readonly currency: "EUR";
  readonly operationId: string;
}

declare module "@/core/hooks/registry" {
  interface EventMap {
    "crm.contact.created": ContactCreatedEvent;
    "crm.deal.stage_changed": DealStageChangedEvent;
    "crm.deal.won": DealWonEvent;
  }
}

export const crmEvents = ["crm.contact.created", "crm.deal.stage_changed", "crm.deal.won"] as const;
