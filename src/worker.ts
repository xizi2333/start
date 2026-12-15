import { clearLoginAttempts, createSession, hasActiveSession, loginRateLimited, recordFailedLogin, revokeSession, validAdminPassword, type AuthConfig } from "./auth";
import { loadReminderSettings, reminderStorageMissing, saveReminderRecipients, sendReminderMessages, sendScheduledReminderEmail, validReminderEmail } from "./email-reminders";
import { isOverdue, nextReminderAfterCheckIn } from "./reminders";
import { loadSubscriptions, subscriptionReminderDate, subscriptionStorageMissing } from "./subscription-reminders";
import { textdiskAdmin, textdiskShare } from "./textdisk";
import { feedbackInbox, reviewFeedback, submitFeedback } from "./feedback";
import { backup } from "./bookmarks";
import { navigationRevision, receiveTransfer } from "./bookmark-storage";
import { imageAdmin, imagePage, imageShare, type ImageBucket } from "./image-library";
import { cacheEntryIcon, siteIconAdmin, siteIconFile } from "./site-icons";
import type { Category, Entry, EntryChanges, NavigationPayload, Reminder, ReminderMode, Subcategory, SubscriptionListPayload, Visibility } from "./shared";
import { ALL_REMINDER_EMAIL_TYPES, MAX_REMINDER_EMAILS, type ReminderRecipient } from "./shared";
import { normalizeTags, storedTags } from "./tags";
import { assistantAvailable, chatWithAssistant, type AssistantEnv } from "./assistant";
import { cleanupTransfers, transferAdmin, transferPage, transferShare, type TransferEnv } from "./file-transfer";
import { runVpsStock, VPS_STOCK_CRON, vpsStockAdmin } from "./vps-stock";

export interface Env extends AuthConfig, AssistantEnv, TransferEnv {
  IMAGES_BUCKET?: ImageBucket;
  DB: D1Database;
  ASSETS: Fetcher;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
}

type DbRow = Record<string, unknown>;
type AdminUser = { id: number; username: string };

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), { ...init, headers: { ...JSON_HEADERS, ...(init.headers ?? {}) } });
}

function error(message: string, status: number): Response {
  return json({ error: message }, { status });
}

function numberValue(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function categoryFromRow(row: DbRow): Category {
  return { id: Number(row.id), name: String(row.name), sortOrder: Number(row.sort_order), visibility: row.visibility as Visibility };
}

function subcategoryFromRow(row: DbRow): Subcategory {
  return { id: Number(row.id), categoryId: Number(row.category_id), name: String(row.name), sortOrder: Number(row.sort_order) };
}

function entryFromRow(row: DbRow): Entry {
  const privateNote = row.private_note === undefined
    ? {}
    : { privateNote: row.private_note === null ? null : String(row.private_note) };
  return {
    id: Number(row.id),
    categoryId: Number(row.category_id),
    subcategory: row.subcategory === null ? null : String(row.subcategory),
    title: String(row.title), url: String(row.url), icon: String(row.icon),
    note: row.note === null || row.note === undefined ? null : String(row.note),
    ...privateNote,
    ...(row.tags === undefined ? {} : { tags: storedTags(row.tags) }),
    visibility: row.visibility as Visibility, sortOrder: Number(row.sort_order),
    reminderIntervalDays: numberValue(row.reminder_interval_days),
    reminderMode: row.reminder_mode === "elapsed" ? "elapsed" : "calendar",
    nextReminderAt: numberValue(row.next_reminder_at), lastCheckedAt: numberValue(row.last_checked_at),
  };
}

async function body(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const value = await request.json();
    return typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
  } catch { return null; }
}

function text(value: unknown, limit = 200): string | null {
  return typeof value === "string" && value.trim().length <= limit ? value.trim() : null;
}

function visibility(value: unknown): Visibility | null {
  return value === "public" || value === "private" ? value : null;
}

function reminderMode(value: unknown): ReminderMode | null {
  return value === "calendar" || value === "elapsed" ? value : null;
}

