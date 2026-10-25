import { describe, expect, it } from "vitest";
import { backup } from "../src/bookmarks";
import { navigationRevision, receiveTransfer, transferGuard, transferStatements } from "../src/bookmark-storage";
import worker, { allNavigation, type Env } from "../src/worker";
import type { NavigationPayload } from "../src/shared";
import { createSession } from "../src/auth";

// Real SQLite coverage uses the built-in module on Node 22.13+; Node 20 can run the remaining tests.
const sqliteModule = "node:sqlite", fsModule = "node:fs";
const { DatabaseSync } = await import(sqliteModule).catch(() => ({ DatabaseSync: null }));
const { readFileSync, readdirSync } = await import(fsModule);

const data: NavigationPayload = { categories: [{ id: 1, name: "test", sortOrder: 1, visibility: "private" }], subcategories: [], entries: [] };
function database() {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter((f: string) => f.endsWith(".sql")).sort()) sql.exec(readFileSync(`migrations/${file}`, "utf8"));
  const db = {
    prepare(query: string) {
      const statement = { query, values: [] as any[], bind(...values: unknown[]) { this.values = values; return this; },
        async all() { return { results: sql.prepare(query).all(...this.values), meta: {} }; },
        async first() { return sql.prepare(query).get(...this.values) ?? null; },
        async run() { sql.prepare(query).run(...this.values); return { results: [], meta: {} }; } };
      return statement;
    },
    async batch(statements: any[]) {
      sql.exec("BEGIN");
      try { const result = []; for (const s of statements) result.push(await s.all()); sql.exec("COMMIT"); return result; }
      catch (error) { sql.exec("ROLLBACK"); throw error; }
    },
  } as unknown as D1Database;
  return { db, sql, load: () => allNavigation({ DB: db } as Env, false) };
}

describe.skipIf(!DatabaseSync)("导航恢复数据库事务", () => {
  it("未登录不能访问备份及恢复接口", async () => {
    const { db, sql } = database();
    for (const [path, method] of [["backup", "GET"], ["restore", "POST"]]) {
      const response = await worker.fetch(new Request(`https://nav.example/api/admin/navigation/${path}`, { method }), { DB: db } as Env, {} as ExecutionContext);
      expect(response.status).toBe(401);
    }
    sql.close();
  });
  it("登录后的恢复接口仍拒绝跨站请求", async () => {
    const { db, sql } = database();
    const env = { DB: db, SESSION_TOKEN_PEPPER: "test-only-pepper" } as Env;
    const session = await createSession(env);
    const response = await worker.fetch(new Request("https://nav.example/api/admin/navigation/restore", {
      method: "POST", headers: { cookie: session.cookie.split(";")[0], origin: "https://other.example" }, body: "{}",
    }), env, {} as ExecutionContext);
    expect(response.status).toBe(403); sql.close();
  });
  it("替换保留完整站点字段，数据库往返一致", async () => {
    const { db, sql, load } = database();
    const nav: NavigationPayload = { ...data, subcategories: [{ id: 2, categoryId: 1, name: "sub", sortOrder: 3 }], entries: [{ id: 3, categoryId: 1, subcategory: "sub", title: "example", url: "https://example.com", icon: "🦉", note: "note", privateNote: "secret", tags: ["Docker", "IPv6"], visibility: "public", sortOrder: 5, reminderIntervalDays: 2, reminderMode: "elapsed", nextReminderAt: 1800000000000, lastCheckedAt: 1700000000000 }] };
    await db.batch(transferStatements(db, nav, true));
    expect(await load()).toEqual(nav); sql.close();
  });
  it("批量失败回滚覆盖操作，不丢失原数据", async () => {
    const { db, sql, load } = database();
    await db.batch(transferStatements(db, data, true));
    const invalid = { ...data, categories: [data.categories[0], data.categories[0]] };
    await expect(db.batch(transferStatements(db, invalid, true))).rejects.toThrow();
    expect(await load()).toEqual(data); sql.close();
  });
  it("大批量中文数据拆分参数，仍在同一事务中完整写入", async () => {
    const { db, sql, load } = database();
    const nav: NavigationPayload = { ...data, entries: Array.from({ length: 700 }, (_, index) => ({
      id: index + 1, categoryId: 1, subcategory: null, title: `站点 ${index}`, url: `https://example.com/${index}`, icon: "", note: "中".repeat(500), privateNote: "文".repeat(500), tags: [], visibility: "private", sortOrder: index,
      reminderIntervalDays: null, reminderMode: "calendar", nextReminderAt: null, lastCheckedAt: null,
    })) };
    const statements = transferStatements(db, nav, true);
    expect(statements.length).toBeGreaterThan(5);
    for (const statement of [...statements, ...transferGuard(db, nav)] as unknown as { values: unknown[] }[]) {
      for (const value of statement.values) if (typeof value === "string") expect(new TextEncoder().encode(value).length).toBeLessThan(900_000);
    }
    await db.batch(statements);
    expect(await load()).toEqual(nav);
    await db.batch(transferGuard(db, nav)); sql.close();
  });
  it("事务内快照校验阻止并发修改后的覆盖", async () => {
    const { db, sql, load } = database();
    await db.batch(transferStatements(db, data, true));
    sql.exec("UPDATE categories SET name = 'changed' WHERE id = 1");
    await expect(db.batch([...transferGuard(db, data), ...transferStatements(db, data, true)])).rejects.toThrow();
    expect((await load()).categories[0].name).toBe("changed"); sql.close();
  });
  it("提交接口要求有效文件、当前快照和覆盖确认", async () => {
    const { db, sql } = database();
    await db.batch(transferStatements(db, data, true));
    const payload = { backup: backup(data), revision: await navigationRevision(data), mode: "replace", keepDuplicates: false, confirm: "覆盖恢复" };
    const send = (value: unknown) => receiveTransfer(new Request("https://nav.example/api/admin/navigation/restore", { method: "POST", body: JSON.stringify(value) }), db, data);
    expect((await send({ ...payload, revision: "old" })).status).toBe(409);
    expect((await send({ ...payload, confirm: "" })).status).toBe(400);
    expect((await send({ ...payload, backup: {} })).status).toBe(400);
    expect((await send(payload)).status).toBe(200); sql.close();
  });
});
