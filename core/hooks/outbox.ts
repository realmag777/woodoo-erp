// The event outbox port (DIRECTRICES 1.4, 10.5). Every emitted event is appended here after
// its in-process handlers ran. Stage 2.3 adds the Postgres implementation, which writes the
// row inside the transaction of the change that caused the event; webhooks deliver from it.
import type { EventName, EventPayload } from "./registry";

/** Request-scoped data passed through `emit` to handlers and the outbox (2.3: the open transaction). */
export type EmitContext = Readonly<Record<string, unknown>>;

export interface OutboxAppendOptions {
  /** True only for events some enabled module lists in its manifest's `webhookEvents`. */
  readonly deliverable: boolean;
  readonly context?: EmitContext;
}

export interface EventOutbox {
  append<N extends EventName>(
    event: N,
    payload: EventPayload<N>,
    options: OutboxAppendOptions,
  ): Promise<void>;
}

export interface OutboxRecord {
  readonly event: EventName;
  readonly payload: unknown;
  readonly deliverable: boolean;
  readonly context?: EmitContext;
}

/** In-memory outbox for tests. */
export interface MemoryOutbox extends EventOutbox {
  readonly records: readonly OutboxRecord[];
}

export function createMemoryOutbox(): MemoryOutbox {
  const records: OutboxRecord[] = [];
  return {
    records,
    async append(event, payload, { deliverable, context }) {
      records.push({ event, payload, deliverable, ...(context ? { context } : {}) });
    },
  };
}
