import { encodeReminderMessages, escapeHtml, groupReminderRecipients, loadReminderSettings, reminderMessageId, sendReminderMessages, type ReminderEmailEnv } from "./email-reminders";
import type { ReminderEmailType } from "./shared";
import { VPS_PRICE_CYCLES, VPS_SEARCH_CYCLES, type VpsPrice, type VpsProduct, type VpsStockOverview, type VpsStockStatus, type VpsWatch } from "./shared";
import { findStockProducts, getStockMerchants, getStockProduct, readStockEvents, stockFresh, stockObject, StockPingError, validStockId, type StockFetcher } from "./vps-stock-source";

const pathPrefix = "/api/admin/vps-stock";
const priceInterval = 15 * 60_000;
const idempotencyWindow = 24 * 60 * 60_000;
const beijingOffset = 8 * 60 * 60_000;
const jsonHeaders = { "cache-control": "no-store" };
const noticeTypes = { restock: "vpsRestock", price: "vpsPrice" } as const;
const noRecipients = "请在提醒邮箱中启用 VPS 提醒并完成 Resend 配置。";
export const VPS_STOCK_CRON = "* * * * *";

interface WatchRow {
  product_id: string;
  product: string;
  active_since: number | null;
  price_alert: number;
  price_baselined: number;
  price_due_at: number | null;
  price_error: string | null;
  stock_status: VpsStockStatus;
  stock_checked_at: number | null;
}

interface StateRow {
  cursor: number | null;
  checked_at: number | null;
  event_error: string | null;
}

interface NoticeDetails {
  name: string;
  merchant: string;
  price: VpsPrice | null;
  oldPrice?: VpsPrice;
  url: string | null;
}

interface NoticeRow {
  id: string;
  kind: "restock" | "price";
  occurred_at: number;
  details: string;
}

interface EmailBatch {
  id: string;
  message: string;
  first_attempt_at: number;
  attempts: number;
}

function reply(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: jsonHeaders });
}

function errorReply(error: string, status: number) {
  return reply({ error }, status);
}

function storageMissing(error: unknown) {
  return error instanceof Error && /no such table: vps_stock_|no such column: skipped/.test(error.message);
}

async function emailSettings(env: ReminderEmailEnv) {
  const settings = await loadReminderSettings(env);
  return settings.deliveryConfigured && settings.storageReady ? settings.recipients : [];
}

async function vpsEmailReady(env: ReminderEmailEnv) {
  return (await emailSettings(env)).some(({ types }) => types.includes("vpsRestock") || types.includes("vpsPrice"));
}

function freshBaseline(product: VpsProduct, now: number): VpsProduct {
  return stockFresh(product.checkedAt, now) ? product : { ...product, status: "unknown", price: null };
}

async function activationCursor(db: D1Database, fetcher: StockFetcher): Promise<D1PreparedStatement[]> {
  const condition = "(cursor IS NULL OR NOT EXISTS (SELECT 1 FROM vps_stock_watches WHERE active_since IS NOT NULL))";
  const needed = await db.prepare("SELECT id FROM vps_stock_state WHERE id = 1 AND " + condition).first();
  if (!needed) return [];
  const { next } = await readStockEvents(null, new Set(), fetcher);
  return [db.prepare("UPDATE vps_stock_state SET cursor = ?, checked_at = ?, event_error = NULL WHERE id = 1 AND " + condition)
    .bind(next, Date.now())];
}

