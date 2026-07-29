export const DAY_MS = 86_400_000;

export function nextReminderAfterCheckIn(now: number, intervalDays: number | null): number | null {
  if (!intervalDays || intervalDays < 1) return null;
  return now + intervalDays * DAY_MS;
}

export function isOverdue(nextReminderAt: number | null, now = Date.now()): boolean {
  return nextReminderAt !== null && nextReminderAt <= now;
}
