import { describe, expect, it } from "vitest";
import { createSession } from "../src/auth";
import worker, { allNavigation, type Env } from "../src/worker";
import { transferGuard, transferStatements } from "../src/bookmark-storage";
import { matchesEntryTag, normalizeTags, parseTagInput } from "../src/tags";
import { visibleNavigation, mergeVisibleOrder } from "../src/navigation";
import type { EntryChanges } from "../src/shared";

const sqliteModule = "node:sqlite", fsModule = "node:fs";
const { DatabaseSync } = await import(sqliteModule).catch(() => ({ DatabaseSync: null }));
const { readFileSync, readdirSync } = await import(fsModule);

describe("标签校验与筛选", () => {
  it("去除空白并忽略大小写去重，保留标签内部空格", () => {
    expect(parseTagInput(" Docker，docker; NAT   VPS；需签到\nIPv6,,")).toEqual(["Docker", "NAT VPS", "需签到", "IPv6"]);
    expect(normalizeTags(["", " "])).toEqual([]);
    for (const value of [null, "Docker", [1], ["x".repeat(25)], ["bad\u0001"], ["a,b"], Array.from({ length: 11 }, (_, i) => String(i))]) expect(normalizeTags(value)).toBeNull();
  });
  it("标签筛选和局部排序不会移动被筛掉的站点", () => {
    const items = [{ id: 1, tags: ["Docker"] }, { id: 2, tags: ["IPv6"] }, { id: 3, tags: ["docker"] }];
    expect(items.filter((entry) => matchesEntryTag(entry.tags, "DOCKER")).map((entry) => entry.id)).toEqual([1, 3]);
    expect(mergeVisibleOrder(items.map((entry) => entry.id), [3, 1])).toEqual([3, 2, 1]);
    expect(matchesEntryTag(undefined, "")).toBe(true);
    expect(matchesEntryTag(undefined, "Docker")).toBe(false);
  });
});

async function setup() {
  const sql = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter((f: string) => f.endsWith(".sql")).sort()) sql.exec(readFileSync(`migrations/${file}`, "utf8"));
  sql.exec("INSERT INTO categories (id,name,sort_order,visibility,created_at,updated_at) VALUES (1,'工具',1,'public',1,1); INSERT INTO subcategories (id,category_id,name,sort_order,created_at,updated_at) VALUES (1,1,'开发',1,1,1)");
  const db = { prepare(query: string) { let values: any[] = []; return {
    bind(...args: unknown[]) { values = args; return this; },
    async first() { return sql.prepare(query).get(...values) ?? null; },
    async all() { return { results: sql.prepare(query).all(...values), meta: {} }; },
    async run() { const result = sql.prepare(query).run(...values); return { results: [], meta: { changes: result.changes, last_row_id: result.lastInsertRowid } }; },
  }; }, async batch(statements: D1PreparedStatement[]) {
    sql.exec("BEGIN");
    try { const results = []; for (const s of statements) results.push(await s.all()); sql.exec("COMMIT"); return results; }
    catch (error) { sql.exec("ROLLBACK"); throw error; }
  } } as unknown as D1Database;
  const env = { DB: db, SESSION_TOKEN_PEPPER: "test-tags-only" } as Env;
  const cookie = (await createSession(env)).cookie.split(";")[0];
  const call = (path: string, method = "GET", payload?: unknown, admin = true) => worker.fetch(new Request(`https://nav.example${path}`, {
    method, headers: { origin: "https://nav.example", ...(admin ? { cookie } : {}) }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  }), env, {} as ExecutionContext);
  return { sql, db, env, call };
}
const payload = { categoryId: 1, subcategory: "开发", title: "示例", url: "https://example.com/", icon: "⭐", note: null, privateNote: null, visibility: "public", reminderIntervalDays: null };

