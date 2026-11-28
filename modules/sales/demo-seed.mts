// The full demo of the sales module (stage 9): nine more quotations and orders for the customers
// of the crm demo — again in every status — and three more delivery notes (two validated, one of
// them partial). Appended after the minimal seed's documents (./seed.mts runs them in one list,
// so their numbers follow P/A…0006 and stock follows them the same way); quantities stay within
// stock and never push a product below its minimum. Dates are days before the first seed, in the
// company's time zone. Spanish descriptions, EUR.
import type { DeliverySeed, LineSeed, OrderSeed } from "./seed.mts";

const id = (group: number, n: number) =>
  `5a${group}f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contact = (n: number) => `6a1f1000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number) => `7b3f0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The day `days` before today in Madrid (YYYY-MM-DD). */
export function daysAgo(days: number, now: Date = new Date()): string {
  const day = new Date(now.getTime() - days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(day);
}

const line = (
  productId: string | null,
  description: string,
  quantity: string,
  price: number,
  rate: LineSeed["rate"],
  discount = "0",
): LineSeed => ({ product: productId, description, quantity, price, discount, rate });

/** The services among the demo's products (no stock moves). */
export const demoServices: readonly string[] = [product(38), product(39), product(40)];

export const demoSalesIds = {
  draftRosa: id(1, 7),
  sentPalmeras: id(1, 8),
  confirmedTuria: id(1, 9),
  confirmedBelda: id(1, 10),
  deliveredVicente: id(1, 11),
  deliveredRaco: id(1, 12),
  partialSagunto: id(1, 13),
  cancelledAndres: id(1, 14),
  draftColegio: id(1, 15),
} as const;

/** The demo's orders, appended to the minimal seed's six (their indexes in the list: 6…14). */
export const demoOrders: readonly OrderSeed[] = [
  {
    id: demoSalesIds.draftRosa,
    customer: contact(17),
    status: "draft",
    date: daysAgo(2),
    validUntil: daysAgo(-28),
    notes: "Reforma del baño: pintura antihumedad y remates.",
    lines: [
      line(product(36), "Masilla de relleno 1 kg", "2", 590, "iva21"),
      line(product(31), "Pintura plástica blanca mate 15 l", "1", 4590, "iva21"),
      line(product(33), "Rodillo antigota 22 cm", "2", 690, "iva21"),
    ],
  },
  {
    id: demoSalesIds.sentPalmeras,
    customer: contact(6),
    status: "sent",
    date: daysAgo(6),
    validUntil: daysAgo(-24),
    notes: "Pintura de zonas comunes, presupuesto para la junta.",
    lines: [
      line(product(31), "Pintura plástica blanca mate 15 l", "10", 4590, "iva21", "8"),
      line(product(35), "Cinta de carrocero 36 mm x 45 m", "12", 290, "iva21"),
      line(product(33), "Rodillo antigota 22 cm", "6", 690, "iva21"),
      line(product(40), "Mezcla de pintura a medida", "4", 500, "iva21"),
    ],
  },
  {
    id: demoSalesIds.confirmedTuria,
    customer: contact(4),
    status: "confirmed",
    date: daysAgo(5),
    validUntil: null,
    notes: "Entrega en obra, calle de Cuba 18.",
    lines: [
      line(product(22), "Tornillos rosca chapa 3,5x25 (caja de 500)", "4", 890, "iva21", "5"),
      line(product(25), "Escuadras de refuerzo 40 mm (pack de 4)", "8", 380, "iva21"),
      line(product(26), "Taco químico (cartucho de 300 ml)", "2", 1190, "iva21"),
    ],
  },
  {
    id: demoSalesIds.confirmedBelda,
    customer: contact(5),
    status: "confirmed",
    date: daysAgo(4),
    validUntil: null,
    notes: null,
    lines: [
      line(product(17), "Sierra de costilla 300 mm", "2", 1250, "iva21"),
      line(product(16), "Juego de llaves combinadas 8-19 mm (12 piezas)", "1", 2490, "iva21"),
    ],
  },
  {
    id: demoSalesIds.deliveredVicente,
    customer: contact(18),
    status: "delivered",
    date: daysAgo(8),
    validUntil: null,
    notes: "Cliente habitual, recoge en tienda.",
    lines: [
      line(product(27), "Manguera de riego 15 m", "1", 2290, "iva21"),
      line(product(28), "Tijera de podar", "1", 1390, "iva21"),
      line(product(30), "Plantel de tomate (bandeja de 6)", "2", 350, "iva10"),
    ],
  },
  {
    id: demoSalesIds.deliveredRaco,
    customer: contact(9),
    status: "delivered",
    date: daysAgo(7),
    validUntil: null,
    notes: null,
    lines: [
      line(product(37), "Disolvente universal 1 l", "2", 450, "iva21"),
      line(product(34), "Brocha plana 50 mm", "4", 350, "iva21"),
      line(product(40), "Mezcla de pintura a medida", "1", 500, "iva21"),
    ],
  },
  {
    id: demoSalesIds.partialSagunto,
    customer: contact(8),
    status: "partially_delivered",
    date: daysAgo(9),
    validUntil: null,
    notes: "El atornillador se entrega cuando llegue el pedido del proveedor.",
    lines: [
      line(product(19), "Alicate universal 180 mm", "4", 990, "iva21"),
      line(product(20), "Atornillador inalámbrico 12 V", "1", 6490, "iva21"),
    ],
  },
  {
    id: demoSalesIds.cancelledAndres,
    customer: contact(20),
    status: "cancelled",
    date: daysAgo(10),
    validUntil: null,
    notes: "El cliente aplaza la obra.",
    lines: [line(product(21), "Caja de herramientas metálica de 3 bandejas", "1", 3290, "iva21")],
  },
  {
    id: demoSalesIds.draftColegio,
    customer: contact(14),
    status: "draft",
    date: daysAgo(1),
    validUntil: daysAgo(-29),
    notes: "Material del taller de tecnología.",
    lines: [
      line(product(16), "Juego de llaves combinadas 8-19 mm (12 piezas)", "2", 2490, "iva21", "10"),
      line(product(21), "Caja de herramientas metálica de 3 bandejas", "2", 3290, "iva21", "10"),
      line(null, "Transporte a Castellón", "1", 3500, "iva21"),
    ],
  },
];

/** The demo's delivery notes; `order` is the index in the combined list (6 + demo index). */
export const demoDeliveries: readonly DeliverySeed[] = [
  {
    id: id(4, 4),
    order: 10,
    status: "validated",
    date: daysAgo(7),
    lines: [
      [0, "1"],
      [1, "1"],
      [2, "2"],
    ],
  },
  {
    id: id(4, 5),
    order: 11,
    status: "validated",
    date: daysAgo(6),
    lines: [
      [0, "2"],
      [1, "4"],
      [2, "1"],
    ],
  },
  { id: id(4, 6), order: 12, status: "validated", date: daysAgo(8), lines: [[0, "2"]] },
];
