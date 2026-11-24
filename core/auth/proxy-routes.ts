// Answers proxy.ts gives before a page renders, so they carry a real HTTP status (DIRECTRICES
// 14.3). With Cache Components a page sends its shell — and status 200 — before a request-time
// check inside it runs, so a redirect or a not-found found there only shows in the streamed HTML.
// Two cheap checks happen here instead:
// - a guest asking for a protected page gets a 307 to /login (with ?next= back to it);
// - a record URL whose id is not a uuid gets a 404.
// Neither replaces the checks in the page: requireUser() still decides who is signed in (an ended
// session, an inactive user) and the record page still decides what exists and who may see it.
import { loginPathFor } from "./next-path";

export type ProxyAnswer =
  | { readonly kind: "next" }
  | { readonly kind: "login"; readonly location: string }
  | { readonly kind: "not_found" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Pages only signed-in people see: the home page and everything under /settings. */
export function isProtectedPage(pathname: string): boolean {
  return pathname === "/" || pathname === "/settings" || pathname.startsWith("/settings/");
}

/** The record page of a model (`<recordPath>/<id>`) whose id is not a uuid. */
export function isMalformedRecordPath(pathname: string, recordPaths: readonly string[]): boolean {
  return recordPaths.some((base) => {
    if (!pathname.startsWith(`${base}/`)) return false;
    const rest = pathname.slice(base.length + 1);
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
