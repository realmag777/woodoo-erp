// The models of the inventory module.
import { categoryModel } from "./category";
import { productModel } from "./product";
import { stockMoveModel } from "./stock-move";
import { warehouseModel } from "./warehouse";

export { CATEGORY_SUBJECT, categoryModel } from "./category";
export {
  PRODUCT_IMAGE_MAX_BYTES,
  PRODUCT_SUBJECT,
  productKinds,
  productModel,
  units,
  type ProductKind,
} from "./product";
export { stockMoveModel } from "./stock-move";
export { MAIN_WAREHOUSE_ID, WAREHOUSE_SUBJECT, warehouseModel } from "./warehouse";

export const inventoryModels = [categoryModel, warehouseModel, productModel, stockMoveModel];
