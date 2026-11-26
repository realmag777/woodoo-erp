// "My activities" groups (SPEC: activities assigned to me): overdue (not done, due before now),
// today (not done, due later today in the company's time zone), upcoming (not done, after today)
// and done. Plain module, shared by the page and its tests.
import { isoToLocalDateTime } from "@/core/fields/dates";

export const activityGroups = ["overdue", "today", "upcoming", "done"] as const;
export type ActivityGroup = (typeof activityGroups)[number];

export function activityGroup(
  activity: { readonly due: string; readonly done: boolean },
  now: Date,
  timeZone: string,
): ActivityGroup {
  if (activity.done) return "done";
  const due = new Date(activity.due);
  if (due.getTime() < now.getTime()) return "overdue";
  const day = (instant: Date) => isoToLocalDateTime(instant.toISOString(), timeZone).slice(0, 10);
  return day(due) === day(now) ? "today" : "upcoming";
}

/** Activities by group, each in the order given (the caller sorts by due date). */
export function groupActivities<T extends { readonly due: string; readonly done: boolean }>(
  activities: readonly T[],
  now: Date,
  timeZone: string,
): Record<ActivityGroup, T[]> {
  const groups: Record<ActivityGroup, T[]> = { overdue: [], today: [], upcoming: [], done: [] };
  for (const activity of activities) groups[activityGroup(activity, now, timeZone)].push(activity);
  return groups;
}
