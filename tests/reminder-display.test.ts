import { describe, expect, it } from "vitest";
import { beijingToday, checkInTiming, renewalDate, subscriptionTiming } from "../src/reminder-display";
import type { Subscription } from "../src/shared";

const subscription = (expiresOn: string, extra = {}) => ({ expiresOn, remindBeforeDays: 7, isActive: true, ...extra } as Subscription);
const now = Date.parse("2026-09-18T12:00:00Z");
describe("提醒显示", () => {
  it("北京时间午夜切换日期，不依赖浏览器时区", () => {
    expect(beijingToday(Date.parse("2026-09-18T16:00:00Z"))).toBe("2026-09-19");
  });
  it("区分过期、今天到期、即将到期和停用，已发送邮件不隐藏到期状态", () => {
    expect(subscriptionTiming(subscription("2026-09-16", { lastNotifiedExpiryOn: "2026-09-16" }), now)).toMatchObject({ label: "已过期 2 天", due: true });
    expect(subscriptionTiming(subscription("2026-09-18"), now).label).toBe("今天到期");
    expect(subscriptionTiming(subscription("2026-09-21"), now)).toMatchObject({ label: "还有 3 天到期", tone: "warning" });
    expect(subscriptionTiming(subscription("2026-09-26"), now).due).toBe(false);
    expect(subscriptionTiming(subscription("2026-09-16", { isActive: false }), now).due).toBe(false);
  });
  it("续期处理月底、闰年，过期记录从今天起算", () => {
    expect(renewalDate("2027-01-31", 1, now)).toBe("2027-02-28");
    expect(renewalDate("2028-02-29", 12, now)).toBe("2029-02-28");
    expect(renewalDate("2026-09-01", 1, now)).toBe("2026-10-18");
  });
  it("签到按实际逾期时长显示分钟、小时和天", () => {
    expect(checkInTiming(now, now)).toBe("现在可以签到");
    expect(checkInTiming(now - 90 * 60000, now)).toContain("1 小时");
    expect(checkInTiming(now - 2 * 86400000, now)).toContain("2 天");
  });
});
