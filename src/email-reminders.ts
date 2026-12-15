import type { ReminderSettings } from "./shared";
import { buildSubscriptionReminderUpdates, loadDueSubscriptionReminders, type DueSubscriptionReminder } from "./subscription-reminders";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000;
export const RESEND_EMAIL_ENDPOINT = "https://api.resend.com/emails";

export interface ReminderEmailEnv {
  DB: D1Database;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

export interface DueEmailReminder {
  id: number;
  title: string;
  url: string;
  nextReminderAt: number;
}

type DbRow = Record<string, unknown>;
type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type ReminderEmailResult =
  | { status: "sent"; deliveryDate: string; reminderCount: number; subscriptionReminderCount: number; messageId: string | null }
  | { status: "skipped"; reason: "storage-not-ready" | "recipient-not-configured" | "resend-not-configured" | "already-sent" | "no-overdue-reminders"; deliveryDate: string };

function configured(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

export function validReminderEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (candidate.length > 254 || !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(candidate)) return null;
  return candidate;
}

export function reminderStorageMissing(caught: unknown): boolean {
  const message = caught instanceof Error ? caught.message : String(caught);
  return message.includes("no such table: reminder_settings") || message.includes("no such table: reminder_email_deliveries");
}

export async function loadReminderSettings(env: ReminderEmailEnv): Promise<ReminderSettings> {
  try {
    const row = await env.DB.prepare("SELECT admin_email FROM reminder_settings WHERE id = 1").first<DbRow>();
    const delivery = await env.DB.prepare("SELECT sent_at, reminder_count FROM reminder_email_deliveries ORDER BY sent_at DESC LIMIT 1").first<DbRow>();
    // Existing single addresses are already valid one-line lists.
    const adminEmails = row ? String(row.admin_email).split("\n").filter(Boolean) : [];
    return {
      adminEmail: adminEmails[0] ?? null,
      adminEmails,
      deliveryConfigured: configured(env.RESEND_API_KEY) && configured(env.RESEND_FROM_EMAIL),
      storageReady: true,
      lastDelivery: delivery ? { sentAt: Number(delivery.sent_at), reminderCount: Number(delivery.reminder_count) } : null,
    };
  } catch (caught) {
    if (!reminderStorageMissing(caught)) throw caught;
    return {
      adminEmail: null,
      adminEmails: [],
      deliveryConfigured: configured(env.RESEND_API_KEY) && configured(env.RESEND_FROM_EMAIL),
      storageReady: false,
    };
  }
}

export async function saveReminderAdminEmails(env: ReminderEmailEnv, adminEmails: string[], now = Date.now()): Promise<void> {
  await env.DB.prepare("INSERT INTO reminder_settings (id, admin_email, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET admin_email = excluded.admin_email, updated_at = excluded.updated_at")
    .bind(adminEmails.join("\n"), now).run();
}

export function beijingDateKey(timestamp: number): string {
  return new Date(timestamp + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]!);
}

function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function subscriptionHtmlItem(reminder: DueSubscriptionReminder): string {
  const url = safeHttpUrl(reminder.url);
  const note = reminder.note ? `<div style="margin-top:4px;color:#66758d;font-size:13px">备注：${escapeHtml(reminder.note)}</div>` : "";
  const link = url ? `<div style="margin-top:4px"><a href="${escapeHtml(url)}" style="color:#2f6fd6;font-size:13px;text-decoration:none">打开订阅页面 ↗</a></div>` : "";
  return `<li style="margin:0 0 16px"><strong style="color:#26364f;font-size:16px">${escapeHtml(reminder.name)}</strong><div style="margin-top:4px;color:#66758d;font-size:13px">到期日期：${escapeHtml(reminder.expiresOn)}（提前 ${reminder.remindBeforeDays} 天提醒）</div>${note}${link}</li>`;
}

function subscriptionTextItem(reminder: DueSubscriptionReminder, index: number): string {
  const details = [`${index + 1}. ${reminder.name}`, `到期日期：${reminder.expiresOn}（提前 ${reminder.remindBeforeDays} 天提醒）`];
  if (reminder.note) details.push(`备注：${reminder.note}`);
  if (reminder.url) details.push(reminder.url);
  return details.join("\n");
}

