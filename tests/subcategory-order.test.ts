import { describe, expect, it, vi } from "vitest";
import worker, { deleteSubcategory, saveOrder, type Env } from "../src/worker";

function environment() {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const batch = vi.fn(async (_statements: Array<{ sql: string; values: unknown[] }>) => []);
  const env = { DB: { prepare(sql: string) {
    const statement = { sql, values: [] as unknown[], bind(...values: unknown[]) { this.values = values; return this; }, async all() { queries.push(this); return { results: [{ id: 11 }, { id: 12 }] }; } };
    return statement;
  }, batch } } as unknown as Env;
  return { env, queries, batch };
}

describe("子分类排序", () => {
  it("仅更新指定分类内的完整子分类序列", async () => {
    const { env, queries, batch } = environment();
    expect((await saveOrder(env, "subcategories", [12, 11], 3)).status).toBe(200);
    expect(queries[0].sql).toContain("FROM subcategories WHERE category_id = ?");
    expect(queries[0].values).toEqual([3]);
    const statements = batch.mock.calls[0][0];
    expect(statements.map((item) => item.values)).toEqual([[1, 12], [2, 11]]);
    expect(statements.every((item) => item.sql.startsWith("UPDATE subcategories SET sort_order"))).toBe(true);
  });
  it("拒绝遗漏或混入其他分类的 ID，不执行写入", async () => {
    const { env, batch } = environment();
    expect((await saveOrder(env, "subcategories", [11], 3)).status).toBe(400);
    expect((await saveOrder(env, "subcategories", [11, 99], 3)).status).toBe(400);
    expect(batch).not.toHaveBeenCalled();
  });
  it("访客不能调用排序接口", async () => {
    const { env } = environment();
    const response = await worker.fetch(new Request("https://nav.example/api/admin/subcategories/reorder", { method: "POST", headers: { origin: "https://nav.example" }, body: JSON.stringify({ categoryId: 3, ids: [12, 11] }) }), env, {} as ExecutionContext);
    expect(response.status).toBe(401);
  });

  it("删除空子分类仅删除该子分类，不删除站点", async () => {
    const queries: string[] = [];
    const env = { DB: { prepare(sql: string) { queries.push(sql); return { bind: () => ({ run: async () => ({ meta: { changes: 1 } }) }) }; } } } as unknown as Env;
    expect((await deleteSubcategory(env, 12)).status).toBe(200);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("NOT EXISTS");
    expect(queries[0]).not.toContain("DELETE FROM entries");
  });

  it("有站点的子分类拒绝删除，不存在的子分类返回 404", async () => {
    for (const existing of [true, false]) {
      const env = { DB: { prepare() { return { bind: () => ({ run: async () => ({ meta: { changes: 0 } }), first: async () => existing ? { id: 12 } : null }) }; } } } as unknown as Env;
      expect((await deleteSubcategory(env, 12)).status).toBe(existing ? 409 : 404);
    }
  });

  it("访客不能删除子分类", async () => {
    const { env } = environment();
    expect((await worker.fetch(new Request("https://nav.example/api/admin/subcategories/12", { method: "DELETE", headers: { origin: "https://nav.example" } }), env, {} as ExecutionContext)).status).toBe(401);
  });
});
