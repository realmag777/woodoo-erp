"use client";

// Error state outside the app shell (sign-in pages, docs/design.md 12, DIRECTRICES 5.5).
import { ErrorView } from "@/core/views/error-view";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorView digest={error.digest} reset={reset} landmark />;
}
