// "Vencida" on an activity's row (slot `list.crm.activity.columns`, user testing round 2 L05/L06):
// in the list of all activities (a column on the desktop, under the card on the phone) and in the
// Activities tabs of contacts and deals, so overdue work stands out for the whole team, not only
// in "My activities".
import { StatusBadge } from "@/core/ui/status-badge";
import { viewContext } from "@/core/views/format";
import type { ListColumnSlotProps } from "@/core/views/module-page";

import { isOverdue } from "./overdue";

export default async function ActivityOverdue({ header, record }: ListColumnSlotProps) {
  const { t } = await viewContext();
  if (header) return <span className="sr-only">{t("crm.activity.overdueColumn")}</span>;
  if (!record || !isOverdue(record.values.due_at, record.values.done)) return null;
  return <StatusBadge tone="overdue">{t("crm.activity.overdue")}</StatusBadge>;
}
