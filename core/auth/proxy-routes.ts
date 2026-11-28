// Answers proxy.ts gives before a page renders, so they carry a real HTTP status (DIRECTRICES
// 14.3). With Cache Components a page sends its shell — and status 200 — before a request-time
// check inside it runs, so a redirect or a not-found found there only shows in the streamed HTML.
// Two cheap checks happen here instead:
// - deny by default: a guest asking for any page outside a short public list gets a 307 to /login
//   (with ?next= back to it) — unknown addresses and the pages modules add included, so no page
//   is ever public by accident. Public: the sign-in pages, everything under /api/ (each route
//   authenticates itself and answers 401, never a redirect) and the framework's own files;
// - a signed-in person's request for a path no page serves gets a 404: the core's own pages are
//   listed here (corePages, a core record page needs a uuid), a module's pages come from its
//   manifest (core/modules/routes.ts, served by the app's generic routes) and answer 404 while
//   the module is disabled — so a module's address of a disabled module, an unknown address and a
//   malformed record URL all carry a real 404 (a guest signs in first).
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
export const publicPages: readonly string[] = [
  "/login",
  "/forgot-password",
  "/reset-password",
  // The REST API documentation (DIRECTRICES 10.6): the public shape for guests.
  "/api/docs",
];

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

/**
 * The core's own signed-in pages (app/(app)/…/page.tsx besides the generic module routes):
 * tests/… (core/auth/proxy-routes.test.ts) checks the list against the app's route files. Record
 * pages of core models are `<recordPath>/<uuid>` (the `recordPaths` of the route table).
 */
export const corePages: readonly string[] = [
  "/",
  "/settings",
  "/settings/access-keys",
  "/settings/audit",
  "/settings/company",
  "/settings/custom-fields",
  "/settings/invoice-series",
  "/settings/languages",
  "/settings/modules",
  "/settings/profile",
  "/settings/taxes",
  "/settings/users",
  "/settings/webhooks",
];

/**
 * Where the proxy rewrites its 404s: one segment, so no route serves it (the generic module
 * routes need two) and app/not-found.tsx answers with status 404 before anything streams. A
 * rewrite comes back through the proxy (in development it is proxied over HTTP): it passes.
 */
export const NOT_FOUND_PATH = "/_woodoo-not-found";

/**
 * The app's generic module routes (catch-alls; app/_server/model-pages.tsx): every path they
 * serve comes from the manifests (core/modules/routes.ts). The same test checks this list against
 * the app's route files, so a new catch-all cannot appear unnoticed.
 */
export const moduleRouteFiles: readonly string[] = ["/[module]/[...path]", "/settings/[...path]"];

/** What the proxy knows about the pages besides the public ones. */
export interface RouteTable {
  /** Base paths of the core models' record pages (`<path>/<uuid>`). */
  readonly recordPaths: readonly string[];
  /** The module whose page `pathname` is (core/modules/routes.ts), or null. */
  readonly moduleOf: (pathname: string) => string | null;
  /** Whether a module is enabled now. */
  readonly isEnabled: (module: string) => boolean;
}

/** A core page or a core record page with a uuid. */
function isCorePage(path: string, recordPaths: readonly string[]): boolean {
  if (corePages.includes(path)) return true;
  return recordPaths.some(
    (base) =>
      path.startsWith(`${base}/`) &&
      !isMalformedRecordPath(path, [base]) &&
      !path.slice(base.length + 1).includes("/"),
  );
}

export function proxyAnswer(
  request: { readonly pathname: string; readonly search: string },
  signedIn: boolean,
  routes: RouteTable,
): ProxyAnswer {
  if (request.pathname !== NOT_FOUND_PATH && isProtectedPage(request.pathname) && !signedIn) {
    return { kind: "login", location: loginPathFor(`${request.pathname}${request.search}`) };
  }
  if (isPublicPath(request.pathname) || request.pathname === NOT_FOUND_PATH) {
    return { kind: "next" };
  }
  const normalised = normalisedPath(request.pathname);
  if (normalised === null) return { kind: "not_found" };
  const path = normalised.length > 1 ? normalised.replace(/\/+$/, "") : normalised;
  if (isCorePage(path, routes.recordPaths)) return { kind: "next" };
  const owner = routes.moduleOf(path);
  if (owner !== null) return routes.isEnabled(owner) ? { kind: "next" } : { kind: "not_found" };
  // Nobody serves it: an unknown address, a malformed record URL.
  return { kind: "not_found" };
}
