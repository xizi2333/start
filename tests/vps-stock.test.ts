import { afterEach, describe, expect, it, vi } from "vitest";
import { createSession } from "../src/auth";
import { runVpsStock, VPS_STOCK_CRON } from "../src/vps-stock";
import { ALL_REMINDER_EMAIL_TYPES, type VpsPrice, type VpsStockOverview } from "../src/shared";
import worker, { type Env } from "../src/worker";

const sqliteModule = "node:sqlite", fsModule = "node:fs";
const { DatabaseSync } = await import(sqliteModule).catch(() => ({ DatabaseSync: null }));
const { readFileSync, readdirSync } = await import(fsModule);
const at = Date.parse("2026-12-08T10:00:00Z");
const root = "/api/admin/vps-stock";
const planId = "yunyoo:13:洛杉矶 C.Std.T - Basic";
const anotherId = "cloudsilk:9";

type Args = (string | number | null)[];
type EventRow = { id: string; seq: number; type: "restock" | "soldout"; ts: string; product: ReturnType<typeof product> };
function product(id: string, checkedAt: number, amount = 19.99, cycle = "month", currency = "CNY") {
  return {
    id, merchant: id.split(":")[0], merchant_name: "测试商家", name: "测试 <套餐> " + id,
    url: "https://vendor.example/product", status: "sold_out", last_checked: new Date(checkedAt).toISOString(),
    price: { amount, currency, cycle } as VpsPrice | null,
  };
}
function event(id: string, seq: number, type: EventRow["type"], time: number): EventRow {
  return { id, seq, type, ts: new Date(time).toISOString(), product: product(id, time) };
}

const openDatabases: { close(): void }[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  while (openDatabases.length) openDatabases.pop()!.close();
});

async function setup() {
  vi.setSystemTime(at);
  const sql = new DatabaseSync(":memory:");
  openDatabases.push(sql);
  for (const file of readdirSync("migrations").filter((item: string) => item.endsWith(".sql")).sort()) {
    sql.exec(readFileSync("migrations/" + file, "utf8"));
  }
  sql.exec("INSERT INTO reminder_settings (id, admin_email, updated_at) VALUES (1, 'admin@example.com', 0)");
  let failSentWrite = false;
  let failCursorWrite = false;
  const DB = {
    prepare(query: string) {
      let values: Args = [];
      return {
        bind(...args: Args) { values = args; return this; },
        async first() { return sql.prepare(query).get(...values) ?? null; },
        async all() { return { results: sql.prepare(query).all(...values) }; },
        async run() {
          if (failSentWrite && query.includes("SET status = 'sent'")) throw new Error("Simulated D1 write failure");
          if (failCursorWrite && query.includes("SET cursor = ?, checked_at = ?")) throw new Error("Simulated cursor commit failure");
          const result = sql.prepare(query).run(...values);
          return { meta: { changes: result.changes } };
        },
      };
    },
    async batch(statements: D1PreparedStatement[]) {
      sql.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sql.exec("COMMIT");
        return results;
      } catch (caught) {
        sql.exec("ROLLBACK");
        throw caught;
      }
    },
  } as unknown as D1Database;
  const env = { DB, SESSION_TOKEN_PEPPER: "test-session", RESEND_API_KEY: "fake-key", RESEND_FROM_EMAIL: "sender@example.com" } as Env;
  const cookie = (await createSession(env)).cookie.split(";")[0];
  const products = new Map([planId, anotherId].map((id) => [id, product(id, at)]));
  const upstream = { latest: 12, events: [] as EventRow[], rejectEvents: false, rejectProduct: false, resendStatus: 200, resendRetryAfter: "", requests: [] as URL[] };
  const messages: { key: string | null; body: string }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    upstream.requests.push(url);
    if (url.hostname === "api.resend.com") {
      messages.push({ key: new Headers(init?.headers).get("idempotency-key"), body: String(init?.body) });
      return Response.json({ id: "resend-id" }, { status: upstream.resendStatus, headers: { "retry-after": upstream.resendRetryAfter } });
    }
    if (url.pathname === "/v1/events") {
      if (upstream.rejectEvents) return new Response("", { status: 503 });
      const since = url.searchParams.get("since");
      return Response.json({ next: upstream.latest, events: since === null ? [] : upstream.events.filter((item) => item.seq > Number(since)) });
    }
    if (url.pathname.startsWith("/v1/products/")) {
      if (upstream.rejectProduct) return new Response("", { status: 403 });
      const value = products.get(decodeURIComponent(url.pathname.slice("/v1/products/".length)));
      return value ? Response.json(value) : new Response("", { status: 404 });
    }
    if (url.pathname === "/v1/merchants") return Response.json({ merchants: [{ id: "yunyoo", name: "云悠" }] });
    if (url.pathname === "/v1/products") return Response.json({ products: Array.from(products.values()) });
    throw new Error("Unexpected upstream request");
  });
  vi.stubGlobal("fetch", fetcher);
  function call(path = root, method = "GET", payload?: unknown, auth = true, origin = "https://site.example") {
    return worker.fetch(new Request("https://site.example" + path, {
      method, headers: { origin, ...(auth ? { cookie } : {}) },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    }), env, {} as ExecutionContext);
  }
  const add = (ids = [planId], active = true) => call(root + "/watches", "POST", { productIds: ids, active });
  const update = (id: string, active: boolean, priceAlert: boolean) => call(root + "/watches/" + encodeURIComponent(id), "PUT", { active, priceAlert });
  const list = async () => (await (await call()).json()) as VpsStockOverview;
  const run = (time: number) => runVpsStock(env, time, fetcher);
  return { sql, env, upstream, messages, products, fetcher, call, add, update, list, run,
    disableSentWrite: (value: boolean) => { failSentWrite = value; },
    disableCursorWrite: (value: boolean) => { failCursorWrite = value; },
  };
}