describe.skipIf(!DatabaseSync)("公开标签实际数据库与 API", () => {
  it("升级迁移保留已有站点及顺序，默认标签为空数组", () => {
    const sql = new DatabaseSync(":memory:");
    try {
      for (const file of readdirSync("migrations").filter((f: string) => f.endsWith(".sql") && f < "0013_entry_tags.sql").sort()) sql.exec(readFileSync(`migrations/${file}`, "utf8"));
      sql.exec("INSERT INTO categories (id,name,sort_order,visibility,created_at,updated_at) VALUES (1,'工具',1,'public',1,1)");
      sql.exec("INSERT INTO entries (category_id,title,url,sort_order,visibility,created_at,updated_at) VALUES (1,'已有站点','https://example.com/',7,'public',1,1)");
      sql.exec(readFileSync("migrations/0013_entry_tags.sql", "utf8"));
      expect({ ...sql.prepare("SELECT title, sort_order, tags FROM entries").get() }).toEqual({ title: "已有站点", sort_order: 7, tags: "[]" });
    } finally { sql.close(); }
  });
  it("新增和编辑保存标签；旧客户端未传标签时保留，空数组明确清空", async () => {
    const t = await setup();
    try {
      const created = await t.call("/api/admin/entries", "POST", { ...payload, tags: [" Docker ", "docker", "IPv6"] });
      expect(created.status).toBe(201);
      expect(((await created.json()) as EntryChanges).entries[0].tags).toEqual(["Docker", "IPv6"]);
      expect((await t.call("/api/admin/entries/1", "PUT", { ...payload, title: "新标题" })).status).toBe(200);
      expect((await allNavigation(t.env, false)).entries[0].tags).toEqual(["Docker", "IPv6"]);
      const cleared = await t.call("/api/admin/entries/1", "PUT", { ...payload, tags: [] });
      expect(((await cleared.json()) as EntryChanges).entries[0].tags).toEqual([]);
    } finally { t.sql.close(); }
  });
  it("公开站点标签进入访客 API 和快照，旧备注及私密备注不公开；访客不能写标签", async () => {
    const t = await setup();
    try {
      await t.call("/api/admin/entries", "POST", { ...payload, note: "旧公开备注", privateNote: "私密备注", tags: ["Docker"] });
      await t.call("/api/admin/entries", "POST", { ...payload, visibility: "private", tags: ["不可见标签"] });
      await t.call("/api/admin/entries", "POST", { ...payload, subcategory: null, tags: ["未分组标签"] });
      const publicData = await (await t.call("/api/public/navigation", "GET", undefined, false)).json() as any;
      expect(publicData.entries).toHaveLength(1);
      expect(publicData.entries[0].tags).toEqual(["Docker"]);
      expect(publicData.entries[0].note).toBeNull();
      expect(publicData.entries[0]).not.toHaveProperty("privateNote");
      const snapshot = visibleNavigation(await allNavigation(t.env, false), false);
      expect(snapshot.entries).toHaveLength(1);
      expect(snapshot.entries[0].tags).toEqual(["Docker"]);
      expect(snapshot.entries[0].note).toBeNull();
      expect(snapshot.entries[0]).not.toHaveProperty("privateNote");
      expect((await t.call("/api/admin/entries/1", "PUT", { ...payload, tags: ["changed"] }, false)).status).toBe(401);
    } finally { t.sql.close(); }
  });
  it("新表单不传公开备注时保留旧数据，JSON 恢复仍能保留旧备注", async () => {
    const t = await setup();
    try {
      await t.call("/api/admin/entries", "POST", { ...payload, note: "历史数据", tags: ["Docker"] });
      const { note: _note, ...withoutNote } = payload;
      expect((await t.call("/api/admin/entries/1", "PUT", { ...withoutNote, tags: ["IPv6"] })).status).toBe(200);
      const snapshot = await allNavigation(t.env, false);
      expect(snapshot.entries[0].note).toBe("历史数据");
      await t.db.batch(transferStatements(t.db, snapshot, true));
      expect((await allNavigation(t.env, false)).entries[0].note).toBe("历史数据");
    } finally { t.sql.close(); }
  });
  it("非法标签不产生写入；批量移动保留原标签", async () => {
    const t = await setup();
    try {
      expect((await t.call("/api/admin/entries", "POST", { ...payload, tags: "Docker" })).status).toBe(400);
      expect(t.sql.prepare("SELECT COUNT(*) AS count FROM entries").get().count).toBe(0);
      await t.call("/api/admin/entries", "POST", { ...payload, tags: ["Docker"] });
      expect((await t.call("/api/admin/entries/batch", "POST", { action: "move", ids: [1], categoryId: 1, subcategory: null })).status).toBe(200);
      expect((await allNavigation(t.env, false)).entries[0].tags).toEqual(["Docker"]);
    } finally { t.sql.close(); }
  });
  it("备份数据库往返保留标签，覆盖前快照校验也检测标签并发修改", async () => {
    const t = await setup();
    try {
      await t.call("/api/admin/entries", "POST", { ...payload, tags: ["Docker", "需签到"] });
      const snapshot = await allNavigation(t.env, false);
      await t.db.batch(transferStatements(t.db, snapshot, true));
      expect(await allNavigation(t.env, false)).toEqual(snapshot);
      await t.db.batch(transferGuard(t.db, snapshot));
      t.sql.prepare("UPDATE entries SET tags = ? WHERE id = 1").run(JSON.stringify(["IPv6"]));
      await expect(t.db.batch([...transferGuard(t.db, snapshot), ...transferStatements(t.db, snapshot, true)])).rejects.toThrow();
      expect((await allNavigation(t.env, false)).entries[0].tags).toEqual(["IPv6"]);
    } finally { t.sql.close(); }
  });
});
