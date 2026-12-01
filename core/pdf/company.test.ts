// The company block of business documents (round 1, task A): a WebP logo (what the browser makes of
// a phone photo) is converted so it reaches the PDF; addresses read one part per line, the country
// by its name ("España", not "ES") — for the settings' code and for the text snapshotted on issued
// invoices alike.
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { pngBytes, webpBytes } from "@/tests/fixtures/images";

import { addressLines, countryName, PDF_LOGO_MAX, pdfLogo, snapshotAddressLines } from "./company";
import { renderDocumentPdf } from "./document";

describe("document company", () => {
  it("names a country code in the document's language and keeps any other text", () => {
    expect(countryName("ES", "es")).toBe("España");
    expect(countryName("ES", "en")).toBe("Spain");
    expect(countryName(" España ", "es")).toBe("España");
    expect(countryName("XX", "es")).toBe("XX");
    expect(countryName(null, "es")).toBe("");
  });

  it("writes an address one part per line: street; postal code and city; province; country", () => {
    expect(
      addressLines(
        {
          street: "Avenida del Mediterráneo 77",
          postalCode: "46520",
          city: "Puerto de Sagunto",
          province: "Valencia",
          country: "ES",
        },
        "es",
      ),
    ).toEqual(["Avenida del Mediterráneo 77", "46520 Puerto de Sagunto", "Valencia", "España"]);
    expect(addressLines({ city: "Valencia", country: "" }, "es")).toEqual(["Valencia"]);
  });

  it("splits a snapshotted address the same way, the country by its name", () => {
    expect(
      snapshotAddressLines("Avenida del Puerto 123\n46023 Valencia\nValencia, ES", "es"),
    ).toEqual(["Avenida del Puerto 123", "46023 Valencia", "Valencia", "España"]);
    expect(
      snapshotAddressLines("Calle de Colón 12\n46004 Valencia\nValencia, España", "es"),
    ).toEqual(["Calle de Colón 12", "46004 Valencia", "Valencia", "España"]);
    expect(snapshotAddressLines("Calle Mayor 1\nES", "es")).toEqual(["Calle Mayor 1", "España"]);
    expect(snapshotAddressLines("Solo una línea", "es")).toEqual(["Solo una línea"]);
    expect(snapshotAddressLines(null, "es")).toEqual([]);
  });

  it("converts a WebP logo to PNG so the PDF shows it; PNG stays; unreadable is left out", async () => {
    const webp = await sharp({
      create: { width: 8, height: 4, channels: 3, background: "#c0392b" },
    })
      .webp()
      .toBuffer();
    const converted = await pdfLogo({ bytes: new Uint8Array(webp), mime: "image/webp" });
    expect(converted?.mime).toBe("image/png");
    const bytes = await renderDocumentPdf({
      title: "Factura F2026-0001",
      meta: [],
      company: { name: "Ferretería Demo S.L.", lines: [], logo: converted },
      customer: { name: "Cliente", lines: [] },
      columns: [{ label: "Descripción", align: "left", width: 1 }],
      rows: [],
      footer: () => "",
    });
    expect(Buffer.from(bytes).toString("latin1")).toContain("/Subtype /Image");

    const png = { bytes: new Uint8Array(pngBytes), mime: "image/png" };
    expect(await pdfLogo(png)).toBe(png);
    expect(await pdfLogo({ bytes: new Uint8Array([1, 2, 3]), mime: "image/webp" })).toBeNull();
    // The tiny fixture is a valid WebP header: converted or left out, never a failure.
    const tiny = await pdfLogo({ bytes: new Uint8Array(webpBytes), mime: "image/webp" });
    expect([null, "image/png"]).toContain(tiny?.mime ?? null);
  });

  it("scales a large logo down so a one-page PDF stays small (round 2)", async () => {
    // A noisy photo-like JPEG of 3000 x 2000 px.
    const noise = Buffer.alloc(3000 * 2000 * 3);
    for (let index = 0; index < noise.length; index++) noise[index] = (index * 7919) % 251;
    const photo = await sharp(noise, { raw: { width: 3000, height: 2000, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer();
    const small = await pdfLogo({ bytes: new Uint8Array(photo), mime: "image/jpeg" });
    expect(small?.mime).toBe("image/jpeg");
    const size = await sharp(small?.bytes).metadata();
    expect([size.width, size.height]).toEqual([PDF_LOGO_MAX, 400]);
    expect(small?.bytes.length ?? Infinity).toBeLessThan(photo.length / 4);

    const wide = await sharp({
      create: { width: 1800, height: 300, channels: 4, background: "#1e40af" },
    })
      .png()
      .toBuffer();
    const logo = await pdfLogo({ bytes: new Uint8Array(wide), mime: "image/png" });
    expect(logo?.mime).toBe("image/png");
    expect((await sharp(logo?.bytes).metadata()).width).toBe(PDF_LOGO_MAX);
  });
});
