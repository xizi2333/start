import type { VpsPrice, VpsProduct, VpsStockStatus } from "./shared";

const STOCKPING = "https://stockping.meowvps.com";
export const STOCK_FRESHNESS_MS = 5 * 60_000;
export type StockFetcher = (request: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type JsonObject = Record<string, unknown>;

export class StockPingError extends Error {
  constructor(message: string, readonly status = 502) {
    super(message);
  }
}

export function stockObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function stockText(value: unknown, maxLength = 250): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength && !/[\u0000-\u001f]/.test(value) ? value.trim() : null;
}

export function validStockId(value: unknown): value is string {
  return typeof value === "string" && stockText(value) === value && value.includes(":");
}

function httpsLink(value: unknown): string | null {
  const link = stockText(value, 2_000);
  if (!link) return null;
  try {
    const url = new URL(link);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function timestamp(value: unknown): number | null {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function stockStatus(value: unknown): VpsStockStatus {
  return value === "in_stock" || value === "sold_out" || value === "preorder" ? value : "unknown";
}

function stockPrice(value: unknown): VpsPrice | null {
  const price = stockObject(value);
  if (!price || typeof price.amount !== "number" || !Number.isFinite(price.amount) || price.amount < 0
    || typeof price.currency !== "string" || !/^[A-Z]{3}$/.test(price.currency)
    || typeof price.cycle !== "string" || !/^[a-z_]{1,24}$/.test(price.cycle)) return null;
  return { amount: price.amount, currency: price.currency, cycle: price.cycle };
}

function parseProduct(value: unknown): VpsProduct | null {
  const row = stockObject(value);
  if (!row || !validStockId(row.id)) return null;
  const name = stockText(row.name);
  const merchant = stockText(row.merchant_name) ?? stockText(row.merchant);
  if (!name || !merchant) return null;
  return {
    id: row.id, merchant, name, url: httpsLink(row.url), status: stockStatus(row.status),
    price: stockPrice(row.price), checkedAt: timestamp(row.last_checked),
  };
}

export function stockFresh(checkedAt: number | null, now: number): checkedAt is number {
  return checkedAt !== null && checkedAt > now - STOCK_FRESHNESS_MS && checkedAt <= now + 2 * 60_000;
}

async function stockJson(path: string, fetcher: StockFetcher): Promise<JsonObject> {
  let response: Response;
  try {
    response = await fetcher(new URL(path, STOCKPING), {
      headers: { accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(6_000),
    });
  } catch {
    throw new StockPingError("StockPing 请求超时或连接失败。");
  }
  if (response.status === 404) throw new StockPingError("StockPing 暂未找到该套餐。", 404);
  if (!response.ok) throw new StockPingError("StockPing 返回 HTTP " + response.status + "。");
  let result: JsonObject | null;
  try {
    result = stockObject(await response.json());
  } catch {
    result = null;
  }
  if (!result) throw new StockPingError("StockPing 返回的数据格式无效。");
  return result;
}

export async function getStockMerchants(fetcher: StockFetcher = fetch) {
  const data = await stockJson("/v1/merchants", fetcher);
  if (!Array.isArray(data.merchants)) throw new StockPingError("StockPing 商家列表格式无效。");
  const merchants = data.merchants.flatMap((item) => {
    const row = stockObject(item);
    const id = stockText(row?.id, 80);
    const name = stockText(row?.name);
    return id && name ? [{ id, name }] : [];
  });
  return merchants.sort((a, b) => a.name.localeCompare(b.name));
}

export async function findStockProducts(merchant: string, query: string, cycle: string, fetcher: StockFetcher = fetch) {
  const params = new URLSearchParams();
  if (merchant) params.set("merchant", merchant);
  if (query) params.set("q", query);
  const data = await stockJson("/v1/products?" + params, fetcher);
  if (!Array.isArray(data.products)) throw new StockPingError("StockPing 套餐列表格式无效。");
  const products = data.products.flatMap((item) => {
    if (cycle && stockObject(stockObject(item)?.price)?.cycle !== cycle) return [];
    return parseProduct(item) ?? [];
  });
  products.sort((a, b) => (a.price?.amount ?? Number.MAX_VALUE) - (b.price?.amount ?? Number.MAX_VALUE));
  return { products: products.slice(0, 100), truncated: products.length > 100 };
}

export async function getStockProduct(id: string, fetcher: StockFetcher = fetch): Promise<VpsProduct> {
  const product = parseProduct(await stockJson("/v1/products/" + encodeURIComponent(id), fetcher));
  if (!product || product.id !== id) throw new StockPingError("StockPing 返回的套餐数据无效。");
  return product;
}

export interface StockEvent {
  id: string;
  seq: number;
  at: number;
  type: "restock" | "soldout";
  product: VpsProduct | null;
}

export async function readStockEvents(cursor: number | null, watched: Set<string>, fetcher: StockFetcher) {
  const params = new URLSearchParams({ limit: cursor === null ? "1" : "50" });
  if (cursor !== null) params.set("since", String(cursor));
  const data = await stockJson("/v1/events?" + params, fetcher);
  const next = data.next;
  if (typeof next !== "number" || !Number.isSafeInteger(next) || next < (cursor ?? 0) || !Array.isArray(data.events)) {
    throw new StockPingError("StockPing 返回的事件游标无效。");
  }

  const events: StockEvent[] = [];
  if (cursor === null) return { next, events };
  for (const item of data.events) {
    const row = stockObject(item);
    const seq = row?.seq;
    if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1 || seq > next || !validStockId(row?.id)) {
      throw new StockPingError("StockPing 返回了格式异常的事件。");
    }
    if (seq <= cursor || !watched.has(row.id)) continue;
    const at = timestamp(row.ts);
    if (at === null || (row.type !== "restock" && row.type !== "soldout")) throw new StockPingError("StockPing 返回了无法识别的关注套餐事件。");
    const product = parseProduct(row.product);
    events.push({ id: row.id, seq, at, type: row.type, product: product?.id === row.id ? product : null });
  }
  return { next, events: events.sort((a, b) => a.seq - b.seq) };
}