async function overview(env: ReminderEmailEnv): Promise<VpsStockOverview> {
  const emailReady = await vpsEmailReady(env);
  try {
    const [rows, state] = await Promise.all([
      env.DB.prepare("SELECT w.*, n.occurred_at AS notice_at, b.status AS delivery_status, b.sent_at AS sent_at, b.error AS delivery_error FROM vps_stock_watches w LEFT JOIN vps_stock_notifications n ON n.id = (SELECT id FROM vps_stock_notifications WHERE product_id = w.product_id AND skipped = 0 ORDER BY occurred_at DESC, id DESC LIMIT 1) LEFT JOIN vps_stock_email_batches b ON b.id = n.batch_id ORDER BY w.product_id").all<WatchRow & {
        notice_at: number | null; delivery_status: "pending" | "sent" | "failed" | null; sent_at: number | null; delivery_error: string | null;
      }>(),
      env.DB.prepare("SELECT checked_at, event_error FROM vps_stock_state WHERE id = 1").first<StateRow>(),
    ]);
    const watches: VpsWatch[] = rows.results.map((row) => ({
      ...(JSON.parse(row.product) as VpsProduct),
      status: row.stock_status,
      active: row.active_since !== null,
      priceAlert: Boolean(row.price_alert),
      priceError: row.price_error,
      stockCheckedAt: row.stock_checked_at,
      delivery: row.notice_at === null ? null : {
        at: row.sent_at ?? row.notice_at, status: row.delivery_status ?? "pending", error: row.delivery_error,
      },
    }));
    return { watches, storageReady: true, emailReady, lastEventCheck: state?.checked_at ?? null, eventError: state?.event_error ?? null };
  } catch (caught) {
    if (!storageMissing(caught)) throw caught;
    return { watches: [], storageReady: false, emailReady, lastEventCheck: null, eventError: null };
  }
}

async function addWatches(request: Request, env: ReminderEmailEnv, fetcher: StockFetcher) {
  const input = stockObject(await request.json().catch(() => null));
  if (!input || !Array.isArray(input.productIds) || input.productIds.length < 1 || input.productIds.length > 20
    || !input.productIds.every(validStockId) || typeof input.active !== "boolean") {
    return errorReply("请选择 1–20 个套餐，并指定是否启用。", 400);
  }
  const ids = [...new Set(input.productIds as string[])];
  if (input.active && !await vpsEmailReady(env)) return errorReply(noRecipients, 409);
  const existing = await env.DB.prepare("SELECT product_id FROM vps_stock_watches WHERE product_id IN (SELECT value FROM json_each(?))")
    .bind(JSON.stringify(ids)).all<{ product_id: string }>();
  const existingIds = new Set(existing.results.map((row) => row.product_id));
  const missing = ids.filter((id) => !existingIds.has(id));
  const products: VpsProduct[] = [];
  for (let index = 0; index < missing.length; index += 4) {
    products.push(...await Promise.all(missing.slice(index, index + 4).map((id) => getStockProduct(id, fetcher))));
  }
  if (products.length) {
    const initial = input.active ? await activationCursor(env.DB, fetcher) : [];
    const now = Date.now();
    await env.DB.batch([...initial, ...products.map((raw) => {
      const product = freshBaseline(raw, now);
      return env.DB.prepare("INSERT OR IGNORE INTO vps_stock_watches (product_id, product, active_since, stock_status, stock_checked_at) VALUES (?, ?, ?, ?, ?)")
        .bind(product.id, JSON.stringify(product), input.active ? now : null, product.status, product.checkedAt);
    })]);
  }
  return reply(await overview(env), 201);
}

