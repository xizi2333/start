import type { ReminderMode, Subscription } from "./shared";

export function beijingToday(now = Date.now()): string {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function subscriptionTiming(subscription: Subscription, now = Date.now()) {
  const days = Math.round((Date.parse(subscription.expiresOn) - Date.parse(beijingToday(now))) / 86400000);
  if (!subscription.isActive) return { label: "已停用", tone: "inactive", due: false };
  if (days < 0) return { label: `已过期 ${-days} 天`, tone: "expired", due: true };
  if (days === 0) return { label: "今天到期", tone: "warning", due: true };
  return { label: `还有 ${days} 天到期`, tone: days <= subscription.remindBeforeDays ? "warning" : "active", due: days <= subscription.remindBeforeDays };
}

export function checkInTiming(nextReminderAt: number, now = Date.now(), mode: ReminderMode = "elapsed"): string {
  if (mode === "calendar") {
    const days = Math.round((Date.parse(beijingToday(now)) - Date.parse(beijingToday(nextReminderAt))) / 86400000);
    if (days < 0) return "尚未到签到日期";
    return days === 0 ? "今天待签" : `待签到 · 已逾期 ${days} 天`;
  }
  const minutes = Math.floor((now - nextReminderAt) / 60000);
  if (minutes < 0) return "尚未到签到时间";
  if (minutes < 60) return minutes ? `待签到 · 已逾期 ${minutes} 分钟` : "现在可以签到";
  if (minutes < 1440) return `待签到 · 已逾期 ${Math.floor(minutes / 60)} 小时`;
  return `待签到 · 已逾期 ${Math.floor(minutes / 1440)} 天`;
}

export function renewalDate(expiresOn: string, months: number, now = Date.now()): string {
  const base = expiresOn > beijingToday(now) ? expiresOn : beijingToday(now);
  const [year, month, day] = base.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return first.toISOString().slice(0, 10);
}
