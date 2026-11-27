// The company's data on a business document (DIRECTRICES 9.3): its name, legal name, tax id,
// address and logo, read as the signed-in person (every signed-in actor reads the settings; the
// logo through its system job, core/settings/logo.ts).
import "server-only";

import { withActor, type Actor } from "../db";
import { readLogo } from "../settings/logo";

export interface DocumentCompany {
  readonly name: string;
  readonly legalName: string | null;
  readonly taxId: string | null;
  /** Street, then postal code and city, then province and country (empty parts left out). */
  readonly address: readonly string[];
  readonly logo: { readonly bytes: Uint8Array; readonly mime: string } | null;
}

/** Joins the parts that have text. */
export function joined(parts: readonly (string | null | undefined)[], separator = " "): string {
  return parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(separator);
}

export async function readDocumentCompany(actor: Actor): Promise<DocumentCompany> {
  const [row] = await withActor(
    actor,
    (tx) => tx<
      {
        company_name: string;
        legal_name: string | null;
        tax_id: string | null;
        street: string | null;
        postal_code: string | null;
        city: string | null;
        province: string | null;
        country: string | null;
      }[]
    >`
      select company_name, legal_name, tax_id, street, postal_code, city, province, country
      from app.core_settings where singleton
    `,
  );
  let logo: DocumentCompany["logo"] = null;
  try {
    const found = await readLogo(actor);
    logo = found ? { bytes: found.bytes, mime: found.mime } : null;
  } catch {
    // Storage unavailable: the document is still made, without the logo.
    logo = null;
  }
  return {
    name: row?.company_name ?? "",
    legalName: row?.legal_name && row.legal_name !== row.company_name ? row.legal_name : null,
    taxId: row?.tax_id ?? null,
    address: [
      joined([row?.street]),
      joined([row?.postal_code, row?.city]),
      joined([row?.province, row?.country], ", "),
    ].filter((line) => line !== ""),
    logo,
  };
}
