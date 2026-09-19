import { describe, expect, it, vi } from "vitest";
import worker, { saveOrder, type Env } from "../src/worker";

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
});
