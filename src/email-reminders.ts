import type { ReminderSettings } from "./shared";

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1_000;
const RESEND_EMAIL_ENDPOINT = "https://api.resend.com/emails";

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
  | { status: "sent"; deliveryDate: string; reminderCount: number; messageId: string | null }
  | { status: "skipped"; reason: "storage-not-ready" | "recipient-not-configured" | "resend-not-configured" | "already-sent" | "no-overdue-reminders"; deliveryDate: string };

function configured(value: string | undefined): boolean {
  return Boolean(value?.trim());
}

export function validReminderEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (candidate.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) return null;
  return candidate;
}

export function reminderStorageMissing(caught: unknown): boolean {
  const message = caught instanceof Error ? caught.message : String(caught);
  return message.includes("no such table: reminder_settings") || message.includes("no such table: reminder_email_deliveries");
}

export async function loadReminderSettings(env: ReminderEmailEnv): Promise<ReminderSettings> {
  try {
    const row = await env.DB.prepare("SELECT admin_email FROM reminder_settings WHERE id = 1").first<DbRow>();
    return {
      adminEmail: row ? String(row.admin_email) : null,
      deliveryConfigured: configured(env.RESEND_API_KEY) && configured(env.RESEND_FROM_EMAIL),
      storageReady: true,
    };
  } catch (caught) {
    if (!reminderStorageMissing(caught)) throw caught;
    return {
      adminEmail: null,
      deliveryConfigured: configured(env.RESEND_API_KEY) && configured(env.RESEND_FROM_EMAIL),
      storageReady: false,
    };
  }
}

export async function saveReminderAdminEmail(env: ReminderEmailEnv, adminEmail: string, now = Date.now()): Promise<void> {
  await env.DB.prepare("INSERT INTO reminder_settings (id, admin_email, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET admin_email = excluded.admin_email, updated_at = excluded.updated_at")
    .bind(adminEmail, now).run();
}

export function beijingDateKey(timestamp: number): string {
  return new Date(timestamp + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]!);
}

export function buildReminderEmail(reminders: DueEmailReminder[], deliveryDate: string) {
  const subject = `个人导航：${reminders.length} 个站点仍待签到`;
  const htmlItems = reminders.map((reminder) => `<li style="margin:0 0 16px"><a href="${escapeHtml(reminder.url)}" style="color:#2f6fd6;font-size:16px;font-weight:700;text-decoration:none">${escapeHtml(reminder.title)}</a><div style="margin-top:4px;color:#66758d;font-size:13px;word-break:break-all">${escapeHtml(reminder.url)}</div></li>`).join("");
  const textItems = reminders.map((reminder, index) => `${index + 1}. ${reminder.title}\n${reminder.url}`).join("\n\n");
  return {
    subject,
    html: `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#26364f;line-height:1.6"><h1 style="margin:0 0 8px;font-size:22px">签到提醒</h1><p style="margin:0 0 20px;color:#66758d">${escapeHtml(deliveryDate)} 晚上 8 点仍有 ${reminders.length} 个站点待签到：</p><ol style="margin:0;padding-left:24px">${htmlItems}</ol><p style="margin:22px 0 0;color:#8793a5;font-size:12px">完成签到后，该站点会从后续提醒中移除，直到下一次到期。</p></div>`,
    text: `签到提醒\n\n${deliveryDate} 晚上 8 点仍有 ${reminders.length} 个站点待签到：\n\n${textItems}\n\n完成签到后，该站点会从后续提醒中移除，直到下一次到期。`,
  };
}

export async function sendScheduledReminderEmail(env: ReminderEmailEnv, scheduledTime: number, fetcher: Fetcher = fetch): Promise<ReminderEmailResult> {
  const deliveryDate = beijingDateKey(scheduledTime);
  const settings = await loadReminderSettings(env);
  if (!settings.storageReady) return { status: "skipped", reason: "storage-not-ready", deliveryDate };
  if (!settings.adminEmail) return { status: "skipped", reason: "recipient-not-configured", deliveryDate };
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
  if (!reminders.length) return { status: "skipped", reason: "no-overdue-reminders", deliveryDate };

  const content = buildReminderEmail(reminders, deliveryDate);
  const response = await fetcher(RESEND_EMAIL_ENDPOINT, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
      "idempotency-key": `navigation-check-in-${deliveryDate}`,
    },
    body: JSON.stringify({
      from: `个人导航 <${env.RESEND_FROM_EMAIL}>`,
      to: [settings.adminEmail],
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
  await env.DB.prepare("INSERT OR IGNORE INTO reminder_email_deliveries (delivery_date, sent_at, recipient, reminder_count, provider_message_id) VALUES (?, ?, ?, ?, ?)")
    .bind(deliveryDate, Date.now(), settings.adminEmail, reminders.length, messageId).run();
  return { status: "sent", deliveryDate, reminderCount: reminders.length, messageId };
}

