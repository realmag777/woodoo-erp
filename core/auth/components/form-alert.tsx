"use client";

// The form-level message (docs/design.md 13.5): above the fields, announced, and focused when it
// appears after a submit so keyboard and screen reader users land on it.
import { useEffect, useRef } from "react";
import type * as React from "react";

import { Alert, type AlertVariant } from "@/core/ui/alert";

export function FormAlert({
  variant,
  children,
  focusKey,
}: {
  variant: AlertVariant;
  children: React.ReactNode;
  /** Changes with every new submission result, so a repeated error is focused again. */
  focusKey: unknown;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [focusKey]);
  return (
    <Alert ref={ref} tabIndex={-1} variant={variant} data-testid="form-alert">
      {children}
    </Alert>
  );
}
