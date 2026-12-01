// Whether an activity is past due (user testing round 2, L05/L06): not done and its due instant
// already gone. Plain function, shared by the activity's page, its list rows and their tests.

export function isOverdue(due: unknown, done: unknown, now: number = Date.now()): boolean {
  if (done === true) return false;
  const time =
    due instanceof Date ? due.getTime() : typeof due === "string" ? Date.parse(due) : Number.NaN;
  return Number.isFinite(time) && time < now;
}
