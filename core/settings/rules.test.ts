import { describe, expect, it } from "vitest";

import {
  basisPointsOf,
  checkCountersKept,
  checkInvoiceSeries,
  checkTaxRates,
  formatInvoiceNumber,
  percentOf,
  sameSeriesCounters,
  seriesCountersOf,
  type InvoiceSeries,
  type TaxRate,
} from "./rules";

const rate = (id: string, rateBp: number, isDefault = false): TaxRate => ({
  id,
  label: { es: `IVA ${rateBp / 100}`, en: `VAT ${rateBp / 100}` },
  rate_bp: rateBp,
  default: isDefault,
});

const series = (code: string, extra: Partial<InvoiceSeries> = {}): InvoiceSeries => ({
  code,
  prefix: `${code}{YYYY}-`,
  padding: 4,
  rectifying: false,
  active: true,
  next_number: {},
  ...extra,
});

const keysOf = (check: {
  ok: boolean;
  issues?: readonly { field: string; messageKey: string }[];
}) => (check.ok ? [] : (check.issues ?? []).map((issue) => `${issue.field}:${issue.messageKey}`));

describe("tax rates", () => {
  it("accepts the Spanish defaults and trims labels", () => {
    const check = checkTaxRates([
      { ...rate("iva21", 2100, true), label: { es: "  IVA general ", en: "" } },
      rate("iva10", 1000),
      rate("iva4", 400),
      rate("iva0", 0),
    ]);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.value[0]?.label).toEqual({ es: "IVA general" });
  });

  it("wants exactly one default, unique ids, a label, and 0–100 % in whole basis points", () => {
    expect(keysOf(checkTaxRates([rate("a", 2100), rate("b", 1000)]))).toEqual([
      "tax_rates:settings.errors.oneDefaultRate",
    ]);
    expect(keysOf(checkTaxRates([rate("a", 2100, true), rate("b", 1000, true)]))).toEqual([
      "tax_rates:settings.errors.oneDefaultRate",
    ]);
    expect(keysOf(checkTaxRates([rate("a", 2100, true), rate("a", 1000)]))).toEqual([
      "tax_rates.1.id:settings.errors.duplicateId",
    ]);
    expect(
      keysOf(checkTaxRates([{ ...rate("a", 2100, true), label: { es: " ", en: "" } }])),
    ).toEqual(["tax_rates.0.label:settings.errors.labelRequired"]);
    expect(
      keysOf(checkTaxRates([{ ...rate("a", 2100, true), label: { es: "x".repeat(81) } }])),
    ).toEqual(["tax_rates.0.label:settings.errors.labelTooLong"]);
    // At most ten languages, like app.valid_label.
    const languages = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`${String.fromCharCode(97 + i)}x`, "IVA"]),
      );
    expect(checkTaxRates([{ ...rate("a", 2100, true), label: languages(10) }]).ok).toBe(true);
    expect(keysOf(checkTaxRates([{ ...rate("a", 2100, true), label: languages(11) }]))).toEqual([
      "tax_rates.0.label:settings.errors.labelTooManyLanguages",
    ]);
    for (const bad of [-1, 10_001, 21.5]) {
      expect(keysOf(checkTaxRates([rate("a", bad, true)]))).toEqual([
        "tax_rates.0.rate_bp:settings.errors.rateOutOfRange",
      ]);
    }
    expect(checkTaxRates([rate("a", 10_000, true)]).ok).toBe(true);
  });

  it("refuses an empty list, too many rates, and wrong shapes", () => {
    expect(keysOf(checkTaxRates([]))).toEqual(["tax_rates:settings.errors.taxRatesEmpty"]);
    const many = Array.from({ length: 21 }, (_, i) => rate(`r${i}`, 100, i === 0));
    expect(keysOf(checkTaxRates(many))).toEqual(["tax_rates:settings.errors.taxRatesTooMany"]);
    for (const bad of [
      null,
      "x",
      [{}],
      [{ ...rate("A B", 100, true) }],
      [{ ...rate("a", 1, true), extra: 1 }],
    ]) {
      const check = checkTaxRates(bad);
      if (Array.isArray(bad) && bad.length === 1 && "extra" in (bad[0] as object)) {
        // Unknown properties are dropped, not stored.
        expect(check.ok && Object.keys(check.value[0] as object)).toEqual([
          "id",
          "label",
          "rate_bp",
          "default",
        ]);
      } else {
        expect(keysOf(check)).toEqual(["tax_rates:settings.errors.invalid"]);
      }
    }
  });
});

