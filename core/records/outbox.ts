// The Postgres EventOutbox (DIRECTRICES 1.4, 10.5): appends each emitted event to
// app.core_event_outbox inside the transaction of the change that caused it, stamped with the
// transaction's operation. An event emitted without an open write transaction is refused: it
// could not commit or roll back together with its change.
import "server-only";

import type { Tx } from "../db";
import type { EventOutbox } from "../hooks";

import { isWriteContext } from "./context";
import { RecordError } from "./errors";

export function createPostgresOutbox(): EventOutbox {
  return {
    async append(event, payload, { deliverable, context }) {
      if (!isWriteContext(context)) {
        throw new RecordError("outbox_without_transaction", { event });
      }
      const { tx } = context;
      // Payloads are plain data by contract (EventMap); JSON drops anything that is not.
      const json = JSON.parse(JSON.stringify(payload ?? null)) as Parameters<Tx["json"]>[0];
      await tx`select app.outbox_append(${event}, ${tx.json(json)}, ${deliverable})`;
    },
  };
}