function integer(value: unknown, min: number, max: number, nullable = false): number | null | undefined {
  if (nullable && (value === null || value === "" || value === undefined)) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function validUrl(value: unknown): string | null {
  const candidate = text(value, 2_000);
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch { return null; }
}

function active(value: unknown): boolean | null {
  if (value === undefined) return true;
  if (value === true || value === 1 || value === "1" || value === "true") return true;
  if (value === false || value === 0 || value === "0" || value === "false") return false;
  return null;
}

function subscriptionValues(payload: Record<string, unknown>) {
  const name = text(payload.name, 120);
  const expiresOn = text(payload.expiresOn, 10);
  const remindBeforeDays = integer(payload.remindBeforeDays, 0, 3660);
  const rawUrl = payload.url;
  const url = rawUrl === null || rawUrl === undefined || rawUrl === "" ? null : validUrl(rawUrl);
  const rawNote = payload.note;
  const note = rawNote === null || rawNote === undefined || rawNote === "" ? null : text(rawNote, 500);
  const isActive = active(payload.isActive);
  if (!name || !expiresOn || subscriptionReminderDate(expiresOn, 0) !== expiresOn || typeof remindBeforeDays !== "number" || typeof isActive !== "boolean"
    || (rawUrl !== null && rawUrl !== undefined && rawUrl !== "" && !url)
    || (rawNote !== null && rawNote !== undefined && rawNote !== "" && !note)) return null;
  return { name, expiresOn, remindBeforeDays, url, note, isActive };
}

export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return Boolean(origin) && origin === new URL(request.url).origin;
}

function assertSameOrigin(request: Request): Response | null {
  return sameOrigin(request) ? null : error("请求来源无效。", 403);
}

async function requireAdmin(request: Request, env: Env): Promise<AdminUser | Response> {
  return await hasActiveSession(request, env) ? { id: 0, username: "管理员" } : error("需要管理员登录。", 401);
}

