// The one registry of hook and event names (DIRECTRICES 1.4). A name that is not declared
// here, or a callback or payload of the wrong type, fails `npm run typecheck`.
//
// The core declares its own names below. A module adds its names by module augmentation in
// its own `modules/<id>/hooks.ts`, so the core never imports a module (1.1):
//
//   declare module "@/core/hooks/registry" {
//     interface ActionMap { "sales.order.before_confirm": [orderId: string] }
//     interface FilterMap { "sales.order.lines": { value: Line[]; args: [orderId: string] } }
//     interface EventMap { "sales.order.confirmed": { orderId: string } }
//   }

import type { Actor } from "../db/actor";
import type { PaletteCommand } from "../palette/types";

import type { EmitContext } from "./outbox";

/** An MCP tool a module contributes through the `mcp.tools` filter (stage 7 extends it). */
export interface McpToolDefinition {
  /** Matches ^[a-zA-Z0-9_-]{1,64}$ — no dots (DIRECTRICES 6.2). */
  readonly name: string;
  /** i18n key of the description shown to the AI client (6.5). */
  readonly descriptionKey: string;
}

export const httpMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof httpMethods)[number];

/** A REST route a module contributes through the `rest.routes` filter (stage 8 extends it). */
export interface RestRouteDefinition {
  readonly method: HttpMethod;
  /** Path under /api/v1, starting with "/". */
  readonly path: string;
}

/** The record whose timeline is being built. */
export interface TimelineTarget {
  readonly model: string;
  readonly recordId: string;
}

/**
 * One entry a module adds to a record's timeline through the filter `timeline.entries` (SPEC
 * "Record timeline"; e.g. "Invoice F2026-0012 created"). Checked and translated by the core
 * (core/timeline/module-entries.ts): malformed entries, or entries whose key is not the owner's,
 * are dropped.
 */
export interface TimelineEntry {
  /** `<module id>.<name>`, unique on the record (e.g. `invoicing.invoice-created-<id>`). */
  readonly id: string;
  /** ISO 8601 instant. */
  readonly at: string;
  /** A short name of the kind of entry (`invoice_created`). */
  readonly kind: string;
  /** i18n key of the entry's summary line, in the owner's catalog (`<module id>.…`). */
  readonly summaryKey: string;
  /** Values for the summary's placeholders (e.g. the invoice number). */
  readonly summaryParams?: Readonly<Record<string, string | number>>;
}

/** What a record write did (DIRECTRICES 3.6): undo writes `restore` and `cancel`. */
export type RecordAction = "create" | "update" | "delete" | "restore" | "cancel";

/**
 * Payload of the core event `record.<subject>.saved`, emitted once per record written by the
 * record service or the change-set engine, inside the write transaction (stage 2.3). Handlers
 * receive the open transaction in the emit context (`WriteContext` of core/records), so their
 * own writes commit or roll back with the change.
 */
export interface RecordSavedEvent {
  readonly subject: string;
  readonly recordId: string;
  readonly action: RecordAction;
  readonly operationId: string;
}

/** A side effect a module reports for a previewed change set, e.g. stock impact (13.1). */
export interface PreviewSideEffect {
  /** i18n key of the line shown in the preview. */
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, string | number>>;
  readonly subject?: string;
  readonly recordId?: string;
}

/** One planned write of a previewed change set, as filters see it. */
export interface PreviewTargetItem {
  readonly subject: string;
  readonly op: string;
  readonly id: string | null;
  readonly values: Readonly<Record<string, unknown>>;
}

/** The change set being previewed (filter `changes.preview.side_effects`). */
export interface PreviewTarget {
  readonly kind: string;
  readonly subject: string;
  readonly items: readonly PreviewTargetItem[];
}

/** Action name → the arguments its callbacks receive. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface ActionMap {}

/** Filter name → the filtered value and the extra arguments its callbacks receive. */
export interface FilterMap {
  "mcp.tools": { value: readonly McpToolDefinition[]; args: [] };
  "rest.routes": { value: readonly RestRouteDefinition[]; args: [] };
  "timeline.entries": { value: readonly TimelineEntry[]; args: [target: TimelineTarget] };
  /** Side effects of a change set, shown in its preview; the context holds the open `tx`. */
  "changes.preview.side_effects": {
    value: readonly PreviewSideEffect[];
    args: [target: PreviewTarget, context: EmitContext];
  };
  /**
   * Commands of the command palette (docs/design.md 11.1): each owner appends its own. The core
   * then drops those the actor may not use (`permission`), checks their shape and translates the
   * labels (core/palette/commands.ts).
   */
  "palette.commands": { value: readonly PaletteCommand[]; args: [actor: Actor] };
}

/** Domain event name → its payload. */
export interface EventMap {
  /** One per record written by the record service or the change-set engine (stage 2.3). */
  [event: `record.${string}.saved`]: RecordSavedEvent;
}

export type ActionName = keyof ActionMap & string;
export type FilterName = keyof FilterMap & string;
export type EventName = keyof EventMap & string;
export type HookName = ActionName | FilterName | EventName;

export type ActionArgs<N extends ActionName> = ActionMap[N] extends readonly unknown[]
  ? ActionMap[N]
  : never;
export type FilterValue<N extends FilterName> = FilterMap[N]["value"];
export type FilterArgs<N extends FilterName> = FilterMap[N]["args"];
export type EventPayload<N extends EventName> = EventMap[N];

/** Owner id of everything the core registers itself. Reserved: no module may use it. */
export const CORE_OWNER = "core";

/** Whether an owner (module id or CORE_OWNER) is enabled right now. */
export type OwnerEnabled = (owner: string) => boolean;
