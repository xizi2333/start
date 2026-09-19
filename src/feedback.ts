import type { FeedbackInbox, VisitorFeedback } from "./shared";

interface FeedbackEnv { DB: D1Database; SESSION_TOKEN_PEPPER: string; }
type Row = Record<string, unknown>;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

function failure(message: string, status = 400): Response { return json({ error: message }, status); }

function trimmed(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
}

function httpUrl(value: unknown): string | null {
  const input = trimmed(value, 2000);
  if (!input) return null;
  try {
    const url = new URL(input);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function feedbackValues(payload: Record<string, unknown>) {
  const rawMessage = payload.message ?? "";
  const rawTitle = payload.siteTitle ?? "";
  const rawUrl = payload.siteUrl ?? "";
  if (typeof rawMessage !== "string" || typeof rawTitle !== "string" || typeof rawUrl !== "string") return null;
  const message = rawMessage.trim();
  if (message.length > 2000 || rawTitle.trim().length > 120) return null;
  const siteUrl = rawUrl.trim() ? httpUrl(rawUrl) : null;
  if (rawUrl.trim() && !siteUrl) return null;
  const siteTitle = rawTitle.trim() || (siteUrl ? new URL(siteUrl).hostname : null);
  if (!message && !siteTitle && !siteUrl) return null;
  return { message, siteTitle, siteUrl };
}

// Public input is capped while streaming; Content-Length alone is not trustworthy.
async function readPayload(request: Request): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 16384) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try {
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : null;
  } catch { return null; }
}

function storageError(caught: unknown): Response {
  const message = caught instanceof Error ? caught.message : "";
  return message.includes("no such table")
    ? failure("留言功能尚未初始化，请管理员应用 0010_visitor_feedback.sql 迁移。", 503)
    : failure("留言操作暂时失败，请稍后重试。", 500);
}

export async function submitFeedback(request: Request, env: FeedbackEnv): Promise<Response> {
  const payload = await readPayload(request);
  if (!payload) return failure("留言格式无效或内容过长。");
  const values = feedbackValues(payload);
  if (!values) return failure("留言、站点名称、站点链接至少填写一项；留言最多 2000 字，名称最多 120 字，链接须为有效的 HTTP(S) 地址。");
  // Silently accept bot-filled honeypots without storing the submission.
  if (payload.website) return json({ ok: true }, 201);
  try {
    const now = Date.now();
    const windowStart = Math.floor(now / 900000) * 900000;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_TOKEN_PEPPER), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`feedback:${request.headers.get("cf-connecting-ip") ?? "unknown"}`));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    await env.DB.prepare("DELETE FROM feedback_rate_limits WHERE window_start < ?").bind(windowStart - 900000).run();
    const admitted = await env.DB.prepare("INSERT INTO feedback_rate_limits (key_hash, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key_hash, window_start) DO UPDATE SET count = count + 1 WHERE count < 5 RETURNING count")
      .bind(hash, windowStart).first<Row>();
    if (!admitted) return failure("提交较频繁，请稍后再试（每 15 分钟最多 5 条）。", 429);
    await env.DB.prepare("INSERT INTO visitor_feedback (message, site_title, site_url, created_at) VALUES (?, ?, ?, ?)")
      .bind(values.message, values.siteTitle, values.siteUrl, now).run();
    return json({ ok: true }, 201);
  } catch (caught) { return storageError(caught); }
}

export async function feedbackInbox(env: FeedbackEnv): Promise<Response> {
  try {
    const [rows, count] = await Promise.all([
      env.DB.prepare("SELECT id, message, site_title, site_url, created_at FROM visitor_feedback WHERE status = 'pending' ORDER BY created_at, id LIMIT 100").all<Row>(),
      env.DB.prepare("SELECT COUNT(*) AS count FROM visitor_feedback WHERE status = 'pending'").first<Row>(),
    ]);
    const items: VisitorFeedback[] = rows.results.map((row) => ({ id: Number(row.id), message: String(row.message), siteTitle: row.site_title === null ? null : String(row.site_title), siteUrl: row.site_url === null ? null : String(row.site_url), createdAt: Number(row.created_at) }));
    return json({ items, total: Number(count?.count ?? 0) } satisfies FeedbackInbox);
  } catch (caught) { return storageError(caught); }
}

export async function reviewFeedback(env: FeedbackEnv, id: number, payload: Record<string, unknown>): Promise<Response> {
  if (!Number.isSafeInteger(id) || id <= 0) return failure("留言编号无效。");
  try {
    const feedback = await env.DB.prepare("SELECT id, site_title, site_url, status FROM visitor_feedback WHERE id = ?").bind(id).first<Row>();
    if (!feedback) return failure("留言不存在。", 404);
    if (feedback.status !== "pending") return failure("该留言已处理，请刷新列表。", 409);
    const now = Date.now();
    if (payload.action === "ignore" || payload.action === "read") {
      if (payload.action === "read" && feedback.site_url) return failure("附带站点的留言请批准加入或忽略。");
      const result = await env.DB.prepare("UPDATE visitor_feedback SET status = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'")
        .bind(payload.action === "ignore" ? "ignored" : "read", now, id).run();
      return Number(result.meta.changes) ? json({ ok: true }) : failure("该留言已处理，请刷新列表。", 409);
    }
    if (payload.action !== "approve" || (!feedback.site_url && !feedback.site_title)) return failure("此留言没有待加入的站点。");
    const title = trimmed(payload.title, 120);
    const url = httpUrl(payload.url);
    const categoryId = Number(payload.categoryId);
    const visibility = payload.visibility;
    const subcategory = payload.subcategory === null || payload.subcategory === "" ? null : trimmed(payload.subcategory, 80);
    if (!title || !url || !Number.isSafeInteger(categoryId) || categoryId <= 0 || (visibility !== "public" && visibility !== "private") || (payload.subcategory && !subcategory)) return failure("请检查站点名称、链接、分类和可见性。");
    if (!await env.DB.prepare("SELECT id FROM categories WHERE id = ?").bind(categoryId).first()) return failure("目标分类不存在。");
    if (subcategory && !await env.DB.prepare("SELECT id FROM subcategories WHERE category_id = ? AND name = ?").bind(categoryId, subcategory).first()) return failure("目标子分类不存在。");
    // D1 batch is atomic: concurrent approvals cannot insert the same submission twice.
    const results = await env.DB.batch([
      env.DB.prepare("INSERT INTO entries (category_id, subcategory, title, url, icon, visibility, sort_order, created_at, updated_at, feedback_id) SELECT ?, ?, ?, ?, '', ?, COALESCE((SELECT MAX(sort_order) FROM entries WHERE category_id = ?), 0) + 1, ?, ?, ? WHERE EXISTS (SELECT 1 FROM visitor_feedback WHERE id = ? AND status = 'pending')")
        .bind(categoryId, subcategory, title, url, visibility, categoryId, now, now, id, id),
      env.DB.prepare("UPDATE visitor_feedback SET status = 'approved', entry_id = (SELECT id FROM entries WHERE feedback_id = ?), reviewed_at = ? WHERE id = ? AND status = 'pending'").bind(id, now, id),
    ]);
    return Number(results[0].meta.changes) ? json({ ok: true }) : failure("该留言已处理，请刷新列表。", 409);
  } catch (caught) { return storageError(caught); }
}
