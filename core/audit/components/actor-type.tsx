// The kind of actor of an audit entry (DIRECTRICES 3.4; docs/design.md 11.3): an icon and its
// name, never colour alone — a person, an agent (MCP, `Bot`), an integration (REST, `Plug`), the
// system (seed and sync jobs).
import { Bot, Cog, Plug, User } from "lucide-react";

import type { ActorType } from "../query";

const icons = { human: User, agent: Bot, integration: Plug, system: Cog } as const;

export function ActorTypeLabel({ type, label }: { type: ActorType; label: string }) {
  const Icon = icons[type];
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="truncate">{label}</span>
    </span>
  );
}
