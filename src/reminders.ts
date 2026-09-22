import type { ReminderMode } from "./shared";

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000;

export function nextReminderAfterCheckIn(now: number, intervalDays: number | null, mode: ReminderMode = "elapsed"): number | null {
  if (!intervalDays || intervalDays < 1) return null;
  if (mode === "calendar") {
    const beijing = new Date(now + BEIJING_OFFSET_MS);
    return Date.UTC(beijing.getUTCFullYear(), beijing.getUTCMonth(), beijing.getUTCDate() + intervalDays) - BEIJING_OFFSET_MS;
  }
  return now + intervalDays * HOUR_MS;
}

export function isOverdue(nextReminderAt: number | null, now = Date.now(), mode: ReminderMode = "elapsed"): boolean {
  if (nextReminderAt !== null && mode === "calendar") return Math.floor((now + BEIJING_OFFSET_MS) / DAY_MS) > Math.floor((nextReminderAt + BEIJING_OFFSET_MS) / DAY_MS);
  return nextReminderAt !== null && nextReminderAt <= now;
}