async function updateWatch(request: Request, env: ReminderEmailEnv, id: string, fetcher: StockFetcher) {
  const input = stockObject(await request.json().catch(() => null));
  if (!input || typeof input.active !== "boolean" || typeof input.priceAlert !== "boolean") return errorReply("关注设置无效。", 400);
  const row = await env.DB.prepare("SELECT * FROM vps_stock_watches WHERE product_id = ?").bind(id).first<WatchRow>();
  if (!row) return errorReply("关注的套餐不存在。", 404);

  const resuming = input.active && row.active_since === null;
  if (resuming && !await vpsEmailReady(env)) return errorReply(noRecipients, 409);
  const startingPrices = input.active && input.priceAlert && !row.price_alert;
  const raw = resuming || startingPrices ? await getStockProduct(id, fetcher) : null;
  const initial = resuming ? await activationCursor(env.DB, fetcher) : [];
  const now = Date.now();
  const product = raw && freshBaseline(raw, now);
  const priceAlert = input.priceAlert;
  const dueAt = input.active && priceAlert ? (!resuming && row.price_due_at !== null ? row.price_due_at : now + priceInterval) : null;
  const baselined = Number(priceAlert && (product ? product.price !== null : Boolean(row.price_baselined)));
  const activeSince = input.active ? row.active_since ?? now : null;
  const previous = [id, row.active_since, row.price_alert];
  // Updating settings alone must not overwrite a snapshot or a price check completed in parallel.
  const update = resuming && product
    ? env.DB.prepare("UPDATE vps_stock_watches SET active_since = ?, price_alert = ?, price_baselined = ?, price_due_at = ?, price_error = ?, product = ?, stock_status = ?, stock_checked_at = ? WHERE product_id = ? AND active_since IS ? AND price_alert = ?")
      .bind(activeSince, Number(priceAlert), baselined, dueAt, null, JSON.stringify(product), product.status, product.checkedAt, ...previous)
    : startingPrices && product
      ? env.DB.prepare("UPDATE vps_stock_watches SET price_alert = 1, price_due_at = ?, price_baselined = ?, price_error = ?, product = ? WHERE product_id = ? AND active_since IS ? AND price_alert = ?")
        .bind(dueAt, baselined, product.price ? null : "StockPing 报价缺失或数据过旧。", product.price ? JSON.stringify(product) : row.product, ...previous)
      : env.DB.prepare("UPDATE vps_stock_watches SET active_since = ?, price_baselined = CASE WHEN ? IS NULL THEN 0 ELSE price_baselined END, price_due_at = CASE WHEN ? IS NULL THEN NULL ELSE COALESCE(price_due_at, ?) END, price_error = CASE WHEN ? IS NULL THEN NULL ELSE price_error END, price_alert = ? WHERE product_id = ? AND active_since IS ? AND price_alert = ?")
        .bind(activeSince, dueAt, dueAt, dueAt, dueAt, Number(priceAlert), ...previous);
  const commands = [update];
  if (!input.active) commands.push(env.DB.prepare("DELETE FROM vps_stock_notifications WHERE product_id = ? AND batch_id IS NULL AND EXISTS (SELECT 1 FROM vps_stock_watches WHERE product_id = ? AND active_since IS NULL)").bind(id, id));
  const results = await env.DB.batch([...initial, ...commands]);
  const result = results[initial.length];
  if (!result.meta.changes) return errorReply("关注设置刚刚发生变化，请刷新后重试。", 409);
  return reply(await overview(env));
}

export async function vpsStockAdmin(request: Request, env: ReminderEmailEnv, path: string, fetcher: StockFetcher = fetch) {
  try {
    if (request.method === "GET") {
      if (path === pathPrefix) return reply(await overview(env));
      if (path === pathPrefix + "/merchants") return reply({ merchants: await getStockMerchants(fetcher) });
      if (path === pathPrefix + "/products") {
        const params = new URL(request.url).searchParams;
        const merchant = params.get("merchant")?.trim() ?? "";
        const query = params.get("q")?.trim() ?? "";
        const cycle = params.get("cycle")?.trim() ?? "";
        if ((!merchant && !query) || merchant.length > 80 || merchant.includes(",") || query.length > 120) {
          return errorReply("请选择商家或输入套餐搜索词。", 400);
        }
        if (cycle && !VPS_SEARCH_CYCLES.includes(cycle)) return errorReply("请选择有效的计费周期。", 400);
        return reply(await findStockProducts(merchant, query, cycle, fetcher));
      }
    }
    if (path === pathPrefix + "/watches" && request.method === "POST") return await addWatches(request, env, fetcher);
    const prefix = pathPrefix + "/watches/";
    if (path.startsWith(prefix) && (request.method === "PUT" || request.method === "DELETE")) {
      let id: string;
      try {
        id = decodeURIComponent(path.slice(prefix.length));
      } catch {
        return errorReply("套餐 ID 无效。", 400);
      }
      if (!validStockId(id)) return errorReply("套餐 ID 无效。", 400);
      if (request.method === "PUT") return await updateWatch(request, env, id, fetcher);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM vps_stock_watches WHERE product_id = ?").bind(id),
        env.DB.prepare("DELETE FROM vps_stock_notifications WHERE product_id = ? AND batch_id IS NULL").bind(id),
      ]);
      return reply(await overview(env));
    }
    return errorReply("未找到 VPS 监控接口。", 404);
  } catch (caught) {
    if (storageMissing(caught)) return errorReply("VPS 监控尚未初始化，请先应用数据库迁移。", 503);
    if (caught instanceof StockPingError) return errorReply(caught.message, caught.status);
    throw caught;
  }
}

