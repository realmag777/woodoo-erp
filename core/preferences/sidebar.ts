// Sidebar state (docs/design.md 6.6, 11.1): expanded (240 px) or collapsed to a 56 px rail, from
// 1024 px. Stored in the httpOnly cookie `woodoo_sidebar`, read by the shell when it renders, so
// the first paint already has the right width.
export const SIDEBAR_COOKIE = "woodoo_sidebar";

export const sidebarStates = ["expanded", "collapsed"] as const;
export type SidebarState = (typeof sidebarStates)[number];

export function isSidebarState(value: unknown): value is SidebarState {
  return typeof value === "string" && (sidebarStates as readonly string[]).includes(value);
}

export function parseSidebar(value: unknown): SidebarState {
  return isSidebarState(value) ? value : "expanded";
}