export function buildReminderEmail(reminders: DueEmailReminder[], deliveryDate: string, subscriptionReminders: DueSubscriptionReminder[] = []) {
  const hasSubscriptions = subscriptionReminders.length > 0;
  const subject = !hasSubscriptions
    ? `个人导航：${reminders.length} 个站点仍待签到`
    : reminders.length
      ? `个人导航：${reminders.length} 个站点待签到，${subscriptionReminders.length} 个订阅到期提醒`
      : `个人导航：${subscriptionReminders.length} 个订阅到期提醒`;
  const htmlItems = reminders.map((reminder) => `<li style="margin:0 0 16px"><a href="${escapeHtml(reminder.url)}" style="color:#2f6fd6;font-size:16px;font-weight:700;text-decoration:none">${escapeHtml(reminder.title)}</a><div style="margin-top:4px;color:#66758d;font-size:13px;word-break:break-all">${escapeHtml(reminder.url)}</div></li>`).join("");
  const textItems = reminders.map((reminder, index) => `${index + 1}. ${reminder.title}\n${reminder.url}`).join("\n\n");
  if (!hasSubscriptions) {
    return {
      subject,
      html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#26364f;line-height:1.6"><h1 style="margin:0 0 8px;font-size:22px">签到提醒</h1><p style="margin:0 0 20px;color:#66758d">${escapeHtml(deliveryDate)} 20:00 仍有 ${reminders.length} 个站点待签到：</p><ol style="margin:0;padding-left:24px">${htmlItems}</ol></div>`,
      text: `签到提醒\n\n${deliveryDate} 20:00 仍有 ${reminders.length} 个站点待签到：\n\n${textItems}`,
    };
  }
  const total = reminders.length + subscriptionReminders.length;
  const htmlEntries = reminders.length ? `<h2 style="margin:0 0 8px;font-size:17px">签到项目</h2><ol style="margin:0 0 20px;padding-left:24px">${htmlItems}</ol>` : "";
  const htmlSubscriptions = `<h2 style="margin:0 0 8px;font-size:17px">订阅到期</h2><ol style="margin:0;padding-left:24px">${subscriptionReminders.map(subscriptionHtmlItem).join("")}</ol>`;
  const textSubscriptions = subscriptionReminders.map(subscriptionTextItem).join("\n\n");
  return {
    subject,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#26364f;line-height:1.6"><h1 style="margin:0 0 8px;font-size:22px">个人提醒</h1><p style="margin:0 0 20px;color:#66758d">${escapeHtml(deliveryDate)} 20:00 有 ${total} 项提醒：</p>${htmlEntries}${htmlSubscriptions}</div>`,
    text: `个人提醒\n\n${deliveryDate} 20:00 有 ${total} 项提醒：\n\n${reminders.length ? `签到项目\n${textItems}\n\n` : ""}订阅到期\n${textSubscriptions}`,
  };
}

export async function sendScheduledReminderEmail(env: ReminderEmailEnv, scheduledTime: number, fetcher: Fetcher = fetch): Promise<ReminderEmailResult> {
  const deliveryDate = beijingDateKey(scheduledTime);
  const settings = await loadReminderSettings(env);
  if (!settings.storageReady) return { status: "skipped", reason: "storage-not-ready", deliveryDate };
  if (!settings.adminEmails.length) return { status: "skipped", reason: "recipient-not-configured", deliveryDate };
  if (!configured(env.RESEND_API_KEY) || !configured(env.RESEND_FROM_EMAIL)) return { status: "skipped", reason: "resend-not-configured", deliveryDate };

  try {
    const previous = await env.DB.prepare("SELECT delivery_date FROM reminder_email_deliveries WHERE delivery_date = ?").bind(deliveryDate).first<DbRow>();
    if (previous) return { status: "skipped", reason: "already-sent", deliveryDate };
  } catch (caught) {
    if (reminderStorageMissing(caught)) return { status: "skipped", reason: "storage-not-ready", deliveryDate };
    throw caught;
  }

  const result = await env.DB.prepare("SELECT id, title, url, next_reminder_at FROM entries WHERE next_reminder_at IS NOT NULL AND next_reminder_at <= ? ORDER BY next_reminder_at, id")
    .bind(scheduledTime).all<DbRow>();
  const reminders: DueEmailReminder[] = result.results.map((row) => ({
    id: Number(row.id),
    title: String(row.title),
    url: String(row.url),
    nextReminderAt: Number(row.next_reminder_at),
  }));
  const subscriptionReminders = await loadDueSubscriptionReminders(env, deliveryDate);
  if (!reminders.length && !subscriptionReminders.length) return { status: "skipped", reason: "no-overdue-reminders", deliveryDate };

  const content = buildReminderEmail(reminders, deliveryDate, subscriptionReminders);
  const response = await fetcher(RESEND_EMAIL_ENDPOINT, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
      "idempotency-key": `navigation-check-in-${deliveryDate}`,
    },
    body: JSON.stringify({
      from: `个人导航 <${env.RESEND_FROM_EMAIL}>`,
      to: settings.adminEmails,
      subject: content.subject,
      html: content.html,
      text: content.text,
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Resend request failed (${response.status}): ${detail}`);
  }
  const responseData = await response.json().catch(() => ({})) as Record<string, unknown>;
  const messageId = typeof responseData.id === "string" ? responseData.id : null;
  const sentAt = Date.now();
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO reminder_email_deliveries (delivery_date, sent_at, recipient, reminder_count, provider_message_id) VALUES (?, ?, ?, ?, ?)")
      .bind(deliveryDate, sentAt, settings.adminEmails.join("\n"), reminders.length + subscriptionReminders.length, messageId),
    ...buildSubscriptionReminderUpdates(env, subscriptionReminders, sentAt),
  ]);
  return { status: "sent", deliveryDate, reminderCount: reminders.length + subscriptionReminders.length, subscriptionReminderCount: subscriptionReminders.length, messageId };
}