function details(product: VpsProduct, oldPrice?: VpsPrice): NoticeDetails {
  return { name: product.name, merchant: product.merchant, price: product.price, url: product.url, oldPrice };
}

async function collectStockEvents(db: D1Database, now: number, fetcher: StockFetcher, token: string) {
  const [state, rows] = await Promise.all([
    db.prepare("SELECT cursor FROM vps_stock_state WHERE id = 1").first<StateRow>(),
    db.prepare("SELECT product_id, product FROM vps_stock_watches WHERE active_since IS NOT NULL").all<Pick<WatchRow, "product_id" | "product">>(),
  ]);
  if (!state || !rows.results.length) return;
  const watches = new Map(rows.results.map((row) => [row.product_id, row.product]));
  const { next, events } = await readStockEvents(state.cursor, new Set(watches.keys()), fetcher);
  const changes = events.map(({ product, ...event }) => ({
    ...event, details: JSON.stringify(details(product ?? JSON.parse(watches.get(event.id)!) as VpsProduct)),
  }));
  const steps: D1PreparedStatement[] = [];
  if (changes.length) {
    const data = JSON.stringify(changes);
    steps.push(db.prepare("INSERT OR IGNORE INTO vps_stock_notifications (id, product_id, kind, occurred_at, details) SELECT 'stock:' || json_extract(e.value, '$.seq'), w.product_id, 'restock', json_extract(e.value, '$.at'), json_extract(e.value, '$.details') FROM json_each(?) e JOIN vps_stock_watches w ON w.product_id = json_extract(e.value, '$.id') WHERE json_extract(e.value, '$.type') = 'restock' AND w.active_since <= json_extract(e.value, '$.at') AND EXISTS (SELECT 1 FROM vps_stock_state WHERE id = 1 AND cursor IS ? AND lease_token = ?)")
      .bind(data, state.cursor, token));
    // The event type is authoritative. StockPing may attach a current product snapshot to an older event.
    steps.push(db.prepare("WITH recent AS (SELECT json_extract(e.value, '$.id') AS product_id, json_extract(e.value, '$.seq') AS seq, json_extract(e.value, '$.at') AS at, json_extract(e.value, '$.type') AS kind, row_number() OVER (PARTITION BY json_extract(e.value, '$.id') ORDER BY json_extract(e.value, '$.seq') DESC) AS position FROM json_each(?) e) UPDATE vps_stock_watches AS w SET stock_status = CASE r.kind WHEN 'restock' THEN 'in_stock' ELSE 'sold_out' END, stock_seq = r.seq, stock_checked_at = r.at FROM recent r WHERE r.position = 1 AND w.product_id = r.product_id AND w.active_since <= r.at AND w.stock_seq < r.seq AND EXISTS (SELECT 1 FROM vps_stock_state WHERE id = 1 AND cursor IS ? AND lease_token = ?)")
      .bind(data, state.cursor, token));
  }
  steps.push(db.prepare("UPDATE vps_stock_state SET cursor = ?, checked_at = ?, event_error = NULL WHERE id = 1 AND cursor IS ? AND lease_token = ?")
    .bind(next, now, state.cursor, token));
  await db.batch(steps);
}

