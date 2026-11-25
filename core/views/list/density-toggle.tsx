"use client";

// Density toggle of the list toolbar (docs/design.md 8.3): comfortable or compact rows, from
// 768 px (cards below ignore it). The rows change at once (data-density on <html>, like the
// theme) and the cookie keeps the choice for the server's next render.
import { Rows3, Rows4 } from "lucide-react";
import * as React from "react";

import { setDensityAction } from "@/core/preferences/actions";
import { otherDensity, type Density } from "@/core/preferences/density";
import { Button } from "@/core/ui/button";
import { Tooltip } from "@/core/ui/tooltip";

export function DensityToggle({ initial, label }: { initial: Density; label: string }) {
  const [density, setDensity] = React.useState(initial);
  const compact = density === "compact";
  const Icon = compact ? Rows4 : Rows3;

  function toggle() {
    const next = otherDensity(density);
    setDensity(next);
    document.documentElement.dataset.density = next;
    const data = new FormData();
    data.set("density", next);
    void setDensityAction(data);
  }

  return (
    <Tooltip label={label}>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={label}
        aria-pressed={compact}
        onClick={toggle}
        className="hidden md:inline-flex"
      >
        <Icon aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}
