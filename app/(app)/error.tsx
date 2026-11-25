"use client";

// Error state inside the app shell (DIRECTRICES 5.5, docs/design.md 12): the shell's menu and top
// bar stay usable; the content area shows the error with "Try again" and the way to the dashboard.
import { ErrorView } from "@/core/views/error-view";

export default function AppErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorView digest={error.digest} reset={reset} />;
}
