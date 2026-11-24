// The heading of a Settings section page (docs/design.md 11.8): title and one sentence.
import { PermissionDenied } from "@/core/views/states";

export function SectionHeader({ title, description }: { title: string; description?: string }) {
  return (
    <header className="flex flex-col gap-1">
      <h1 className="text-xl font-semibold tracking-[-0.01em] md:text-2xl">{title}</h1>
      {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
    </header>
  );
}

/** A section the person may not open: its title and the permission-denied state, no data. */
export function SectionDenied(props: { title: string; deniedTitle: string; deniedText: string }) {
  return (
    <section className="flex max-w-[720px] flex-col gap-4">
      <SectionHeader title={props.title} />
      <PermissionDenied title={props.deniedTitle} text={props.deniedText} />
    </section>
  );
}