describe.skipIf(!DatabaseSync)("提醒邮箱 API 和 D1", () => {
  it("独立保存提醒类型，测试邮件只发送给指定的已保存邮箱且不写提醒记录", async () => {
    const test = await setup();
    const path = "/api/admin/reminder-settings";
    const recipients = [{ email: "admin@example.com", types: ["checkIn", "vpsRestock"] }, { email: "quiet@example.com", types: [] }];
    expect(await (await test.call(path)).json()).toMatchObject({ recipients: [{ email: "admin@example.com", types: ALL_REMINDER_EMAIL_TYPES }] });
    expect((await test.call(path, "PUT", { recipients })).status).toBe(200);
    expect((await test.call(path, "PUT", { recipients: [{ email: "admin@example.com", types: ["invalid"] }] })).status).toBe(400);
    expect((await test.call(path, "PUT", { adminEmails: recipients.map(({ email }) => email) })).status).toBe(200);
    expect(await (await test.call(path)).json()).toMatchObject({ recipients });

    const endpoint = path + "/test";
    const payload = { email: "quiet@example.com" };
    expect((await test.call(endpoint, "POST", payload, false)).status).toBe(401);
    expect((await test.call(endpoint, "POST", payload, true, "https://other.example")).status).toBe(403);
    expect((await test.call(endpoint, "POST", { email: "unsaved@example.com" })).status).toBe(400);
    expect(test.messages).toHaveLength(0);
    expect((await test.call(endpoint, "POST", payload)).status).toBe(200);
    expect(test.messages).toHaveLength(1);
    expect(JSON.parse(test.messages[0].body)).toMatchObject({ to: [payload.email], subject: "个人导航：提醒邮箱测试" });
    expect(await (await test.call(path)).json()).toMatchObject({ recipients, lastDelivery: null });
    test.upstream.resendStatus = 429;
    expect((await test.call(endpoint, "POST", payload)).status).toBe(429);
  });

  it("兼容旧邮箱，保存和移除多个邮箱，拒绝第六个、重复或无效的地址", async () => {
    const test = await setup();
    const path = "/api/admin/reminder-settings";
    const read = async () => (await test.call(path)).json();
    expect(await read()).toMatchObject({ adminEmail: "admin@example.com", adminEmails: ["admin@example.com"] });
    const put = (adminEmails: string[]) => test.call(path, "PUT", { adminEmails });
    const adminEmails = ["admin@example.com", "two@example.com", "three@example.com", "four@example.com", "five@example.com"];
    expect((await put(adminEmails)).status).toBe(200);
    expect(await read()).toMatchObject({ adminEmail: adminEmails[0], adminEmails });

    expect((await put([...adminEmails, "six@example.com"])).status).toBe(400);
    expect((await put([adminEmails[0], "ADMIN@example.com"])).status).toBe(400);
    expect((await put([adminEmails[0], "invalid-address"])).status).toBe(400);
    expect(await read()).toMatchObject({ adminEmails });

    expect((await put(adminEmails.slice(1, 3))).status).toBe(200);
    expect(await read()).toMatchObject({ adminEmail: adminEmails[1], adminEmails: adminEmails.slice(1, 3) });
    expect((await test.call(path, "PUT", { adminEmail: "legacy@example.com" })).status).toBe(200);
    expect(await read()).toMatchObject({ adminEmail: "legacy@example.com", adminEmails: ["legacy@example.com"] });
  });
});

