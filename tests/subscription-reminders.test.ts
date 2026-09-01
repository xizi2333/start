import { describe, expect, it } from "vitest";
import { isSubscriptionReminderDue, loadSubscriptions, subscriptionReminderDate } from "../src/subscription-reminders";

describe("订阅到期提醒", () => {
  it("按日期计算提前提醒日", () => {
    expect(subscriptionReminderDate("2026-09-03", 7)).toBe("2026-08-27");
    expect(subscriptionReminderDate("2026-03-01", 1)).toBe("2026-02-28");
  });

  it("达到提醒日后只对当前到期日提醒一次", () => {
    const subscription = { expiresOn: "2026-09-03", remindBeforeDays: 7, lastNotifiedExpiryOn: null };
    expect(isSubscriptionReminderDue(subscription, "2026-08-26")).toBe(false);
    expect(isSubscriptionReminderDue(subscription, "2026-08-27")).toBe(true);
    expect(isSubscriptionReminderDue(subscription, "2026-09-04")).toBe(true);
    expect(isSubscriptionReminderDue({ ...subscription, lastNotifiedExpiryOn: "2026-09-03" }, "2026-09-04")).toBe(false);
  });

  it("拒绝无效日期和提醒天数", () => {
    expect(subscriptionReminderDate("2026-02-30", 1)).toBeNull();
    expect(subscriptionReminderDate("2026-09-03", -1)).toBeNull();
    expect(isSubscriptionReminderDue({ expiresOn: "2026-09-03", remindBeforeDays: 7, lastNotifiedExpiryOn: null }, "bad-date")).toBe(false);
  });

  it("读取订阅列表并保留启用状态和发送标记", async () => {
    const database = {
      prepare() {
        return {
          all: async () => ({ results: [{ id: 3, name: "云盘会员", expires_on: "2026-12-31", remind_before_days: 30, url: "https://example.com/account", note: "年付", is_active: 0, last_notified_expiry_on: "2026-12-31" }] }),
        };
      },
    } as unknown as D1Database;
    const subscriptions = await loadSubscriptions({ DB: database });

    expect(subscriptions).toEqual([{
      id: 3,
      name: "云盘会员",
      expiresOn: "2026-12-31",
      remindBeforeDays: 30,
      url: "https://example.com/account",
      note: "年付",
      isActive: false,
      lastNotifiedExpiryOn: "2026-12-31",
    }]);
  });
});
