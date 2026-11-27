// A line's amounts with its sign (DIRECTRICES 3.2, 9.2): the sales module's totals compute a
// positive line (integer cents, rounding half up, discount before tax); a rectifying invoice's
// negative line is the exact opposite of the same positive one, so a full rectification adds up to
// zero to the cent. Pure; shared by the services and their tests.
import { lineAmounts, type LineFigures } from "@/modules/sales/api";

/** The amounts of a line whose quantity (thousandths) may be negative; throws FiguresError. */
export function signedAmounts(figures: LineFigures): { net: number; tax: number } {
  const negative = figures.quantity < 0;
  const amounts = lineAmounts({ ...figures, quantity: Math.abs(figures.quantity) });
  // (0 stays 0, never -0.)
  const sign = (value: number) => (negative && value !== 0 ? -value : value);
  return { net: sign(amounts.net), tax: sign(amounts.tax) };
}
