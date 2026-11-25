"use client";

// (A .tsx file: client UI code, covered by the e2e suite like the components that use it.)
// Focus on the first invalid field after errors are shown (docs/design.md 13.5). The request is
// state: the focus moves in an effect, after React has committed the render that marks the fields
// invalid. A requestAnimationFrame after a state change does not guarantee that — after an `await`
// (a server answer) React may commit after the frame has run, and the focus would find nothing.
import * as React from "react";

/**
 * Returns `request()`: call it right after setting the errors (same handler); once those errors
 * are on screen, the first element of `container` with `aria-invalid="true"` gets the focus.
 */
export function useFocusFirstInvalid(container: React.RefObject<HTMLElement | null>): () => void {
  const [requests, setRequests] = React.useState(0);
  React.useEffect(() => {
    if (requests === 0) return;
    container.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  }, [requests, container]);
  return React.useCallback(() => setRequests((count) => count + 1), []);
}
