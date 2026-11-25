// The modules' pages under Settings (e.g. a module's own Settings section), inside the Settings
// layout and navigation: the same generic route as app/(app)/[module]/[...path].
import { ModuleRoutePage, moduleRouteMetadata } from "@/app/_server/model-pages";

export const instant = false;

export async function generateMetadata({ params }: PageProps<"/settings/[...path]">) {
  return moduleRouteMetadata(["settings", ...(await params).path]);
}

export default async function Page({ params, searchParams }: PageProps<"/settings/[...path]">) {
  return (
    <ModuleRoutePage segments={["settings", ...(await params).path]} searchParams={searchParams} />
  );
}
