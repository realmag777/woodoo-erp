"use client";

// The Base UI button with the pointer-press rule of core/ui/button.tsx, as a client component:
// `Button` stays usable from server components (it passes only the boolean across).
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import * as React from "react";

/**
 * After a tap on a submit button that kept the focus in a field: once the form has run its own
 * check (the submit event follows the click), a form without errors gives the focus up, so the
 * on-screen keyboard closes. With errors the form has focused the first invalid field: kept.
 */
function releaseFocusAfterTap(button: HTMLElement): void {
  const form = button.closest("form");
  requestAnimationFrame(() => {
    if (!form || form.querySelector("[aria-invalid='true']")) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && form.contains(active) && active !== button) active.blur();
  });
}

export function ButtonBase({
  keepFocusOnPress = false,
  onMouseDown,
  onPointerDown,
  onClick,
  ...props
}: ButtonPrimitive.Props & { keepFocusOnPress?: boolean }) {
  const pointer = React.useRef<string>("");
  return (
    <ButtonPrimitive
      onPointerDown={(event) => {
        pointer.current = event.pointerType;
        onPointerDown?.(event);
      }}
      onClick={(event) => {
        if (keepFocusOnPress && props.type === "submit" && pointer.current === "touch") {
          releaseFocusAfterTap(event.currentTarget);
        }
        // A click from the keyboard has no pointer press before it.
        pointer.current = "";
        onClick?.(event);
      }}
      onMouseDown={
        keepFocusOnPress
          ? (event) => {
              // Primary button only: the focus stays in the field being edited (see Button).
              if (event.button === 0) event.preventDefault();
              onMouseDown?.(event);
            }
          : onMouseDown
      }
      {...props}
    />
  );
}
