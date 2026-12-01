// The company's data on a business document (DIRECTRICES 9.3): its name, legal name, tax id,
// address, contact details and logo, read as the signed-in person (every signed-in actor reads the
// settings; the logo through its system job, core/settings/logo.ts). Round 1 (task A): the logo
// reaches every PDF (a WebP logo — what the browser makes of a phone photo — is converted to PNG,
// since a PDF cannot hold WebP), the phone, e-mail and website are printed, and addresses read one
// part per line with the country by its name ("España", not "ES").
import "server-only";

import { withActor, type Actor } from "../db";
import type { Locale } from "../i18n/config";
import { countryName } from "../i18n/regions";
import { logger } from "../logger";
import { readLogo } from "../settings/logo";

export interface DocumentCompany {
  readonly name: string;
  readonly legalName: string | null;
  readonly taxId: string | null;
  /** Street, postal code and city, province, country (empty parts left out). */
  readonly address: readonly string[];
  /** Phone, e-mail and website on one line ("+34 … · hola@… · www…"), or null. */
  readonly contact: string | null;
  readonly logo: { readonly bytes: Uint8Array; readonly mime: string } | null;
}

/** Joins the parts that have text. */
export function joined(parts: readonly (string | null | undefined)[], separator = " "): string {
  return parts
    .map((part) => part?.trim() ?? "")
    .filter((part) => part !== "")
    .join(separator);
}

export { countryName };

export interface AddressParts {
  readonly street?: string | null;
  readonly postalCode?: string | null;
  readonly city?: string | null;
  readonly province?: string | null;
  readonly country?: string | null;
}

/** An address one part per line: street; postal code and city; province; country. */
export function addressLines(address: AddressParts, locale: Locale): string[] {
  return [
    joined([address.street]),
    joined([address.postalCode, address.city]),
    joined([address.province]),
    countryName(address.country, locale),
  ].filter((line) => line !== "");
}

/**
 * An address snapshotted on an issued invoice ("street\npostal city\nprovince, country") one part
 * per line, with the country by its name.
 */
export function snapshotAddressLines(text: string | null | undefined, locale: Locale): string[] {
  const lines = (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const last = lines.at(-1);
  if (last === undefined || lines.length < 2) return lines;
  const comma = last.lastIndexOf(", ");
  const tail =
    comma < 0
      ? [countryName(last, locale)]
      : [last.slice(0, comma).trim(), countryName(last.slice(comma + 2), locale)];
  return [...lines.slice(0, -1), ...tail.filter((line) => line !== "")];
}

/** The widest a logo goes into a PDF, in pixels: crisp at its printed size (round 2, L12). */
export const PDF_LOGO_MAX = 600;

/**
 * A logo a PDF can hold, small: a PNG or JPEG within PDF_LOGO_MAX pixels as it is; a larger one
 * scaled down (a phone photo of 5 MB made a one-page invoice of 1 MB) — a JPEG stays JPEG, the
 * rest becomes PNG (WebP included, which PDFs cannot hold); null when it cannot be read.
 */
export async function pdfLogo(logo: {
  readonly bytes: Uint8Array;
  readonly mime: string;
}): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const embeddable = logo.mime === "image/png" || logo.mime === "image/jpeg";
  try {
    const sharp = (await import("sharp")).default;
    const image = sharp(logo.bytes);
    const { width = 0, height = 0 } = await image.metadata();
    if (embeddable && width <= PDF_LOGO_MAX && height <= PDF_LOGO_MAX) return logo;
    const scaled = image.rotate().resize({
      width: PDF_LOGO_MAX,
      height: PDF_LOGO_MAX,
      fit: "inside",
      withoutEnlargement: true,
    });
    if (logo.mime === "image/jpeg") {
      const jpeg = await scaled.jpeg({ quality: 85 }).toBuffer();
      return { bytes: new Uint8Array(jpeg), mime: "image/jpeg" };
    }
    const png = await scaled.png({ compressionLevel: 9 }).toBuffer();
    return { bytes: new Uint8Array(png), mime: "image/png" };
  } catch (error) {
    logger.warn("logo not converted for a document", { error });
    // Unreadable to the image library: a PNG or JPEG still goes in as it is.
    return embeddable ? logo : null;
  }
}

export async function readDocumentCompany(actor: Actor, locale: Locale): Promise<DocumentCompany> {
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
        phone: string | null;
        email: string | null;
        website: string | null;
      }[]
    >`
      select company_name, legal_name, tax_id, street, postal_code, city, province, country,
        phone, email, website
      from app.core_settings where singleton
    `,
  );
  let logo: DocumentCompany["logo"] = null;
  try {
    const found = await readLogo(actor);
    logo = found ? await pdfLogo(found) : null;
  } catch {
    // Storage unavailable: the document is still made, without the logo.
    logo = null;
  }
  const contact = joined([row?.phone, row?.email, row?.website], " · ");
  return {
    name: row?.company_name ?? "",
    legalName: row?.legal_name && row.legal_name !== row.company_name ? row.legal_name : null,
    taxId: row?.tax_id ?? null,
    address: addressLines(
      {
        street: row?.street ?? null,
        postalCode: row?.postal_code ?? null,
        city: row?.city ?? null,
        province: row?.province ?? null,
        country: row?.country ?? null,
      },
      locale,
    ),
    contact: contact === "" ? null : contact,
    logo,
  };
}