describe.skipIf(!DatabaseSync)("VPS 监控 API 和 D1", () => {
  it("要求管理员权限和同源写入，支持商家查询、多个套餐和幂等添加", async () => {
    const test = await setup();
    expect((await test.call(root, "GET", undefined, false)).status).toBe(401);
    expect((await test.call(root + "/watches", "POST", { productIds: [planId], active: true }, true, "https://other.example")).status).toBe(403);
    expect((await (await test.call(root + "/merchants")).json()).merchants).toHaveLength(1);
    expect((await (await test.call(root + "/products?q=basic")).json()).products).toHaveLength(2);
    expect((await test.add([planId, planId, anotherId])).status).toBe(201);
    expect((await test.add([planId])).status).toBe(201);
    expect((await test.list()).watches).toHaveLength(2);
    expect((await test.list()).watches.every((watch) => watch.active && !watch.priceAlert)).toBe(true);
    expect(test.messages).toHaveLength(0);
    expect(test.sql.prepare("SELECT cursor FROM vps_stock_state").get().cursor).toBe(12);
  });

  it("按选定的计费周期筛选套餐，保留商家和关键词搜索", async () => {
    const test = await setup();
    const cycles = ["month", "quarter", "semiannual", "year"];
    test.products.clear();
    for (const cycle of cycles) {
      const id = "cloudsilk:" + cycle;
      test.products.set(id, product(id, at, 20, cycle));
    }
    for (const cycle of cycles) {
      const response = await test.call(root + "/products?merchant=cloudsilk&q=basic&cycle=" + cycle);
      expect(response.status).toBe(200);
      const { products, truncated } = await response.json();
      expect(products.map((item: { id: string }) => item.id)).toEqual(["cloudsilk:" + cycle]);
      expect(truncated).toBe(false);
      const upstream = test.upstream.requests.at(-1)!;
      expect(upstream.searchParams.get("merchant")).toBe("cloudsilk");
      expect(upstream.searchParams.get("q")).toBe("basic");
    }
    expect((await test.call(root + "/products?q=basic&cycle=invalid")).status).toBe(400);
    expect((await test.call(root + "/products?cycle=year")).status).toBe(400);
  });

  it("先按标价排序再截取前 100 项，价格未知的套餐排末尾", async () => {
    const test = await setup();
    test.products.clear();
    test.products.set("cloudsilk:unknown", { ...product("cloudsilk:unknown", at), price: null });
    test.products.set("cloudsilk:50", product("cloudsilk:50", at, 50));
    test.products.set("cloudsilk:2", product("cloudsilk:2", at, 2, "month", "USD"));
    const search = async () => (await (await test.call(root + "/products?merchant=cloudsilk")).json());
    expect((await search()).products.map((item: { id: string }) => item.id)).toEqual(["cloudsilk:2", "cloudsilk:50", "cloudsilk:unknown"]);
    for (let amount = 200; amount > 100; amount--) {
      const id = "cloudsilk:" + amount;
      test.products.set(id, product(id, at, amount));
    }
    test.products.set("cloudsilk:1", product("cloudsilk:1", at, 1));
    const { products, truncated } = await search();
    expect(truncated).toBe(true);
    expect(products).toHaveLength(100);
    expect(products.slice(0, 3).map((item: { id: string }) => item.id)).toEqual(["cloudsilk:1", "cloudsilk:2", "cloudsilk:50"]);
    expect(products.at(-1).price.amount).toBe(197);
  });

  it("邮箱未配置可先暂停，恢复时使用新游标并停止发送停用期间的事件", async () => {
    const test = await setup();
    test.sql.exec("DELETE FROM reminder_settings");
    expect((await test.add()).status).toBe(409);
    expect((await test.add([planId], false)).status).toBe(201);
    expect((await test.update(planId, true, false)).status).toBe(409);
    test.sql.exec("INSERT INTO reminder_settings (id, admin_email, updated_at) VALUES (1,'admin@example.com',0)");
    test.upstream.latest = 15;
    test.upstream.events = [event(planId, 15, "restock", at - 3_000)];
    expect((await test.update(planId, true, false)).status).toBe(200);
    await test.run(at + 60_000);
    expect(test.messages).toHaveLength(0);
    expect(test.sql.prepare("SELECT cursor FROM vps_stock_state").get().cursor).toBe(15);
    expect((await test.call(root + "/watches/" + encodeURIComponent(planId), "DELETE")).status).toBe(200);
    expect((await test.list()).watches).toHaveLength(0);
  });

  it("合并同轮邮件，短暂补货仍提醒，事件类型决定库存，重跑不重复", async () => {
    const test = await setup();
    await test.add([planId, anotherId]);
    test.upstream.latest = 15;
    test.upstream.events = [
      event(planId, 13, "restock", at + 1_000), event(planId, 14, "soldout", at + 2_000),
      event(anotherId, 15, "restock", at + 3_000),
    ];
    await test.run(at + 60_000);
    await test.run(at + 61_000);
    expect(test.messages).toHaveLength(1);
    const mail = JSON.parse(test.messages[0].body);
    expect(mail.to).toEqual(["admin@example.com"]);
    expect(mail.subject).toContain("2 项");
    expect(mail.html).toContain("&lt;套餐&gt;");
    const stocks = (await test.list()).watches;
    expect(stocks.find((row) => row.id === planId)?.status).toBe("sold_out");
    expect(stocks.find((row) => row.id === anotherId)?.status).toBe("in_stock");
    expect(stocks.every((row) => row.delivery?.status === "sent")).toBe(true);
  });

  it("上游故障或 D1 提交失败保留游标，恢复后补读", async () => {
    const test = await setup();
    await test.add();
    test.upstream.latest = 13;
    test.upstream.events = [event(planId, 13, "restock", at + 1_000)];
    test.upstream.rejectEvents = true;
    await test.run(at + 60_000);
    expect((await test.list()).eventError).toContain("503");
    test.upstream.rejectEvents = false;
    test.disableCursorWrite(true);
    await expect(test.run(at + 120_000)).rejects.toThrow("Simulated cursor commit failure");
    expect(test.sql.prepare("SELECT cursor FROM vps_stock_state").get().cursor).toBe(12);
    expect(test.sql.prepare("SELECT count(*) AS count FROM vps_stock_notifications").get().count).toBe(0);
    test.disableCursorWrite(false);
    await test.run(at + 180_000);
    expect((await test.list()).eventError).toBeNull();
    expect(test.messages).toHaveLength(1);
  });

  it("涨价需要同币种同账期的报价，旧快照、降价和缺失数据不发信", async () => {
    const test = await setup();
    await test.add();
    expect((await test.update(planId, true, true)).status).toBe(200);
    const interval = 15 * 60_000;
    test.products.set(planId, product(planId, at + interval, 18));
    await test.run(at + interval);
    test.products.set(planId, product(planId, at + 2 * interval, 26, "year"));
    await test.run(at + 2 * interval);
    test.products.set(planId, product(planId, at, 90, "year"));
    await test.run(at + 3 * interval);
    expect((await test.list()).watches[0].priceError).toContain("过旧");
    expect((await test.list()).watches[0].price?.amount).toBe(26);
    test.upstream.rejectProduct = true;
    await test.run(at + 4 * interval);
    expect((await test.list()).watches[0].priceError).toContain("403");
    expect(test.messages).toHaveLength(0);
    test.upstream.rejectProduct = false;
    test.products.set(planId, product(planId, at + 5 * interval, 35, "year"));
    await test.run(at + 5 * interval);
    expect(test.messages).toHaveLength(1);
    expect(JSON.parse(test.messages[0].body).text).toContain("CNY 26 / 年 → CNY 35 / 年");
  });

  it("并发轮询和 Resend 成功后 D1 写回失败使用相同邮件和幂等键", async () => {
    const test = await setup();
    const adminEmails = ["admin@example.com", "second@example.com"];
    expect((await test.call("/api/admin/reminder-settings", "PUT", { adminEmails })).status).toBe(200);
    await test.add();
    test.upstream.latest = 13;
    test.upstream.events = [event(planId, 13, "restock", at + 1_000)];
    test.disableSentWrite(true);
    const both = await Promise.allSettled([test.run(at + 60_000), test.run(at + 60_000)]);
    expect(both.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(test.messages).toHaveLength(1);
    expect(JSON.parse(test.messages[0].body).to).toEqual(adminEmails);
    expect((await test.list()).watches[0].delivery?.status).toBe("pending");
    test.disableSentWrite(false);
    test.sql.exec("UPDATE reminder_settings SET admin_email = 'new@example.com'");
    await test.run(at + 120_000);
    expect(test.messages).toHaveLength(2);
    expect(test.messages[1]).toEqual(test.messages[0]);
    expect((await test.list()).watches[0].delivery?.status).toBe("sent");
  });

  it("按邮箱过滤 VPS 补货和涨价，一批内没有订阅的事件不会在后来补发", async () => {
    const test = await setup();
    const path = "/api/admin/reminder-settings";
    const restock = { email: "stock@example.com", types: ["vpsRestock"] };
    const price = { email: "price@example.com", types: ["vpsPrice"] };
    const set = (recipients: (typeof restock)[]) => test.call(path, "PUT", { recipients });
    expect((await set([restock, price])).status).toBe(200);
    const insert = test.sql.prepare("INSERT INTO vps_stock_notifications (id, product_id, kind, occurred_at, details) VALUES (?, ?, ?, ?, ?)");
    const details = JSON.stringify({ name: "示例套餐", merchant: "示例商家", price: null, url: null });
    insert.run("stock:1", planId, "restock", at, details);
    insert.run("price:1", planId, "price", at, details);
    await test.run(at + 60_000);
    expect(test.messages).toHaveLength(1);
    expect(test.upstream.requests.at(-1)?.pathname).toBe("/emails/batch");
    const messages = JSON.parse(test.messages[0].body);
    expect(messages.find((message: { to: string[] }) => message.to.includes(restock.email)).text).not.toContain("涨价");
    expect(messages.find((message: { to: string[] }) => message.to.includes(price.email)).text).not.toContain("补货");

    expect((await set([restock])).status).toBe(200);
    insert.run("price:2", planId, "price", at + 61_000, details);
    await test.run(at + 120_000);
    expect(test.sql.prepare("SELECT skipped FROM vps_stock_notifications WHERE id = 'price:2'").get().skipped).toBe(1);
    expect((await set([restock, price])).status).toBe(200);
    await test.run(at + 180_000);
    expect(test.messages).toHaveLength(1);
  });

  it("尊重限流时间，并在 24 小时安全窗口后停止尝试", async () => {
    const test = await setup();
    await test.add();
    test.upstream.latest = 13;
    test.upstream.events = [event(planId, 13, "restock", at + 1_000)];
    test.upstream.resendStatus = 429;
    test.upstream.resendRetryAfter = "180";
    await test.run(at + 60_000);
    await test.run(at + 120_000);
    expect(test.messages).toHaveLength(1);
    await test.run(at + 240_000);
    expect(test.messages).toHaveLength(2);
    expect(test.messages[1]).toEqual(test.messages[0]);
    await test.run(at + 24 * 60 * 60_000 + 60_000);
    expect(test.messages).toHaveLength(2);
    expect((await test.list()).watches[0].delivery?.status).toBe("failed");
  });

  it("按 Cron 表达式分别调用监控和每日任务", async () => {
    const test = await setup();
    await test.add();
    test.upstream.requests.length = 0;
    const run = (cron: string) => worker.scheduled({ cron, scheduledTime: at } as ScheduledController, test.env);
    await run(VPS_STOCK_CRON);
    expect(test.upstream.requests.map((url) => url.pathname)).toEqual(["/v1/events"]);
    test.upstream.requests.length = 0;
    await run("0 12 * * *");
    expect(test.upstream.requests).toHaveLength(0);
  });
});
