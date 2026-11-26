// The models of the sales module.
import { lineModel } from "./order-line";
import { orderModel } from "./order";

export { LINE_SUBJECT, lineModel } from "./order-line";
export { ORDER_PATH, ORDER_SUBJECT, orderModel, orderUndoStrategy } from "./order";

export const salesModels = [orderModel, lineModel];
