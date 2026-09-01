import type { Subscription } from "./shared";

type DbRow = Record<string, unknown>;

export interface SubscriptionReminderEnv {
  DB: D1Database;
}

export type DueSubscriptionReminder = Pick<Subscription, "id" | "name" | "expiresOn" | "remindBeforeDays" | "url" | "note">;

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseDateKey(value: unknown): Date | null {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

function formatDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function subscriptionReminderDate(expiresOn: string, remindBeforeDays: number): string | null {
  const expiry = parseDateKey(expiresOn);
  if (!expiry || !Number.isInteger(remindBeforeDays) || remindBeforeDays < 0) return null;
  expiry.setUTCDate(expiry.getUTCDate() - remindBeforeDays);
  return formatDateKey(expiry);
}

export function isSubscriptionReminderDue(
  subscription: Pick<Subscription, "expiresOn" | "remindBeforeDays" | "lastNotifiedExpiryOn">,
  currentDate: string,
): boolean {
  if (!parseDateKey(currentDate) || subscription.lastNotifiedExpiryOn === subscription.expiresOn) return false;
  const reminderDate = subscriptionReminderDate(subscription.expiresOn, subscription.remindBeforeDays);
  return reminderDate !== null && reminderDate <= currentDate;
}

function textValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function urlValue(value: unknown): string | null {
  const candidate = textValue(value);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function subscriptionFromRow(row: DbRow): Subscription | null {
  const id = Number(row.id);
  const name = textValue(row.name);
  const expiresOn = textValue(row.expires_on);
  const remindBeforeDays = Number(row.remind_before_days);
  if (!Number.isInteger(id) || id < 1 || !name || !expiresOn || !parseDateKey(expiresOn)) return null;
  if (!Number.isInteger(remindBeforeDays) || remindBeforeDays < 0) return null;
  return {
    id,
    name,
    expiresOn,
    remindBeforeDays,
    url: urlValue(row.url),
    note: textValue(row.note),
    isActive: row.is_active === undefined ? true : Number(row.is_active) === 1,
    lastNotifiedExpiryOn: textValue(row.last_notified_expiry_on),
  };
}

export function subscriptionStorageMissing(caught: unknown): boolean {
  const message = caught instanceof Error ? caught.message : String(caught);
  return message.includes("no such table: subscriptions");
}

export async function loadDueSubscriptionReminders(
  env: SubscriptionReminderEnv,
  currentDate: string,
): Promise<DueSubscriptionReminder[]> {
  if (!parseDateKey(currentDate)) return [];
  try {
    const result = await env.DB.prepare("SELECT id, name, expires_on, remind_before_days, url, note, last_notified_expiry_on FROM subscriptions WHERE is_active = 1 ORDER BY expires_on, id").all<DbRow>();
    return result.results
      .map(subscriptionFromRow)
      .filter((subscription): subscription is Subscription => Boolean(subscription))
      .filter((subscription) => subscription.isActive && isSubscriptionReminderDue(subscription, currentDate))
      .map(({ isActive: _isActive, lastNotifiedExpiryOn: _lastNotifiedExpiryOn, ...subscription }) => subscription);
  } catch (caught) {
    if (subscriptionStorageMissing(caught)) return [];
    throw caught;
  }
}

export async function loadSubscriptions(env: SubscriptionReminderEnv): Promise<Subscription[]> {
  const result = await env.DB.prepare("SELECT id, name, expires_on, remind_before_days, url, note, is_active, last_notified_expiry_on FROM subscriptions ORDER BY is_active DESC, expires_on, id").all<DbRow>();
  return result.results
    .map(subscriptionFromRow)
    .filter((subscription): subscription is Subscription => Boolean(subscription));
}

export function buildSubscriptionReminderUpdates(
  env: SubscriptionReminderEnv,
  reminders: DueSubscriptionReminder[],
  now = Date.now(),
): D1PreparedStatement[] {
  return reminders.map((reminder) => env.DB.prepare("UPDATE subscriptions SET last_notified_expiry_on = ?, updated_at = ? WHERE id = ? AND expires_on = ? AND is_active = 1")
    .bind(reminder.expiresOn, now, reminder.id, reminder.expiresOn));
}
