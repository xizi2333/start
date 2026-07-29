import { describe, expect, it } from "vitest";
import { DAY_MS, isOverdue, nextReminderAfterCheckIn } from "../src/reminders";

describe("签到提醒", () => {
  it("根据签到间隔计算下次提醒", () => {
    expect(nextReminderAfterCheckIn(1_000, 7)).toBe(1_000 + 7 * DAY_MS);
    expect(nextReminderAfterCheckIn(1_000, null)).toBeNull();
  });

  it("到期或更早时间视为待处理", () => {
    expect(isOverdue(1_000, 1_000)).toBe(true);
    expect(isOverdue(999, 1_000)).toBe(true);
    expect(isOverdue(1_001, 1_000)).toBe(false);
  });
});