async function collectPrices(db: D1Database, now: number, fetcher: StockFetcher, token: string) {
  const due = await db.prepare("SELECT * FROM vps_stock_watches WHERE active_since IS NOT NULL AND price_due_at <= ? ORDER BY price_due_at, product_id LIMIT 4")
    .bind(now).all<WatchRow>();
  const results = await Promise.all(due.results.map(async (watch) => {
    try {
      const product = await getStockProduct(watch.product_id, fetcher);
      if (!product.price || !stockFresh(product.checkedAt, now)) throw new StockPingError("StockPing 报价缺失或数据过旧。");
      return { watch, product };
    } catch (caught) {
      const error = caught instanceof StockPingError ? caught.message : "获取套餐价格失败。";
      return { watch, error };
    }
  }));
  const steps: D1PreparedStatement[] = [];
  const unchanged = "active_since = ? AND price_due_at = ? AND price_alert = 1 AND EXISTS (SELECT 1 FROM vps_stock_state WHERE id = 1 AND lease_token = ?)";
  for (const { watch, product, error } of results) {
    const guard = [watch.active_since, watch.price_due_at, token];
    const next = now + priceInterval;
    if (!product) {
      steps.push(db.prepare("UPDATE vps_stock_watches SET price_due_at = ?, price_error = ? WHERE product_id = ? AND " + unchanged)
        .bind(next, error, watch.product_id, ...guard));
      continue;
    }
    const last = JSON.parse(watch.product) as VpsProduct;
    if (last.checkedAt !== null && product.checkedAt! < last.checkedAt) {
      steps.push(db.prepare("UPDATE vps_stock_watches SET price_due_at = ?, price_error = ? WHERE product_id = ? AND " + unchanged)
        .bind(next, "StockPing 返回了早于上次检查的报价。", watch.product_id, ...guard));
      continue;
    }
    if (watch.price_baselined && product.checkedAt === last.checkedAt) {
      steps.push(db.prepare("UPDATE vps_stock_watches SET price_due_at = ?, price_error = NULL WHERE product_id = ? AND " + unchanged)
        .bind(next, watch.product_id, ...guard));
      continue;
    }
    const before = watch.price_baselined ? last.price : null;
    const after = product.price!;
    if (before && before.currency === after.currency && before.cycle === after.cycle && after.amount > before.amount) {
      steps.push(db.prepare("INSERT OR IGNORE INTO vps_stock_notifications (id, product_id, kind, occurred_at, details) SELECT ?, product_id, 'price', ?, ? FROM vps_stock_watches WHERE product_id = ? AND " + unchanged)
        .bind("price:" + product.checkedAt + ":" + watch.product_id, product.checkedAt, JSON.stringify(details(product, before)), watch.product_id, ...guard));
    }
    // Event sequence, rather than product snapshots, owns the watched inventory state.
    steps.push(db.prepare("UPDATE vps_stock_watches SET product = ?, price_due_at = ?, price_baselined = 1, price_error = NULL WHERE product_id = ? AND " + unchanged)
      .bind(JSON.stringify(product), next, watch.product_id, ...guard));
  }
  if (steps.length) await db.batch(steps);
}

function formatPrice(price: VpsPrice | null) {
  return price ? price.currency + " " + price.amount + " / " + (VPS_PRICE_CYCLES[price.cycle] ?? price.cycle) : "价格未提供";
}

