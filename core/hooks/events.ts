// Domain events: in-process handlers, then the outbox (DIRECTRICES 1.4).
import { DEFAULT_PRIORITY, EntryLists } from "./entries";
import type { EmitContext, EventOutbox } from "./outbox";
import type { EventName, EventPayload, OwnerEnabled } from "./registry";

export type EventHandler<N extends EventName> = (
  payload: EventPayload<N>,
  context: EmitContext | undefined,
) => void | Promise<void>;

type StoredHandler = (payload: unknown, context: EmitContext | undefined) => void | Promise<void>;

export interface EventsOptions {
  readonly isEnabled: OwnerEnabled;
  readonly outbox: EventOutbox;
  /** Whether an event may be delivered to webhooks (listed by an enabled module). */
  readonly isDeliverable: (event: EventName) => boolean;
}

export interface Events {
  on<N extends EventName>(owner: string, event: N, handler: EventHandler<N>): void;
  /**
   * Runs the enabled handlers in registration order, awaiting each, then appends the event to
   * the outbox. A handler that throws stops the emit before the outbox write and the error
   * propagates, so the caller's transaction rolls back.
   */
  emit<N extends EventName>(
    event: N,
    payload: EventPayload<N>,
    context?: EmitContext,
  ): Promise<void>;
}

export function createEvents({ isEnabled, outbox, isDeliverable }: EventsOptions): Events {
  const lists = new EntryLists<StoredHandler>();

  return {
    on(owner, event, handler) {
      // Events have no priority in the API (1.4): handlers run in registration order.
      lists.add(event, owner, DEFAULT_PRIORITY, handler as StoredHandler);
    },
    async emit(event, payload, context) {
      for (const handler of lists.active(event, isEnabled)) {
        await handler(payload, context);
      }
      await outbox.append(event, payload, {
        deliverable: isDeliverable(event),
        ...(context ? { context } : {}),
      });
    },
  };
}
