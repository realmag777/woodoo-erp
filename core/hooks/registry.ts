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

/** One entry on a record's timeline (stage 2.8 extends it). */
export interface TimelineEntry {
  readonly id: string;
  /** ISO 8601 timestamp in UTC. */
  readonly at: string;
  readonly kind: string;
  /** i18n key of the entry's summary line. */
  readonly summaryKey: string;
}

/** Action name → the arguments its callbacks receive. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface ActionMap {}

/** Filter name → the filtered value and the extra arguments its callbacks receive. */
export interface FilterMap {
  "mcp.tools": { value: readonly McpToolDefinition[]; args: [] };
  "rest.routes": { value: readonly RestRouteDefinition[]; args: [] };
  "timeline.entries": { value: readonly TimelineEntry[]; args: [target: TimelineTarget] };
}

/** Domain event name → its payload. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by module augmentation
export interface EventMap {}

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
