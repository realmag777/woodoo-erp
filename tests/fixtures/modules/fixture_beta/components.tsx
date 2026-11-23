// Slot components of fixture_beta. They render nothing: tests only check registration.
export function BetaMenuItem() {
  return null;
}

export function BetaRecordAction({ recordId }: { recordId: string }) {
  return <span data-record={recordId} />;
}
