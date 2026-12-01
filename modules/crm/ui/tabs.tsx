// Record page tabs of the crm module (slot `record.<subject>.tabs`, docs/design.md 11.3): a
// contact's deals and activities, a deal's activities — the core's related list of each model,
// filtered by the relation to the record. Other modules add their tabs ("Orders", "Invoices") to
// the contact card through the same slot.
import type { RecordTabProps } from "@/core/views/record/record-view";
import { RelatedList } from "@/core/views/related-list";

export function ContactDealsTab(props: RecordTabProps) {
  return <RelatedList {...props} subject="crm.deal" field="contact" title="crm.tabs.deals" />;
}

/**
 * A company's people (C06), with "New" presetting the company and the kind "person" and coming
 * back here after the save; each row with what reaches the person: phone and e-mail (round 2,
 * C05).
 */
export function CompanyPeopleTab(props: RecordTabProps) {
  return (
    <RelatedList
      {...props}
      subject="crm.contact"
      field="company"
      title="crm.tabs.people"
      preset={{ kind: "person" }}
      columns={["phones", "emails"]}
      back={`/crm/contacts/${props.recordId}?tab=people`}
    />
  );
}

export function ContactActivitiesTab(props: RecordTabProps) {
  return (
    <RelatedList {...props} subject="crm.activity" field="contact" title="crm.tabs.activities" />
  );
}

export function DealActivitiesTab(props: RecordTabProps) {
  return <RelatedList {...props} subject="crm.activity" field="deal" title="crm.tabs.activities" />;
}
