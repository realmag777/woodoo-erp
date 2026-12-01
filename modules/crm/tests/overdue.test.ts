// "Vencida" on activities (user testing round 2, L05/L06): past due and not done.
import { describe, expect, it } from "vitest";

import { isOverdue } from "../ui/overdue";

const now = Date.parse("2026-12-01T10:00:00Z");

describe("overdue activities", () => {
  it("are those not done whose due instant has gone", () => {
    expect(isOverdue("2026-11-30T09:00:00Z", false, now)).toBe(true);
    expect(isOverdue(new Date("2026-12-01T09:59:00Z"), false, now)).toBe(true);
    expect(isOverdue("2026-11-30T09:00:00Z", true, now)).toBe(false);
    expect(isOverdue("2026-12-01T10:30:00Z", false, now)).toBe(false);
    expect(isOverdue(null, false, now)).toBe(false);
    expect(isOverdue("no es una fecha", false, now)).toBe(false);
  });
});