function mailBody(rows: NoticeRow[], from: string, recipients: string[]) {
  const lines = rows.map((row) => {
    const detail: NoticeDetails = JSON.parse(row.details);
    const title = (row.kind === "restock" ? "补货 · " : "涨价 · ") + detail.merchant + " " + detail.name;
    const date = new Date(row.occurred_at + beijingOffset).toISOString().slice(0, 19).replace("T", " ");
    const price = detail.oldPrice ? formatPrice(detail.oldPrice) + " → " + formatPrice(detail.price) : formatPrice(detail.price);
    return { title, date, price, url: detail.url };
  });
  return {
    from: "个人导航 <" + from + ">",
    to: recipients,
    subject: "VPS 监控 · " + rows.length + " 项提醒",
    text: lines.map(({ title, date, price, url }) => [title, date + "（北京时间）", price, url].filter(Boolean).join("\n")).join("\n\n"),
    html: "<h1>VPS 监控提醒</h1><ul>" + lines.map(({ title, date, price, url }) =>
      "<li><strong>" + escapeHtml(title) + "</strong><br>" + escapeHtml(date) + "（北京时间）<br>" + escapeHtml(price)
      + (url ? '<br><a href="' + escapeHtml(url) + '">打开商品页</a>' : "") + "</li>").join("") + "</ul>",
  };
}

async function prepareMail(env: ReminderEmailEnv, now: number, token: string): Promise<EmailBatch | null> {
  const rows = (await env.DB.prepare("SELECT id, kind, occurred_at, details FROM vps_stock_notifications WHERE batch_id IS NULL AND skipped = 0 ORDER BY occurred_at, id LIMIT 100").all<NoticeRow>()).results;
  if (!rows.length) return null;
  const recipients = await emailSettings(env);
  if (!recipients.length) return null;

  const availableTypes: ReminderEmailType[] = [...new Set(rows.map(({ kind }) => noticeTypes[kind]))];
  const groups = groupReminderRecipients(recipients, availableTypes);
  const sentTypes = new Set(groups.flatMap(({ types }) => types));
  const skipped = rows.filter(({ kind }) => !sentTypes.has(noticeTypes[kind]));
  if (skipped.length) {
    await env.DB.prepare("UPDATE vps_stock_notifications SET skipped = 1 WHERE batch_id IS NULL AND id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM vps_stock_state WHERE id = 1 AND lease_token = ?)")
      .bind(JSON.stringify(skipped.map(({ id }) => id)), token).run();
  }
  if (!groups.length) return null;

  const id = crypto.randomUUID();
  const message = encodeReminderMessages(groups.map(({ types, emails }) =>
    mailBody(rows.filter(({ kind }) => types.includes(noticeTypes[kind])), env.RESEND_FROM_EMAIL!, emails)));
  const ids = rows.filter(({ kind }) => sentTypes.has(noticeTypes[kind])).map(({ id }) => id);
  const [recorded] = await env.DB.batch([
    env.DB.prepare("INSERT INTO vps_stock_email_batches (id, message, first_attempt_at, next_attempt_at) SELECT ?, ?, ?, ? WHERE ? = (SELECT count(*) FROM vps_stock_notifications WHERE batch_id IS NULL AND id IN (SELECT value FROM json_each(?))) AND EXISTS (SELECT 1 FROM vps_stock_state WHERE id = 1 AND lease_token = ?)")
      .bind(id, message, now, now, ids.length, JSON.stringify(ids), token),
    env.DB.prepare("UPDATE vps_stock_notifications SET batch_id = ? WHERE batch_id IS NULL AND id IN (SELECT value FROM json_each(?)) AND EXISTS (SELECT 1 FROM vps_stock_email_batches WHERE id = ?)")
      .bind(id, JSON.stringify(ids), id),
  ]);
  return recorded.meta.changes ? { id, message, first_attempt_at: now, attempts: 0 } : null;
}

