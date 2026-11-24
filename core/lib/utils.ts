// Class-name merging for core/ui (shadcn/ui convention: `cn` from `@/core/lib/utils`).
// `text-cell` is our own font size (docs/design.md 7); without telling the merger, it would be
// taken for a colour and dropped next to `text-foreground`.
import { createCn } from "cn/config";

export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: ["cell"] }] } },
});
