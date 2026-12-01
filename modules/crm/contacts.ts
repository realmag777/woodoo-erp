// The queries behind the public API (api.ts): contacts read as the actor, under RLS and with the
// read permission checked first (DIRECTRICES 2.7, 1.3). Values are parameters, never spliced.
import "server-only";

import { withActor, type Actor } from "@/core/db";
import { searchWords } from "@/core/fields/relation-choices";
import { escapeLike } from "@/core/fields/sql";
import { requirePermission } from "@/core/permissions/can";

import type { ContactMatch, ContactSummary } from "./api";
import { CONTACT_SUBJECT } from "./models/contact";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEARCH_MAX = 100;
const RESULTS_MAX = 50;

interface ContactRow {
  id: string;
  kind: "company" | "person";
  name: string;
  tax_id: string | null;
  emails: string[];
  street: string | null;
  postal_code: string | null;
  city: string | null;
  province: string | null;
  country: string | null;
}

export async function getContactSummary(actor: Actor, id: string): Promise<ContactSummary | null> {
  await requirePermission(actor, CONTACT_SUBJECT, "read");
  if (!uuidPattern.test(id)) return null;
  const [row] = await withActor(
    actor,
    (tx) => tx<ContactRow[]>`
      select id::text, kind, name, tax_id, emails, street, postal_code, city, province, country
      from app.crm_contacts
      where id = ${id}::uuid and deleted_at is null
    `,
  );
  if (!row) return null;
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    taxId: row.tax_id,
    email: row.emails[0] ?? null,
    address: {
      street: row.street,
      postalCode: row.postal_code,
      city: row.city,
      province: row.province,
      country: row.country,
    },
  };
}

export async function searchContacts(
  actor: Actor,
  query: string,
  limit = 10,
): Promise<ContactMatch[]> {
  await requirePermission(actor, CONTACT_SUBJECT, "read");
  const text = query.trim().slice(0, SEARCH_MAX);
  if (text === "") return [];
  const size = Math.max(1, Math.min(Math.trunc(limit) || 1, RESULTS_MAX));
  // Case- and accent-insensitive (app.search_text, core_search migration); every word typed in
  // the name or the tax id, in any order (round 2, P01).
  const rows = await withActor(actor, (tx) => {
    const matches = searchWords(text).map((word) => {
      const pattern = escapeLike(word);
      return tx`(app.search_text(name) like '%' || app.search_text(${pattern}) || '%'
        or app.search_text(coalesce(tax_id, '')) like '%' || app.search_text(${pattern}) || '%')`;
    });
    const match = matches.reduce((all, one) => tx`${all} and ${one}`);
    return tx<{ id: string; kind: "company" | "person"; name: string; tax_id: string | null }[]>`
      select id::text, kind, name, tax_id
      from app.crm_contacts
      where deleted_at is null and ${match}
      order by name, id
      limit ${size}
    `;
  });
  return rows.map((row) => ({ id: row.id, kind: row.kind, name: row.name, taxId: row.tax_id }));
}

export async function contactExists(actor: Actor, id: string): Promise<boolean> {
  await requirePermission(actor, CONTACT_SUBJECT, "read");
  if (!uuidPattern.test(id)) return false;
  const [row] = await withActor(
    actor,
    (tx) => tx<{ found: boolean }[]>`
      select exists (
        select 1 from app.crm_contacts where id = ${id}::uuid and deleted_at is null
      ) as found
    `,
  );
  return row?.found === true;
}
