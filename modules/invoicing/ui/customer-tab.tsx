// The "Facturas" tab of a CRM contact (slot `record.crm.contact.tabs`, docs/design.md 11.3): the
// core's related list of the invoices whose customer is that contact — read as the signed-in
// person, with "New" presetting the customer.
import type { RecordTabProps } from "@/core/views/record/record-view";
import { RelatedList } from "@/core/views/related-list";

export default function CustomerInvoicesTab(props: RecordTabProps) {
  return (
    <RelatedList
      engine={props.engine}
      actor={props.actor}
      recordId={props.recordId}
      context={props.context}
      subject="invoicing.invoice"
      field="customer"
      title="invoicing.tabs.invoices"
    />
  );
}
