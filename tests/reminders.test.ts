import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS, isOverdue, nextReminderAfterCheckIn } from "../src/reminders";

describe("签到提醒", () => {
  it("按天提醒当天仍待处理，但跨北京时间日期才逾期", () => {
    const due = Date.parse("2026-09-18T00:00:00+08:00");
    expect(isOverdue(due, due, "calendar")).toBe(false);
    expect(isOverdue(due, due + DAY_MS - 1, "calendar")).toBe(false);
    expect(isOverdue(due, due + DAY_MS, "calendar")).toBe(true);
    expect(isOverdue(null, due, "calendar")).toBe(false);
  });
  it("按模式计算下次提醒", () => {
    const beijingNoon = Date.UTC(2026, 0, 1, 4);
    expect(nextReminderAfterCheckIn(beijingNoon, 7, "calendar")).toBe(Date.UTC(2026, 0, 7, 16));
    expect(nextReminderAfterCheckIn(1_000, 7, "elapsed")).toBe(1_000 + 7 * HOUR_MS);
    expect(nextReminderAfterCheckIn(1_000, null)).toBeNull();
  });

  it("到期或更早时间视为待处理", () => {
    expect(isOverdue(1_000, 1_000)).toBe(true);
    expect(isOverdue(999, 1_000)).toBe(true);
    expect(isOverdue(1_001, 1_000)).toBe(false);
  });
});