function password(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function allNavigation(env: Env, onlyPublic: boolean): Promise<NavigationPayload> {
  const categorySql = onlyPublic
    ? "SELECT id, name, sort_order, visibility FROM categories WHERE visibility = 'public' ORDER BY sort_order, id"
    : "SELECT id, name, sort_order, visibility FROM categories ORDER BY sort_order, id";
  const entrySql = onlyPublic
    ? "SELECT e.id, e.category_id, e.subcategory, e.title, e.url, e.icon, e.tags, e.visibility, e.sort_order, e.reminder_interval_days, e.reminder_mode, e.next_reminder_at, e.last_checked_at FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.visibility = 'public' AND c.visibility = 'public' AND e.subcategory IS NOT NULL AND TRIM(e.subcategory) <> '' ORDER BY e.category_id, e.sort_order, e.id"
    : "SELECT id, category_id, subcategory, title, url, icon, note, private_note, tags, visibility, sort_order, reminder_interval_days, reminder_mode, next_reminder_at, last_checked_at FROM entries ORDER BY category_id, sort_order, id";
  const subcategorySql = onlyPublic
    ? "SELECT s.id, s.category_id, s.name, s.sort_order FROM subcategories s JOIN categories c ON c.id = s.category_id JOIN entries e ON e.category_id = s.category_id AND e.subcategory = s.name WHERE c.visibility = 'public' AND e.visibility = 'public' GROUP BY s.id, s.category_id, s.name, s.sort_order ORDER BY s.category_id, s.sort_order, s.id"
    : "SELECT id, category_id, name, sort_order FROM subcategories ORDER BY category_id, sort_order, id";
  const [categories, subcategories, entries] = await Promise.all([
    env.DB.prepare(categorySql).all<DbRow>(), env.DB.prepare(subcategorySql).all<DbRow>(), env.DB.prepare(entrySql).all<DbRow>(),
  ]);
  return { categories: categories.results.map(categoryFromRow), subcategories: subcategories.results.map(subcategoryFromRow), entries: entries.results.map(entryFromRow) };
}

async function saveCategory(env: Env, payload: Record<string, unknown>, id?: number): Promise<Response> {
  const name = text(payload.name, 80); const state = visibility(payload.visibility);
  if (!name || !state) return error("分类名称或可见性无效。", 400);
  const now = Date.now();
  try {
    if (id) {
      await env.DB.prepare("UPDATE categories SET name = ?, visibility = ?, updated_at = ? WHERE id = ?").bind(name, state, now, id).run();
      return json({ ok: true });
    }
    const max = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max FROM categories").first<DbRow>();
    const result = await env.DB.prepare("INSERT INTO categories (name, sort_order, visibility, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(name, Number(max?.max ?? 0) + 1, state, now, now).run();
    return json({ id: result.meta.last_row_id }, { status: 201 });
  } catch { return error("分类名称已存在或无法保存。", 409); }
}

function entryValues(payload: Record<string, unknown>) {
  const categoryId = integer(payload.categoryId, 1, Number.MAX_SAFE_INTEGER);
  const title = text(payload.title, 120); const url = validUrl(payload.url);
  const icon = payload.icon === null || payload.icon === "" ? "" : text(payload.icon, 2000);
  const note = payload.note === null || payload.note === "" ? null : text(payload.note, 500);
  const privateNote = payload.privateNote === null || payload.privateNote === "" ? null : text(payload.privateNote, 500);
  const subcategory = payload.subcategory === null || payload.subcategory === "" ? null : text(payload.subcategory, 80);
  const tags = payload.tags === undefined ? undefined : normalizeTags(payload.tags);
  if (tags === null) return null;
  const state = visibility(payload.visibility); const interval = integer(payload.reminderIntervalDays, 1, 3660, true); const mode = reminderMode(payload.reminderMode ?? "calendar");
  if (!categoryId || !title || !url || icon === null || !state || interval === undefined || !mode || (payload.note && !note) || (payload.privateNote && !privateNote) || (payload.subcategory && !subcategory)) return null;
  return { categoryId, title, url, icon, note, privateNote, tags, subcategory, state, interval, mode };
}

async function ensureSubcategory(env: Env, categoryId: number, name: string | null, now: number) {
  if (!name) return;
  await env.DB.prepare("INSERT OR IGNORE INTO subcategories (category_id, name, sort_order, created_at, updated_at) VALUES (?, ?, COALESCE((SELECT MAX(sort_order) + 1 FROM subcategories WHERE category_id = ?), 1), ?, ?)")
    .bind(categoryId, name, categoryId, now, now).run();
}

async function saveSubcategory(env: Env, payload: Record<string, unknown>, id?: number): Promise<Response> {
  const categoryId = integer(payload.categoryId, 1, Number.MAX_SAFE_INTEGER);
  const name = text(payload.name, 80);
  if (!categoryId || !name) return error("子分类信息无效。", 400);
  const now = Date.now();
  try {
    if (id) {
      const existing = await env.DB.prepare("SELECT category_id, name FROM subcategories WHERE id = ?").bind(id).first<DbRow>();
      if (!existing) return error("子分类不存在。", 404);
      const existingCategoryId = Number(existing.category_id);
      if (existingCategoryId !== categoryId) return error("不能修改子分类所属分类。", 400);
      const oldName = String(existing.name);
      if (oldName === name) return json({ ok: true });
      await env.DB.batch([
        env.DB.prepare("UPDATE subcategories SET name = ?, updated_at = ? WHERE id = ?").bind(name, now, id),
        env.DB.prepare("UPDATE entries SET subcategory = ?, updated_at = ? WHERE category_id = ? AND subcategory = ?").bind(name, now, categoryId, oldName),
      ]);
      return json({ ok: true });
    }
    const max = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max FROM subcategories WHERE category_id = ?").bind(categoryId).first<DbRow>();
    const result = await env.DB.prepare("INSERT INTO subcategories (category_id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(categoryId, name, Number(max?.max ?? 0) + 1, now, now).run();
    return json({ id: result.meta.last_row_id }, { status: 201 });
  } catch { return error("子分类已存在或无法保存。", 409); }
}

async function savedEntryChanges(env: Env, ids: number[]): Promise<EntryChanges> {
  const rows = await env.DB.prepare(`SELECT e.*, s.id AS subcategory_id, s.sort_order AS subcategory_sort_order FROM entries e LEFT JOIN subcategories s ON s.category_id = e.category_id AND s.name = e.subcategory WHERE e.id IN (${ids.map(() => "?").join(",")}) ORDER BY e.category_id, e.sort_order, e.id`)
    .bind(...ids).all<DbRow>();
  const subcategories = new Map<number, Subcategory>();
  for (const row of rows.results) {
    if (row.subcategory_id !== null && row.subcategory_id !== undefined) {
      const id = Number(row.subcategory_id);
      subcategories.set(id, { id, categoryId: Number(row.category_id), name: String(row.subcategory), sortOrder: Number(row.subcategory_sort_order) });
    }
  }
  return { entries: rows.results.map(entryFromRow), subcategories: [...subcategories.values()] };
}

async function saveEntry(env: Env, payload: Record<string, unknown>, id?: number, ctx?: ExecutionContext): Promise<Response> {
  const value = entryValues(payload); if (!value) return error("站点信息无效。", 400);
  const now = Date.now();
  const next = value.interval ? now : null;
  await ensureSubcategory(env, value.categoryId, value.subcategory, now);
  if (id) {
    await env.DB.prepare("UPDATE entries SET sort_order = CASE WHEN category_id <> ? OR subcategory IS NOT ? THEN (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM entries WHERE category_id = ?) ELSE sort_order END, category_id = ?, subcategory = ?, title = ?, url = ?, icon = ?, note = CASE WHEN ? THEN note ELSE ? END, private_note = ?, tags = COALESCE(?, tags), visibility = ?, reminder_interval_days = ?, reminder_mode = ?, next_reminder_at = CASE WHEN reminder_interval_days IS ? AND reminder_mode IS ? THEN next_reminder_at ELSE ? END, updated_at = ? WHERE id = ?")
      .bind(value.categoryId, value.subcategory, value.categoryId, value.categoryId, value.subcategory, value.title, value.url, value.icon, payload.note === undefined ? 1 : 0, value.note, value.privateNote, value.tags === undefined ? null : JSON.stringify(value.tags), value.state, value.interval, value.mode, value.interval, value.mode, next, now, id).run();
    return json({ ok: true, ...await savedEntryChanges(env, [id]) });
  }
  const max = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max FROM entries WHERE category_id = ?").bind(value.categoryId).first<DbRow>();
  const result = await env.DB.prepare("INSERT INTO entries (category_id, subcategory, title, url, icon, note, private_note, tags, visibility, sort_order, reminder_interval_days, reminder_mode, next_reminder_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(value.categoryId, value.subcategory, value.title, value.url, value.icon, value.note, value.privateNote, JSON.stringify(value.tags ?? []), value.state, Number(max?.max ?? 0) + 1, value.interval, value.mode, next, now, now).run();
  const entryId = Number(result.meta.last_row_id);
  const changes = await savedEntryChanges(env, [entryId]);
  if (!value.icon && env.IMAGES_BUCKET && ctx?.waitUntil) {
    ctx.waitUntil(cacheEntryIcon(env,entryId,value.url).catch(()=>{ console.warn("Automatic site icon save failed; entry was retained."); }));
  }
  return json({ id: entryId, ...changes }, { status: 201 });
}

async function saveSubscription(env: Env, payload: Record<string, unknown>, id?: number): Promise<Response> {
  const value = subscriptionValues(payload);
  if (!value) return error("订阅信息无效。", 400);
  const now = Date.now();
  try {
    if (id) {
      const existing = await env.DB.prepare("SELECT id FROM subscriptions WHERE id = ?").bind(id).first<DbRow>();
      if (!existing) return error("订阅不存在。", 404);
      await env.DB.prepare("UPDATE subscriptions SET name = ?, expires_on = ?, remind_before_days = ?, url = ?, note = ?, is_active = ?, updated_at = ? WHERE id = ?")
        .bind(value.name, value.expiresOn, value.remindBeforeDays, value.url, value.note, value.isActive ? 1 : 0, now, id).run();
      return json({ ok: true });
    }
    const result = await env.DB.prepare("INSERT INTO subscriptions (name, expires_on, remind_before_days, url, note, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(value.name, value.expiresOn, value.remindBeforeDays, value.url, value.note, value.isActive ? 1 : 0, now, now).run();
    return json({ id: result.meta.last_row_id }, { status: 201 });
  } catch (caught) {
    if (subscriptionStorageMissing(caught)) return error("订阅提醒尚未初始化，请先执行数据库迁移 0008_subscriptions.sql。", 503);
    return error("订阅信息无法保存。", 409);
  }
}

function orderedIds(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.map((item) => integer(item, 1, Number.MAX_SAFE_INTEGER));
  if (ids.some((id) => typeof id !== "number")) return null;
  const normalized = ids as number[];
  return new Set(normalized).size === normalized.length ? normalized : null;
}

export async function deleteSubcategory(env: Env, id: number): Promise<Response> {
  const result = await env.DB.prepare("DELETE FROM subcategories WHERE id = ? AND NOT EXISTS (SELECT 1 FROM entries WHERE entries.category_id = subcategories.category_id AND subcategories.name = entries.subcategory)").bind(id).run();
  if (!result.meta.changes) {
    const existing = await env.DB.prepare("SELECT id FROM subcategories WHERE id = ?").bind(id).first<DbRow>();
    return existing ? error("请先移动或删除该子分类下的站点。", 409) : error("子分类不存在。", 404);
  }
  return json({ ok: true });
}

export async function saveOrder(env: Env, table: "categories" | "entries" | "subcategories", ids: number[], categoryId?: number): Promise<Response> {
  const query = table !== "categories"
    ? env.DB.prepare(`SELECT id FROM ${table} WHERE category_id = ? ORDER BY sort_order, id`).bind(categoryId)
    : env.DB.prepare("SELECT id FROM categories ORDER BY sort_order, id");
  const current = await query.all<DbRow>();
  const existing = current.results.map((row) => Number(row.id));
  if (ids.length !== existing.length || ids.some((id) => !existing.includes(id))) return error("排序项目不匹配。", 400);
  await env.DB.batch(ids.map((id, index) => env.DB.prepare(`UPDATE ${table} SET sort_order = ? WHERE id = ?`).bind(index + 1, id)));
  return json({ ok: true });
}

export async function batchEntries(env: Env, payload: Record<string, unknown>): Promise<Response> {
  const ids = orderedIds(payload.ids);
  if (!ids?.length || ids.length > 50) return error("每次请选择 1 至 50 个不同站点。", 400);
  const placeholders = ids.map(() => "?").join(",");
  const existing = await env.DB.prepare(`SELECT id FROM entries WHERE id IN (${placeholders})`).bind(...ids).all<DbRow>();
  if (existing.results.length !== ids.length) return error("部分站点已不存在，请刷新后重试。", 409);
  const now = Date.now();
  if (payload.action === "visibility") {
    const value = visibility(payload.visibility);
    if (!value) return error("可见性无效。", 400);
    await env.DB.batch(ids.map((id) => env.DB.prepare("UPDATE entries SET visibility = ?, updated_at = ? WHERE id = ?").bind(value, now, id)));
  } else if (payload.action === "move") {
    const categoryId = integer(payload.categoryId, 1, Number.MAX_SAFE_INTEGER);
    if (!categoryId || !await env.DB.prepare("SELECT id FROM categories WHERE id = ?").bind(categoryId).first()) return error("目标分类不存在。", 400);
    const subcategory = payload.subcategory === null || payload.subcategory === "" ? null : text(payload.subcategory, 80);
    if (payload.subcategory !== null && payload.subcategory !== "" && !subcategory) return error("子分类无效。", 400);
    if (subcategory && !await env.DB.prepare("SELECT id FROM subcategories WHERE category_id = ? AND name = ?").bind(categoryId, subcategory).first()) return error("子分类不属于目标分类。", 400);
    const row = await env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) AS max FROM entries WHERE category_id = ?").bind(categoryId).first<DbRow>();
    await env.DB.batch(ids.map((id, index) => env.DB.prepare("UPDATE entries SET category_id = ?, subcategory = ?, sort_order = ?, updated_at = ? WHERE id = ?")
      .bind(categoryId, subcategory, Number(row?.max ?? 0) + index + 1, now, id)));
  } else return error("批量操作无效。", 400);
  return json({ ok: true, count: ids.length, ...await savedEntryChanges(env, ids) });
}

async function updateReminderSettings(env: Env, payload: Record<string, unknown>): Promise<Response> {
  const legacy = payload.recipients === undefined;
  const legacyEmails = payload.adminEmails === undefined ? [payload.adminEmail] : payload.adminEmails;
  const input = legacy && Array.isArray(legacyEmails) ? legacyEmails.map((email) => ({ email })) : payload.recipients;
  if (!Array.isArray(input) || !input.length) return error("请输入有效的管理员邮箱。", 400);
  if (input.length > MAX_REMINDER_EMAILS) return error(`最多可设置 ${MAX_REMINDER_EMAILS} 个收件邮箱。`, 400);
  try {
    const settings = await loadReminderSettings(env);
    const existing = new Map(settings.recipients.map(({ email, types }) => [email.toLowerCase(), types]));
    const recipients: ReminderRecipient[] = [];
    const seen = new Set<string>();
    for (const item of input) {
      const email = validReminderEmail(item?.email);
      if (!email) return error("请输入有效的管理员邮箱。", 400);
      const key = email.toLowerCase();
      if (seen.has(key)) return error("收件邮箱不能重复。", 400);
      seen.add(key);
      const types: unknown = legacy ? existing.get(key) ?? ALL_REMINDER_EMAIL_TYPES : item.types;
      if (!Array.isArray(types) || types.some((type) => !ALL_REMINDER_EMAIL_TYPES.includes(type))) return error("提醒类型无效。", 400);
      recipients.push({ email, types: ALL_REMINDER_EMAIL_TYPES.filter((type) => types.includes(type)) });
    }
    await saveReminderRecipients(env, recipients);
    return json(await loadReminderSettings(env));
  } catch (caught) {
    if (reminderStorageMissing(caught)) return error("提醒邮箱设置尚未初始化，请先应用待执行的数据库迁移。", 503);
    throw caught;
  }
}

async function testReminderEmail(env: Env, payload: Record<string, unknown>): Promise<Response> {
  const email = validReminderEmail(payload.email);
  if (!email) return error("请输入有效的管理员邮箱。", 400);
  const settings = await loadReminderSettings(env);
  if (!settings.storageReady || !settings.deliveryConfigured) return error("请先完成提醒邮箱和 Resend 发件配置。", 503);
  const recipient = settings.recipients.find((item) => item.email.toLowerCase() === email.toLowerCase());
  if (!recipient) return error("请先保存该收件邮箱。", 400);
  try {
    const response = await sendReminderMessages(env, JSON.stringify({
      from: `个人导航 <${env.RESEND_FROM_EMAIL}>`,
      to: [recipient.email],
      subject: "个人导航：提醒邮箱测试",
      text: "这是一封测试邮件，用于确认个人导航的提醒邮件能发送到此邮箱。",
    }), `navigation-test/${crypto.randomUUID()}`);
    if (response.status === 429) return error("邮件发送过于频繁，请稍后重试。", 429);
    if (!response.ok) return error(`测试邮件发送失败，Resend 返回 HTTP ${response.status}。`, 502);
    return json({ ok: true });
  } catch {
    return error("未能确认测试邮件的发送结果，请先检查收件箱。", 502);
  }
}

async function adminApi(request: Request, env: Env, path: string, ctx: ExecutionContext): Promise<Response> {
  const user = await requireAdmin(request, env); if (user instanceof Response) return user;
  if (request.method !== "GET") { const originError = assertSameOrigin(request); if (originError) return originError; }
  if (path === "/api/admin/me" && request.method === "GET") return json({ email: user.username });
  if (path === "/api/admin/assistant/chat" && request.method === "POST") return chatWithAssistant(request, env, () => allNavigation(env, true));
  if (path === "/api/admin/navigation" && request.method === "GET") return json(await allNavigation(env, false));
  if (path === "/api/admin/navigation/backup" && request.method === "GET") {
    const navigation = await allNavigation(env, false);
    return json({ backup: backup(navigation), revision: await navigationRevision(navigation) });
  }
  if (path === "/api/admin/navigation/restore" && request.method === "POST") return receiveTransfer(request, env.DB, await allNavigation(env, false));
  if (path === "/api/admin/feedback" && request.method === "GET") return feedbackInbox(env);
  const feedbackMatch = path.match(/^\/api\/admin\/feedback\/(\d+)$/);
  if (feedbackMatch && request.method === "POST") return reviewFeedback(env, Number(feedbackMatch[1]), (await body(request)) ?? {});
  if (path === "/api/admin/entries/batch" && request.method === "POST") return batchEntries(env, (await body(request)) ?? {});
  if (path === "/api/admin/reminders" && request.method === "GET") {
    const now = Date.now();
    const result = await env.DB.prepare("SELECT e.id, e.category_id, e.subcategory, e.title, e.url, e.icon, e.note, e.visibility, e.sort_order, e.reminder_interval_days, e.reminder_mode, e.next_reminder_at, e.last_checked_at, c.name AS category_name FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.next_reminder_at IS NOT NULL AND e.next_reminder_at <= ? ORDER BY e.next_reminder_at, e.id").bind(now).all<DbRow>();
    const reminders: Reminder[] = result.results.map((row) => ({ ...entryFromRow(row), categoryName: String(row.category_name), overdue: isOverdue(numberValue(row.next_reminder_at), now, row.reminder_mode === "calendar" ? "calendar" : "elapsed") }));
    return json({ reminders });
  }
  if (path === "/api/admin/reminder-settings" && request.method === "GET") return json(await loadReminderSettings(env));
  if (path === "/api/admin/reminder-settings" && request.method === "PUT") return updateReminderSettings(env, (await body(request)) ?? {});
  if (path === "/api/admin/reminder-settings/test" && request.method === "POST") return testReminderEmail(env, (await body(request)) ?? {});
  if (path === "/api/admin/vps-stock" || path.startsWith("/api/admin/vps-stock/")) return vpsStockAdmin(request, env, path);
  if (path === "/api/admin/subscriptions" && request.method === "GET") {
    try {
      const payload: SubscriptionListPayload = { subscriptions: await loadSubscriptions(env), storageReady: true };
      return json(payload);
    } catch (caught) {
      if (subscriptionStorageMissing(caught)) return json({ subscriptions: [], storageReady: false } satisfies SubscriptionListPayload);
      throw caught;
    }
  }
  const subscriptionMatch = path.match(/^\/api\/admin\/subscriptions(?:\/(\d+))?$/);
  if (subscriptionMatch) {
    const id = subscriptionMatch[1] ? Number(subscriptionMatch[1]) : undefined;
    if (!id && request.method === "POST") return saveSubscription(env, (await body(request)) ?? {});
    if (id && request.method === "PUT") return saveSubscription(env, (await body(request)) ?? {}, id);
    if (id && request.method === "DELETE") {
      try {
        const existing = await env.DB.prepare("SELECT id FROM subscriptions WHERE id = ?").bind(id).first<DbRow>();
        if (!existing) return error("订阅不存在。", 404);
        await env.DB.prepare("DELETE FROM subscriptions WHERE id = ?").bind(id).run();
        return json({ ok: true });
      } catch (caught) {
        if (subscriptionStorageMissing(caught)) return error("订阅提醒尚未初始化，请先执行数据库迁移 0008_subscriptions.sql。", 503);
        throw caught;
      }
    }
  }
  if (path === "/api/admin/categories/reorder" && request.method === "POST") {
    const ids = orderedIds((await body(request))?.ids);
    return ids ? saveOrder(env, "categories", ids) : error("排序信息无效。", 400);
  }
  if ((path === "/api/admin/entries/reorder" || path === "/api/admin/subcategories/reorder") && request.method === "POST") {
    const payload = await body(request);
    const categoryId = integer(payload?.categoryId, 1, Number.MAX_SAFE_INTEGER);
    const ids = orderedIds(payload?.ids);
    return categoryId && ids ? saveOrder(env, path.includes("/subcategories/") ? "subcategories" : "entries", ids, categoryId) : error("排序信息无效。", 400);
  }
  const subcategoryMatch = path.match(/^\/api\/admin\/subcategories(?:\/(\d+))?$/);
  if (subcategoryMatch) {
    const id = subcategoryMatch[1] ? Number(subcategoryMatch[1]) : undefined;
    if (!id && request.method === "POST") return saveSubcategory(env, (await body(request)) ?? {});
    if (id && request.method === "PUT") return saveSubcategory(env, (await body(request)) ?? {}, id);
    if (id && request.method === "DELETE") return deleteSubcategory(env, id);
  }
  const categoryMatch = path.match(/^\/api\/admin\/categories(?:\/(\d+))?$/);
  if (categoryMatch) {
    const id = categoryMatch[1] ? Number(categoryMatch[1]) : undefined;
    if (!id && request.method === "POST") return saveCategory(env, (await body(request)) ?? {});
    if (id && request.method === "PUT") return saveCategory(env, (await body(request)) ?? {}, id);
    if (id && request.method === "DELETE") {
      const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM entries WHERE category_id = ?").bind(id).first<DbRow>();
      if (Number(count?.count ?? 0) > 0) return error("请先删除或移动该分类下的站点。", 409);
      await env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(id).run(); return json({ ok: true });
    }
  }
  const entryMatch = path.match(/^\/api\/admin\/entries(?:\/(\d+)(?:\/(check-in))?)?$/);
  if (entryMatch) {
    const id = entryMatch[1] ? Number(entryMatch[1]) : undefined; const action = entryMatch[2];
    if (!id && request.method === "POST") return saveEntry(env, (await body(request)) ?? {}, undefined, ctx);
    if (id && request.method === "PUT" && !action) return saveEntry(env, (await body(request)) ?? {}, id);
    if (id && request.method === "DELETE") { await env.DB.prepare("DELETE FROM entries WHERE id = ?").bind(id).run(); return json({ ok: true }); }
    if (id && action === "check-in" && request.method === "POST") {
      const entry = await env.DB.prepare("SELECT reminder_interval_days, reminder_mode FROM entries WHERE id = ?").bind(id).first<DbRow>();
      if (!entry) return error("站点不存在。", 404);
      const now = Date.now(); const next = nextReminderAfterCheckIn(now, numberValue(entry.reminder_interval_days), entry.reminder_mode === "elapsed" ? "elapsed" : "calendar");
      await env.DB.prepare("UPDATE entries SET last_checked_at = ?, next_reminder_at = ?, updated_at = ? WHERE id = ?").bind(now, next, now, id).run();
      return json({ ok: true, ...await savedEntryChanges(env, [id]) });
    }
  }
  return error("未找到接口。", 404);
}

async function authApi(request: Request, env: Env, path: string): Promise<Response> {
  if (path === "/api/auth/me" && request.method === "GET") {
    const authenticated = await hasActiveSession(request, env);
    return json({ authenticated, ...(authenticated && assistantAvailable(env) ? { assistantEnabled: true } : {}) });
  }
  if (path === "/api/auth/login" && request.method === "POST") {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin) return error("请求来源无效。", 403);
    if (await loginRateLimited(request, env)) return error("登录尝试过多，请 15 分钟后再试。", 429);
    const submittedPassword = password((await body(request))?.password);
    if (!submittedPassword || !await validAdminPassword(submittedPassword, env)) {
      await recordFailedLogin(request, env); return error("密码输入错误，请重新输入。", 401);
    }
    await clearLoginAttempts(request, env);
    const session = await createSession(env, new URL(request.url).protocol === "https:");
    return json({ ok: true }, { headers: { "set-cookie": session.cookie } });
  }
  if (path === "/api/auth/logout" && request.method === "POST") {
    const originError = assertSameOrigin(request); if (originError) return originError;
    return json({ ok: true }, { headers: { "set-cookie": await revokeSession(request, env) } });
  }
  return error("未找到接口。", 404);
}

async function api(request: Request, env: Env, path: string, ctx: ExecutionContext): Promise<Response> {
  if (path === "/api/public/feedback" && request.method === "POST") {
    const originError = assertSameOrigin(request); if (originError) return originError;
    return submitFeedback(request, env);
  }
  if (path === "/api/public/navigation" && request.method === "GET") {
    return json(await allNavigation(env, true), { headers: { "cache-control": "no-store" } });
  }
  if (path.startsWith("/api/auth/")) return authApi(request, env, path);
  if (path.startsWith("/api/admin/")) return adminApi(request, env, path, ctx);
  return error("未找到接口。", 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/admin/site-icons") return siteIconAdmin(request, env);
    if (url.pathname === "/icons" || url.pathname.startsWith("/icons/")) return siteIconFile(request, env, ctx);
    if (url.pathname === "/api/admin/images" || url.pathname.startsWith("/api/admin/images/")) return imageAdmin(request, env);
    if (["/admin/images", "/admin/images/", "/admin/images/index.html"].includes(url.pathname)) return imagePage(request, env);
    if (url.pathname === "/images" || url.pathname.startsWith("/images/")) return imageShare(request, env);
    if (url.pathname === "/api/admin/files" || url.pathname.startsWith("/api/admin/files/")) return transferAdmin(request, env);
    if (["/admin/files", "/admin/files/", "/admin/files/index.html"].includes(url.pathname)) return transferPage(request, env);
    if (url.pathname === "/files" || url.pathname.startsWith("/files/")) return transferShare(request, env);
    if (url.pathname === "/admin/textdisk" || url.pathname === "/admin/textdisk/" || url.pathname === "/admin/textdisk/index.html") return textdiskAdmin(request, env);
    if (url.pathname === "/textdisk" || url.pathname.startsWith("/textdisk/")) return textdiskShare(request, env);
    if (url.pathname.startsWith("/api/")) return api(request, env, url.pathname, ctx);
    return env.ASSETS.fetch(request);
  },
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    if (controller.cron === VPS_STOCK_CRON) {
      await runVpsStock(env);
      return;
    }
    if (controller.cron !== "0 12 * * *") return;
    const reminder = sendScheduledReminderEmail(env, controller.scheduledTime)
      .then((result) => console.log("scheduled reminder email", JSON.stringify(result)));
    const cleanup = cleanupTransfers(env, controller.scheduledTime)
      .catch(() => console.warn("File transfer scheduled cleanup failed"));
    await Promise.all([reminder, cleanup]);
  },
} satisfies ExportedHandler<Env>;
