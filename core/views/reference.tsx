// A reference field (a text field with `reference`, e.g. a stock move's source document) in a
// list: "<model> <title>" — "Pedido P2026-0016" — linked to the record's page (user testing C09).
// The title comes from the list's relation titles, read as the actor: a record they cannot read
// has no title, and then nothing is shown or linked.
import Link from "next/link";

import type { ResolvedField } from "@/core/fields/types";
import type { ModelRegistry } from "@/core/models/registry";

import type { ViewContext } from "./format";

export interface ReferenceView {
  readonly text: string;
  readonly href: string | null;
}

/** The reference a field's value names, or null when the field is not a reference or is empty. */
export function referenceView(
  models: Pick<ModelRegistry, "get">,
  field: ResolvedField,
  values: Readonly<Record<string, unknown>>,
  title: string,
  context: Pick<ViewContext, "label">,
): ReferenceView | null {
  if (field.type !== "text" || !field.reference || title === "") return null;
  const subject = values[field.reference];
  const id = values[field.key];
  if (typeof subject !== "string" || typeof id !== "string") return null;
  const model = models.get(subject);
  if (!model) return { text: title, href: null };
  return {
    text: `${context.label(model.label.singular)} ${title}`,
    href: model.recordPath ? `${model.recordPath}/${id}` : null,
  };
}

export function ReferenceLink({ reference }: { reference: ReferenceView }) {
  if (!reference.href) return <span className="truncate">{reference.text}</span>;
  return (
    <Link
      href={reference.href}
      className="truncate text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {reference.text}
    </Link>
  );
}
