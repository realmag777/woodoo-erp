// The models of the sales module.
import { deliveryLineModel } from "./delivery-line";
import { deliveryModel } from "./delivery";
import { lineModel } from "./order-line";
import { orderModel } from "./order";

export { DELIVERY_LINE_SUBJECT, deliveryLineModel } from "./delivery-line";
export { DELIVERY_PATH, DELIVERY_SUBJECT, deliveryModel } from "./delivery";
export { LINE_SUBJECT, lineModel } from "./order-line";
export { ORDER_PATH, ORDER_SUBJECT, orderModel, orderUndoStrategy } from "./order";

export const salesModels = [orderModel, lineModel, deliveryModel, deliveryLineModel];
