// Renders the entries of a UI slot (DIRECTRICES 1.5) for the actor: only enabled modules' entries
// and only those whose permission the actor has (core/slots). Lazy entries load on first render.
import type * as React from "react";

import type { Actor } from "@/core/db";
import type { Engine } from "@/core/engine";
import type { SlotEntry, SlotName } from "@/core/slots";

/** The component of an entry (a lazy one is loaded). */
export async function componentOf(
  entry: Pick<SlotEntry, "component">,
): Promise<React.ComponentType<Record<string, unknown>>> {
  const component = entry.component;
  if (typeof component === "object" && component !== null && "lazy" in component) {
    return (await component.lazy()).default as unknown as React.ComponentType<
      Record<string, unknown>
    >;
  }
  return component as unknown as React.ComponentType<Record<string, unknown>>;
}

export async function SlotOutlet({
  engine,
  actor,
  slot,
  props,
  wrap,
}: {
  engine: Engine;
  actor: Actor;
  slot: SlotName;
  props: Record<string, unknown>;
  /** Element each entry is wrapped in (e.g. a table cell). */
  wrap?: "td" | "th" | "div";
}) {
  const entries = await engine.modules.slots.getSlotEntries(slot, actor);
  if (entries.length === 0) return null;
  const components = await Promise.all(entries.map(componentOf));
  const Wrap = wrap;
  return components.map((Component, index) => {
    const key = `${entries[index]?.owner}:${index}`;
    const element = <Component {...props} />;
    return Wrap ? (
      // Relative: a hidden label (sr-only) stays inside the cell, not past the page edge.
      <Wrap key={key} className="relative px-3 py-2">
        {element}
      </Wrap>
    ) : (
      <Component key={key} {...props} />
    );
  });
}
