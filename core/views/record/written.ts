"use client";

// What an applied undo wrote, announced in the page (stale-write check, design.md 13.3): the undo
// dialog announces the records with their new versions, so whatever the page shows of them — the
// record's form, a board's card, a stock dialog — carries the new version at once, before the
// page's refresh lands. Without it, a save right after an undo would be refused as "changed
// meanwhile", though nobody else changed anything.
import * as React from "react";

import type { WrittenRecordView } from "../save-state";

const EVENT = "woodoo:records-written";

/** Announces records an undo (or another write of this page) wrote. */
export function announceWritten(records: readonly WrittenRecordView[]): void {
  if (records.length === 0 || typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<readonly WrittenRecordView[]>(EVENT, { detail: records }));
}

/** Calls `listener` with every announcement until the returned function is called. */
export function subscribeWritten(
  listener: (records: readonly WrittenRecordView[]) => void,
): () => void {
  const handle = (event: Event) =>
    listener((event as CustomEvent<readonly WrittenRecordView[]>).detail ?? []);
  window.addEventListener(EVENT, handle);
  return () => window.removeEventListener(EVENT, handle);
}

/** Calls `listener` with every announcement while the component is mounted. */
export function useWrittenRecords(listener: (records: readonly WrittenRecordView[]) => void): void {
  const latest = React.useRef(listener);
  React.useEffect(() => {
    latest.current = listener;
  });
  React.useEffect(() => subscribeWritten((records) => latest.current(records)), []);
}
