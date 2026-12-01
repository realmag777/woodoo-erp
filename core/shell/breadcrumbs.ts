// Breadcrumbs from the route (docs/design.md 11.1): the dashboard first, then every known path
// above the current one. Known paths are the menu items and Settings sections the person sees,
// and the pages of models they may read: the list at `<recordPath>` (named by the model's plural
// label, unless a menu item or section names it) and the records at `<recordPath>/<id>` (singular
// label). Pure logic: permissions and translations come in as ports.
import type { Permission } from "../permissions/types";

import { isFilteredView } from "./paths";

export interface Crumb {
  readonly href: string;
  readonly label: string;
}

export interface CrumbLabels {
  /** Translated labels by path ("/" included). */
  readonly paths: Readonly<Record<string, string>>;
  /** Translated singular labels by a model's record base path ("/settings/users"). */
  readonly records: Readonly<Record<string, string>>;
}

/**
 * Crumbs for `pathname`, the last one being the current page. Unknown path segments are left
 * out; a page with no known path at all gets only the dashboard.
 */
export function breadcrumbsFor(
  pathname: string,
  labels: CrumbLabels,
  search: URLSearchParams = new URLSearchParams(),
): Crumb[] {
  const crumbs: Crumb[] = [];
  const home = labels.paths["/"];
  if (home !== undefined) crumbs.push({ href: "/", label: home });
  const segments = pathname.split("/").filter((segment) => segment !== "");
  let path = "";
  for (const segment of segments) {
    const parent = path;
    path = `${path}/${segment}`;
    const label = labels.paths[path] ?? (parent ? labels.records[parent] : undefined);
    if (label !== undefined) crumbs.push({ href: path, label });
  }
  // A filtered list a menu item names ("Presupuestos", round 2 C11) is the current page.
  const filtered = Object.keys(labels.paths).find((href) => isFilteredView(pathname, search, href));
  const last = crumbs.at(-1);
  if (filtered !== undefined && last?.href === pathname) {
    crumbs[crumbs.length - 1] = { href: filtered, label: labels.paths[filtered] as string };
  }
  return crumbs;
}

export interface CrumbSources {
  /** Menu items the person sees (already filtered by permission), labels translated. */
  readonly menu: readonly { readonly href: string; readonly label: string }[];
  /** Settings sections with their label key and the permission that shows them. */
  readonly sections: readonly {
    readonly href: string;
    readonly label: string;
    readonly permission?: Permission;
  }[];
  /** Models with their record base path. */
  readonly models: readonly {
    readonly subject: string;
    readonly recordPath?: string;
    readonly label: { readonly singular: string; readonly plural?: string };
  }[];
  readonly can: (permission: Permission) => boolean | Promise<boolean>;
  readonly translate: (key: string) => string;
}

/**
 * The labels the breadcrumbs may use for this person: the menu items they see, the Settings
 * sections they may open and the record pages of models they may read — the trail never names
 * a page the person cannot open.
 */
export async function visibleCrumbLabels(sources: CrumbSources): Promise<CrumbLabels> {
  const sections = await Promise.all(
    sources.sections.map(async (section) =>
      !section.permission || (await sources.can(section.permission)) ? section : null,
    ),
  );
  const models = await Promise.all(
    sources.models.map(async (model) =>
      model.recordPath && (await sources.can({ subject: model.subject, level: "read" }))
        ? model
        : null,
    ),
  );
  const readable = models.filter((model) => model !== null);
  return {
    paths: Object.fromEntries([
      // Model lists first: a menu item or a section of the same path names it instead.
      ...readable
        .filter((model) => model.label.plural !== undefined)
        .map((model) => [model.recordPath, sources.translate(model.label.plural as string)]),
      ...sections
        .filter((section) => section !== null)
        .map((section) => [section.href, sources.translate(section.label)]),
      ...sources.menu.map((item) => [item.href, item.label]),
    ]),
    records: Object.fromEntries(
      readable.map((model) => [model.recordPath, sources.translate(model.label.singular)]),
    ),
  };
}
