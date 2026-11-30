// A line's amounts with its sign (DIRECTRICES 3.2, 9.2): the sales module's totals compute a
// positive line (integer cents, rounding half up, discount before tax); a rectifying invoice's
// negative line is the exact opposite of the same positive one, so a full rectification adds up to
// zero to the cent. Pure; shared by the services and their tests.
import { lineAmounts, type LineFigures } from "@/modules/sales/api";

/** What is still not rectified of an original line: quantity (thousandths), net and tax (cents). */
export interface LineRemainder {
  readonly quantity: number;
  readonly net: number;
  readonly tax: number;
}

/**
 * A rectifying line's amounts: when it takes the last of its original line — all of the quantity
 * left, at the original's price, discount and rate — exactly the net and tax still left (so
 * partial rectifications never add up to a cent more than the original); otherwise the line's
 * own amounts. Throws FiguresError.
 */
export function rectifyingAmounts(
  figures: LineFigures,
  source: {
    readonly unitPrice: number;
    readonly discount: number;
    readonly rateBp: number;
    readonly remainder: LineRemainder;
  } | null,
): { net: number; tax: number } {
  const amounts = signedAmounts(figures);
  if (
    source &&
    -figures.quantity === source.remainder.quantity &&
    figures.unitPrice === source.unitPrice &&
    figures.discount === source.discount &&
    figures.rateBp === source.rateBp
  ) {
    const opposite = (value: number) => (value === 0 ? 0 : -value);
    return { net: opposite(source.remainder.net), tax: opposite(source.remainder.tax) };
  }
  return amounts;
}

/** The amounts of a line whose quantity (thousandths) may be negative; throws FiguresError. */
export function signedAmounts(figures: LineFigures): { net: number; tax: number } {
  const negative = figures.quantity < 0;
  const amounts = lineAmounts({ ...figures, quantity: Math.abs(figures.quantity) });
  // (0 stays 0, never -0.)
  const sign = (value: number) => (negative && value !== 0 ? -value : value);
  return { net: sign(amounts.net), tax: sign(amounts.tax) };
}
