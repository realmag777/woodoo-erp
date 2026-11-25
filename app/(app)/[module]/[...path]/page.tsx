// The pages of the modules (app/_server/model-pages.tsx): a path of two segments or more that the
// core's own routes do not serve lands here (module paths always have at least two:
// "/crm/contacts"); proxy.ts has already answered 404 for one no enabled module serves. A single
// segment matches no route at all — proxy.ts rewrites its 404s to one ("/_woodoo-not-found").
import { ModuleRoutePage, moduleRouteMetadata } from "@/app/_server/model-pages";

export const instant = false;

export async function generateMetadata({ params }: PageProps<"/[module]/[...path]">) {
  const { module, path } = await params;
  return moduleRouteMetadata([module, ...path]);
}

export default async function Page({ params, searchParams }: PageProps<"/[module]/[...path]">) {
  const { module, path } = await params;
  return <ModuleRoutePage segments={[module, ...path]} searchParams={searchParams} />;
}
