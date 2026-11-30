// Totals and taxes of sales documents (DIRECTRICES 3.2, 9.1), shared by the server (every line
// write computes its amounts here) and the browser. Integer arithmetic only — quantities in
// thousandths, prices and amounts in cents, discounts in hundredths of a percent, rates in basis
// points — with BigInt for the intermediate products, so no binary float ever rounds a cent:
// - a line's net is quantity × price less its discount, rounded half up to the cent;
// - its tax is the net × the rate, rounded half up to the cent (per line, shown on the line);
// - a document's tax per rate is the sum of its lines' nets at that rate (the base) × the rate,
//   rounded once (round 1: what a person checks by hand next to the base). The database computes
//   the same (app.sales_order_tax, app.invoicing_invoice_tax). Invoices issued before that rule
//   keep the sum of their lines' taxes (`perLine`).

/** Largest amount of a line or a document (cents), as the database and money fields allow. */
export const MAX_AMOUNT = 99_999_999_999;
/** Largest quantity in thousandths (numeric(12,3)). */
export const MAX_QUANTITY = 999_999_999_999;
/** 100 % in hundredths of a percent. */
export const FULL_DISCOUNT = 10_000;
/** 100 % in basis points. */
export const FULL_RATE = 10_000;

export interface LineFigures {
  /** Quantity in thousandths (2.5 → 2 500), more than 0. */
  readonly quantity: number;
  /** Unit price in cents, 0 or more. */
  readonly unitPrice: number;
  /** Discount in hundredths of a percent (12.5 % → 1 250), 0–10 000. */
  readonly discount: number;
  /** Tax rate in basis points (21 % → 2 100), 0–10 000. */
  readonly rateBp: number;
}

export interface LineAmounts {
  /** Net in cents (after the discount, before tax). */
  readonly net: number;
  readonly tax: number;
  readonly total: number;
}

/** Why line figures are refused (a key of the module's catalog under `sales.errors`). */
export type FiguresProblem = "quantity" | "price" | "discount" | "rate" | "amountTooLarge";

export class FiguresError extends RangeError {
  constructor(readonly problem: FiguresProblem) {
    super(`invalid line figures: ${problem}`);
  }
}

const isInt = (value: number, min: number, max: number) =>
  Number.isSafeInteger(value) && value >= min && value <= max;

/** `numerator / denominator` rounded half up; both non-negative. */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/** A line's amounts. Throws FiguresError for figures out of range. */
export function lineAmounts(figures: LineFigures): LineAmounts {
  if (!isInt(figures.quantity, 1, MAX_QUANTITY)) throw new FiguresError("quantity");
  if (!isInt(figures.unitPrice, 0, MAX_AMOUNT)) throw new FiguresError("price");
  if (!isInt(figures.discount, 0, FULL_DISCOUNT)) throw new FiguresError("discount");
  if (!isInt(figures.rateBp, 0, FULL_RATE)) throw new FiguresError("rate");
  const gross =
    BigInt(figures.quantity) * BigInt(figures.unitPrice) * BigInt(FULL_DISCOUNT - figures.discount);
  // Thousandths × cents × hundredths of a percent: back to cents.
  const net = roundHalfUp(gross, 1_000n * BigInt(FULL_DISCOUNT));
  const tax = roundHalfUp(net * BigInt(figures.rateBp), BigInt(FULL_RATE));
  if (net + tax > BigInt(MAX_AMOUNT)) throw new FiguresError("amountTooLarge");
  return { net: Number(net), tax: Number(tax), total: Number(net + tax) };
}

/** A written line as totals see it. */
export interface AmountLine {
  readonly rateId: string;
  readonly rateBp: number;
  readonly net: number;
  readonly tax: number;
}

export interface RateTotal {
  readonly rateId: string;
  readonly rateBp: number;
  /** Sum of the nets at this rate (the taxable base). */
  readonly base: number;
  readonly tax: number;
}

export interface DocumentTotals {
  /** Per tax rate, highest rate first (9.1: totals per rate on documents). */
  readonly byRate: readonly RateTotal[];
  readonly untaxed: number;
  readonly tax: number;
  readonly total: number;
}

/**
 * The tax of a base (cents, may be negative) at a rate: rounded half away from zero, so a negative
 * (rectifying) base gives exactly the opposite of the positive one — as Postgres' round(numeric).
 */
export function rateTax(base: number, rateBp: number): number {
  const magnitude = roundHalfUp(BigInt(Math.abs(base)) * BigInt(rateBp), BigInt(FULL_RATE));
  const tax = Number(magnitude);
  return base < 0 && tax !== 0 ? -tax : tax;
}

export interface TotalsOptions {
  /** Tax per rate as the sum of the lines' taxes (invoices issued before the rate rule). */
  readonly perLine?: boolean;
  /**
   * A rectifying invoice: the bases (signed cents, by `rateId:rateBp`) its original's earlier
   * rectifying invoices already took back. Its tax per rate is then
   * rateTax(earlier + base) - rateTax(earlier), so all of them add up to the original's tax.
   */
  readonly earlierBases?: ReadonlyMap<string, number>;
}

/** The totals of a document from its lines' amounts. */
export function documentTotals(
  lines: readonly AmountLine[],
  options: TotalsOptions = {},
): DocumentTotals {
  const rates = new Map<string, { rateId: string; rateBp: number; base: number; tax: number }>();
  for (const line of lines) {
    const key = `${line.rateId}:${line.rateBp}`;
    const total = rates.get(key) ?? { rateId: line.rateId, rateBp: line.rateBp, base: 0, tax: 0 };
    total.base += line.net;
    total.tax += line.tax;
    rates.set(key, total);
  }
  const byRate = [...rates.values()]
    .map((rate) => {
      if (options.perLine) return rate;
      const earlier = options.earlierBases?.get(`${rate.rateId}:${rate.rateBp}`) ?? 0;
      return {
        ...rate,
        tax: rateTax(earlier + rate.base, rate.rateBp) - rateTax(earlier, rate.rateBp),
      };
    })
    .sort(
      (a, b) => b.rateBp - a.rateBp || (a.rateId < b.rateId ? -1 : a.rateId > b.rateId ? 1 : 0),
    );
  const untaxed = byRate.reduce((sum, rate) => sum + rate.base, 0);
  const tax = byRate.reduce((sum, rate) => sum + rate.tax, 0);
  return { byRate, untaxed, tax, total: untaxed + tax };
}

/**
 * A decimal (a quantity, a percent) in integer units of `1 / 10^scale`, or null when it has more
 * decimals than the scale or is not a finite number. 2.5 at scale 3 → 2 500.
 */
export function toUnits(value: number, scale: number): number | null {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** scale;
  const units = Math.round(value * factor);
  // More decimals than the scale (0.0001 at scale 3) is refused, not rounded away.
  if (Math.abs(units - value * factor) > 1e-6 * Math.max(1, Math.abs(value * factor))) return null;
  return Object.is(units, -0) ? 0 : units;
}