async function sendVpsMail(env: ReminderEmailEnv, now: number, fetcher: StockFetcher, token: string) {
  if (!env.RESEND_API_KEY?.trim()) return;
  await env.DB.prepare("UPDATE vps_stock_email_batches SET status = 'failed', next_attempt_at = NULL, error = '超过邮件安全重试时限，发送结果未确认。' WHERE status = 'pending' AND first_attempt_at <= ? AND EXISTS (SELECT 1 FROM vps_stock_state WHERE id = 1 AND lease_token = ?)")
    .bind(now + 8_000 - idempotencyWindow, token).run();
  const existing = await env.DB.prepare("SELECT id, message, first_attempt_at, attempts FROM vps_stock_email_batches WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at, first_attempt_at LIMIT 1")
    .bind(now).first<EmailBatch>();
  const batch = existing ?? await prepareMail(env, now, token);
  if (!batch) return;
  const owned = await env.DB.prepare("SELECT 1 FROM vps_stock_state WHERE id = 1 AND lease_token = ?").bind(token).first();
  if (!owned) return;

  let response: Response | undefined;
  try {
    response = await sendReminderMessages(env, batch.message, "vps-stock/" + batch.id, fetcher);
  } catch {
    // An aborted request may already have reached Resend. Keep the frozen payload and key.
  }
  if (response?.ok) {
    const providerId = await reminderMessageId(response);
    await env.DB.prepare("UPDATE vps_stock_email_batches SET status = 'sent', sent_at = ?, provider_id = ?, next_attempt_at = NULL, error = NULL WHERE id = ? AND status = 'pending'")
      .bind(now, providerId, batch.id).run();
    return;
  }
  const status = response?.status;
  const retry = status === undefined || status === 408 || status === 409 || status === 429 || status >= 500;
  const error = status === undefined ? "邮件请求超时或连接失败。" : "Resend 返回 HTTP " + status + "。";
  const retryHeader = response?.headers.get("retry-after");
  const retryAfter = retryHeader ? (/^\d+$/.test(retryHeader) ? Number(retryHeader) * 1_000 : Date.parse(retryHeader) - now) : 0;
  // Leave time for a full request before the provider's idempotency key can expire.
  const next = now + Math.max(Number.isFinite(retryAfter) ? retryAfter : 0, 60_000 * 2 ** Math.min(batch.attempts, 5));
  const canRetry = retry && next + 8_000 < batch.first_attempt_at + idempotencyWindow;
  await env.DB.prepare("UPDATE vps_stock_email_batches SET attempts = attempts + 1, status = ?, next_attempt_at = ?, error = ? WHERE id = ? AND status = 'pending' AND attempts = ?")
    .bind(canRetry ? "pending" : "failed", canRetry ? next : null, error, batch.id, batch.attempts).run();
}

export async function runVpsStock(env: ReminderEmailEnv, now = Date.now(), fetcher: StockFetcher = fetch): Promise<void> {
  const token = crypto.randomUUID();
  let acquired: D1Result;
  try {
    acquired = await env.DB.prepare("UPDATE vps_stock_state SET lease_token = ?, lease_until = ? WHERE id = 1 AND lease_until <= ? AND (EXISTS (SELECT 1 FROM vps_stock_watches WHERE active_since IS NOT NULL) OR EXISTS (SELECT 1 FROM vps_stock_notifications WHERE batch_id IS NULL AND skipped = 0) OR EXISTS (SELECT 1 FROM vps_stock_email_batches WHERE status = 'pending'))")
      .bind(token, now + 50_000, now).run();
  } catch (caught) {
    if (storageMissing(caught)) {
      console.warn("VPS stock migration is missing");
      return;
    }
    throw caught;
  }
  if (!acquired.meta.changes) return;
  try {
    try {
      await collectStockEvents(env.DB, now, fetcher, token);
    } catch (caught) {
      if (!(caught instanceof StockPingError)) throw caught;
      await env.DB.prepare("UPDATE vps_stock_state SET event_error = ? WHERE id = 1 AND lease_token = ?").bind(caught.message, token).run();
    }
    await collectPrices(env.DB, now, fetcher, token);
    await sendVpsMail(env, now, fetcher, token);
  } finally {
    await env.DB.prepare("UPDATE vps_stock_state SET lease_token = NULL, lease_until = 0 WHERE id = 1 AND lease_token = ?").bind(token).run();
  }
}
