// The history of the products' bulk operations (manifest page /inventory/bulk-editor/history):
// the core's history page on inventory.product, with Undo.
import { BulkHistoryPage } from "@/core/views/bulk/bulk-history-page";
import type { ModulePageProps } from "@/core/views/module-page";

export default function ProductsBulkHistory(props: ModulePageProps) {
  return (
    <BulkHistoryPage
      {...props}
      subject="inventory.product"
      basePath="/inventory/bulk-editor/history"
      editorHref="/inventory/bulk-editor"
    />
  );
}
