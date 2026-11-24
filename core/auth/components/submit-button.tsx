"use client";

// Submit button with the busy state of docs/design.md 12: spinner, disabled, aria-busy, label
// unchanged. Stays focusable while busy so keyboard focus is not lost.
import { Loader2 } from "lucide-react";
import type * as React from "react";

import { Button } from "@/core/ui/button";

export function SubmitButton({
  pending,
  children,
}: {
  pending: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="submit"
      disabled={pending}
      focusableWhenDisabled
      aria-busy={pending}
      className="w-full"
    >
      {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
      {children}
    </Button>
  );
}
