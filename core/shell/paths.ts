// Which menu entry a path belongs to (docs/design.md 11.1): shared by the server and the browser.
// A menu entry may be a filtered list ("Presupuestos": the orders list with the draft and sent
// statuses in its query); it is the current one, instead of the plain list, while the address
// holds its filter (round 2, C11).

/** Whether `pathname` is `href` or below it ("/" matches only itself). */
export function isUnder(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Whether every parameter of `query` (each value of a repeated one) is in `search`. */
function holds(search: URLSearchParams, query: URLSearchParams): boolean {
  for (const key of new Set(query.keys())) {
    const present = search.getAll(key);
    if (!query.getAll(key).every((value) => present.includes(value))) return false;
  }
  return true;
}

/** Whether the address (`pathname` + `search`) is the filtered list a menu `href` with a query names. */
export function isFilteredView(pathname: string, search: URLSearchParams, href: string): boolean {
  const mark = href.indexOf("?");
  if (mark < 0) return false;
  return pathname === href.slice(0, mark) && holds(search, new URLSearchParams(href.slice(mark)));
}

/**
 * The href of the current item: a filtered list whose filter the address holds, else the longest
 * plain href `pathname` is under, or null.
 */
export function currentHref(
  pathname: string,
  hrefs: readonly string[],
  search: URLSearchParams = new URLSearchParams(),
): string | null {
  const filtered = hrefs.find((href) => isFilteredView(pathname, search, href));
  if (filtered !== undefined) return filtered;
  let best: string | null = null;
  for (const href of hrefs) {
    if (href.includes("?")) continue;
    if (isUnder(pathname, href) && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
