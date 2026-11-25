// Answers proxy.ts gives before a page renders, so they carry a real HTTP status (DIRECTRICES
// 14.3). With Cache Components a page sends its shell — and status 200 — before a request-time
// check inside it runs, so a redirect or a not-found found there only shows in the streamed HTML.
// Two cheap checks happen here instead:
// - deny by default: a guest asking for any page outside a short public list gets a 307 to /login
//   (with ?next= back to it) — unknown addresses and the pages modules add included, so no page
//   is ever public by accident. Public: the sign-in pages, everything under /api/ (each route
//   authenticates itself and answers 401, never a redirect) and the framework's own files;
// - a record URL whose id is not a uuid gets a 404 (signed-in people; a guest signs in first).
// Neither replaces the checks in the page: requireUser() still decides who is signed in (an ended
// session, an inactive user) and the record page still decides what exists and who may see it.
// Only GET requests get these answers (proxy.ts): server actions authenticate themselves.
import { loginPathFor } from "./next-path";

export type ProxyAnswer =
  | { readonly kind: "next" }
  | { readonly kind: "login"; readonly location: string }
  | { readonly kind: "not_found" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pages a guest may open, by exact path (any query string). */
export const publicPages: readonly string[] = ["/login", "/forgot-password", "/reset-password"];

/**
 * Path prefixes a guest may request: route handlers that authenticate themselves (`/api/`, and
 * `/api` itself), and the framework's own files and development endpoints (`/_next/…`,
 * `/__nextjs_…`; most are outside the proxy matcher already).
 */
export const publicPrefixes: readonly string[] = ["/api/", "/_next/", "/__nextjs_"];

const base = "http://woodoo.invalid";

/** `pathname` with dot segments resolved, as the URL parser (and so the router) sees it. */
export function normalisedPath(pathname: string): string | null {
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.includes("\\")) {
    return null;
  }
  try {
    const url = new URL(pathname, base);
    return url.origin === base ? url.pathname : null;
  } catch {
    return null;
  }
}

/** A path a guest may request: an exact, case-sensitive match after normalisation. */
export function isPublicPath(pathname: string): boolean {
  const path = normalisedPath(pathname);
  if (path === null) return false;
  if (publicPages.includes(path) || path === "/api") return true;
  return publicPrefixes.some((prefix) => path.startsWith(prefix));
}

/** Pages only signed-in people see: everything that is not public (deny by default). */
export function isProtectedPage(pathname: string): boolean {
  return !isPublicPath(pathname);
}

/** The record page of a model (`<recordPath>/<id>`) whose id is not a uuid. */
export function isMalformedRecordPath(pathname: string, recordPaths: readonly string[]): boolean {
  return recordPaths.some((recordBase) => {
    if (!pathname.startsWith(`${recordBase}/`)) return false;
    const rest = pathname.slice(recordBase.length + 1);
    if (rest === "" || rest.includes("/")) return false;
    let id: string;
    try {
      id = decodeURIComponent(rest);
    } catch {
      return true;
    }
    return !uuidPattern.test(id);
  });
}

export function proxyAnswer(
  request: { readonly pathname: string; readonly search: string },
  signedIn: boolean,
  recordPaths: readonly string[],
): ProxyAnswer {
  if (isProtectedPage(request.pathname) && !signedIn) {
    return { kind: "login", location: loginPathFor(`${request.pathname}${request.search}`) };
  }
  if (isMalformedRecordPath(request.pathname, recordPaths)) return { kind: "not_found" };
  return { kind: "next" };
}
