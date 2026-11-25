// Which menu entry a path belongs to (docs/design.md 11.1): shared by the server and the browser.

/** Whether `pathname` is `href` or below it ("/" matches only itself). */
export function isUnder(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The href of the current item: the longest one `pathname` is under, or null. */
export function currentHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    if (isUnder(pathname, href) && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
