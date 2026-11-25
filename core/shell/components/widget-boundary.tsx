"use client";

// Error state of one dashboard widget (docs/design.md 11.6, 12): a widget that throws shows a
// --danger-soft callout in its own cell; the rest of the dashboard keeps working.
import { AlertCircle } from "lucide-react";
import * as React from "react";

interface Props {
  readonly text: string;
  readonly children: React.ReactNode;
}

export class WidgetBoundary extends React.Component<Props, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-soft p-4 text-sm"
      >
        <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
        {this.props.text}
      </div>
    );
  }
}