describe("invoice series", () => {
  it("accepts F and a rectifying R, normalising code and prefix", () => {
    const check = checkInvoiceSeries([
      series("F"),
      { ...series("r"), prefix: " R{YYYY}- ", rectifying: true },
    ]);
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.value[1]).toMatchObject({ code: "R", prefix: "R{YYYY}-" });
      expect(check.value[0]?.next_number).toEqual({});
    }
  });

  it("checks codes, prefixes, padding, counters and that an ordinary series is active", () => {
    expect(keysOf(checkInvoiceSeries([series("F"), series("F")]))).toEqual([
      "invoice_series.1.code:settings.errors.codeTaken",
    ]);
    for (const code of ["", "1F", "FACTU", "F-1"]) {
      expect(keysOf(checkInvoiceSeries([{ ...series("F"), code }]))).toContain(
        "invoice_series.0.code:settings.errors.codeInvalid",
      );
    }
    for (const prefix of ["f{YYYY}", "F{MM}-", "F<script>", "F{YYYY}".repeat(5)]) {
      expect(keysOf(checkInvoiceSeries([{ ...series("F"), prefix }]))).toEqual([
        "invoice_series.0.prefix:settings.errors.prefixInvalid",
      ]);
    }
    expect(checkInvoiceSeries([{ ...series("F"), prefix: "" }]).ok).toBe(true);
    for (const padding of [0, 9, 2.5]) {
      expect(keysOf(checkInvoiceSeries([{ ...series("F"), padding }]))).toEqual([
        "invoice_series.0.padding:settings.errors.paddingOutOfRange",
      ]);
    }
    expect(
      keysOf(checkInvoiceSeries([{ ...series("F"), next_number: { "26": 1, "2026": 0 } }])),
    ).toEqual(["invoice_series.0.next_number:settings.errors.invalid"]);
    expect(checkInvoiceSeries([{ ...series("F"), next_number: { "2026": 15 } }]).ok).toBe(true);
    expect(
      keysOf(
        checkInvoiceSeries([series("F", { active: false }), series("R", { rectifying: true })]),
      ),
    ).toEqual(["invoice_series:settings.errors.seriesNoActive"]);
    expect(keysOf(checkInvoiceSeries([]))).toEqual(["invoice_series:settings.errors.seriesEmpty"]);
    expect(
      keysOf(checkInvoiceSeries(Array.from({ length: 21 }, (_, i) => series(`S${i}`)))),
    ).toEqual(["invoice_series:settings.errors.seriesTooMany"]);
    expect(keysOf(checkInvoiceSeries({ code: "F" }))).toEqual([
      "invoice_series:settings.errors.invalid",
    ]);
  });

  it("keeps counters exactly as stored and keeps numbered series", () => {
    const stored = [series("F", { next_number: { "2026": 4 } }), series("R")];
    expect(checkCountersKept([series("F", { next_number: { "2026": 4 } })], stored)).toEqual([]);
    expect(
      checkCountersKept([series("F", { next_number: { "2026": 5 } }), series("R")], stored),
    ).toEqual([
      { field: "invoice_series.0.next_number", messageKey: "settings.errors.countersFixed" },
    ]);
    expect(checkCountersKept([series("R")], stored)).toEqual([
      {
        field: "invoice_series",
        messageKey: "settings.errors.seriesNumbered",
        params: { code: "F" },
      },
    ]);
    // A new record (nothing stored): no series may come with counters.
    expect(
      checkCountersKept([series("F", { next_number: { "2026": 1 } })], undefined),
    ).toHaveLength(1);
    expect(checkCountersKept([series("F")], undefined)).toEqual([]);
  });

  it("formats numbers with the year tokens and the padding", () => {
    expect(formatInvoiceNumber({ prefix: "F{YYYY}-", padding: 4 }, 2026, 1)).toBe("F2026-0001");
    expect(formatInvoiceNumber({ prefix: "R{YY}/", padding: 2 }, 2026, 7)).toBe("R26/07");
    expect(formatInvoiceNumber({ prefix: "", padding: 3 }, 2026, 1234)).toBe("1234");
  });
});

describe("helpers", () => {
  it("converts percentages and basis points exactly", () => {
    expect(percentOf(2100)).toBe(21);
    expect(basisPointsOf(21)).toBe(2100);
    expect(basisPointsOf(5.5)).toBe(550);
    expect(basisPointsOf(0.07)).toBe(7);
    expect(basisPointsOf(5.555)).toBeNull();
    expect(basisPointsOf(Number.NaN)).toBeNull();
  });
});

describe("series counter snapshots (a page's view of the numbering)", () => {
  const f = { code: "F", next_number: { "2026": 3 } } as unknown as InvoiceSeries;
  const r = { code: "R", next_number: {} } as unknown as InvoiceSeries;

  it("names every series with its counters", () => {
    expect(seriesCountersOf([f, r])).toEqual({ F: { "2026": 3 }, R: {} });
  });

  it("are equal only with the same series and the same counters", () => {
    const seen = seriesCountersOf([f, r]);
    expect(sameSeriesCounters(seen, { R: {}, F: { "2026": 3 } })).toBe(true);
    expect(sameSeriesCounters(seen, { F: { "2026": 4 }, R: {} })).toBe(false);
    expect(sameSeriesCounters(seen, { F: { "2026": 3 } })).toBe(false);
    expect(sameSeriesCounters(seen, { ...seen, G: {} })).toBe(false);
  });
});
