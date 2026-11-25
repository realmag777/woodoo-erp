// Public API of the crm module (DIRECTRICES 1.3): what sales and invoicing call to put a customer
// on their documents. The only file other modules may import (besides `import type` of the
// manifest). Every function runs as the given actor: read permission on contacts first, then RLS.
// The queries load on first call (contacts.ts is server-only; the manifest is also read by the
// proxy, which must not load database code).
import type { Actor } from "@/core/db";

export interface ContactAddress {
  readonly street: string | null;
  readonly postalCode: string | null;
  readonly city: string | null;
  readonly province: string | null;
  readonly country: string | null;
}

/** What a document needs of its customer. */
export interface ContactSummary {
  readonly id: string;
  readonly kind: "company" | "person";
  readonly name: string;
  readonly taxId: string | null;
  /** The first e-mail address, if any. */
  readonly email: string | null;
  readonly address: ContactAddress;
}

export interface ContactMatch {
  readonly id: string;
  readonly kind: "company" | "person";
  readonly name: string;
  readonly taxId: string | null;
}

export interface CrmApi {
  /** One active contact the actor may read, or null. Throws PermissionError without read. */
  getContactSummary(actor: Actor, id: string): Promise<ContactSummary | null>;
  /** Active contacts whose name or tax id contains `query` (case-insensitive), by name. */
  searchContacts(actor: Actor, query: string, limit?: number): Promise<ContactMatch[]>;
  /** Whether an active contact with this id exists for the actor. */
  contactExists(actor: Actor, id: string): Promise<boolean>;
}

declare module "@/core/modules/types" {
  interface ModuleApiMap {
    crm: CrmApi;
  }
}

const queries = () => import("./contacts");

export const crmApi: CrmApi = {
  getContactSummary: async (actor, id) => (await queries()).getContactSummary(actor, id),
  searchContacts: async (actor, query, limit) =>
    (await queries()).searchContacts(actor, query, limit),
  contactExists: async (actor, id) => (await queries()).contactExists(actor, id),
};
