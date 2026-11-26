// The products' bulk editor (manifest page /inventory/bulk-editor, SPEC "Bulk editor"): the core's
// bulk editor on inventory.product — SKU and name pinned, the six editable columns of the SPEC
// (sale price, cost, tax rate, category, minimum stock, active; cost only for those who see it),
// up to 2 custom fields from "Columns", and the available stock read-only (stock changes only
// through stock moves, DIRECTRICES 3.5).
import { BulkEditorPage } from "@/core/views/bulk/bulk-editor-page";
import type { ModulePageProps } from "@/core/views/module-page";

export default function ProductsBulkEditor(props: ModulePageProps) {
  return (
    <BulkEditorPage
      {...props}
      subject="inventory.product"
      basePath="/inventory/bulk-editor"
      historyHref="/inventory/bulk-editor/history"
      title="inventory.bulk.title"
      identity={["sku", "name"]}
      editable={["sale_price", "cost", "tax_rate", "category", "min_stock", "active"]}
      contextFields={["available"]}
    />
  );
}
