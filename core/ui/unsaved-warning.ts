"use client";

// The "leave page?" warning of a form with unsaved changes (user testing C14, J16): the browser's
// own prompt on a reload, a typed address or closing the tab (`beforeunload`), and the browser's
// confirm when a link of the app is followed (the sidebar, a breadcrumb) or the command palette
// goes to another page (`confirmUnsavedLeave`, round 2 C14). Nothing more: the form decides what
// "unsaved" means (`isDirty`), read at the moment of leaving.
import * as React from "react";

/** A click that follows a link of this app to another page (not a new tab, not a download). */
function leavingLink(event: MouseEvent): HTMLAnchorElement | null {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target instanceof Element ? event.target : null;
  const link = target?.closest<HTMLAnchorElement>("a[href]") ?? null;
  if (!link || link.hasAttribute("download")) return null;
  if (link.target && link.target !== "_self") return null;
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    return null;
  }
  return link;
}

/** The forms on the page with their question, for a navigation that is not a link click. */
const forms = new Set<() => string | null>();

/**
 * Whether the app may go to another page by code (the command palette): true when no form holds
 * unsaved changes, or the person confirms leaving them.
 */
export function confirmUnsavedLeave(): boolean {
  for (const unsaved of forms) {
    const message = unsaved();
    if (message !== null) return window.confirm(message);
  }
  return true;
}

export function useUnsavedWarning(isDirty: () => boolean, message: string): void {
  const dirtyRef = React.useRef(isDirty);
  const messageRef = React.useRef(message);
  React.useEffect(() => {
    dirtyRef.current = isDirty;
    messageRef.current = message;
  });
  React.useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyRef.current()) event.preventDefault();
    };
    // Capture phase: before the router's link handler, which skips a prevented click.
    const onClick = (event: MouseEvent) => {
      if (!leavingLink(event) || !dirtyRef.current()) return;
      if (!window.confirm(messageRef.current)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const unsaved = () => (dirtyRef.current() ? messageRef.current : null);
    forms.add(unsaved);
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      forms.delete(unsaved);
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
}

/** The form's values as one string (hidden bookkeeping inputs, named `__…`, left out). */
export function formSnapshot(form: HTMLFormElement | null): string {
  if (!form) return "";
  const entries: string[] = [];
  for (const [name, value] of new FormData(form)) {
    if (name.startsWith("__")) continue;
    entries.push(`${name}=${typeof value === "string" ? value : value.name}`);
  }
  return entries.join("\u0000");
}
