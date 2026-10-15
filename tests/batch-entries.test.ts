import { describe, expect, it, vi } from "vitest";
import { batchEntries, type Env } from "../src/worker";

function environment(ids = [1, 2], category = true, subcategory = true) {
  const updates: Array<{ query: string; values: unknown[] }> = [];
  const batch = vi.fn(async (statements) => { updates.push(...statements); return []; });
  const env = { DB: {
    prepare(query: string) {
      const statement = { query, values: [] as unknown[], bind(...values: unknown[]) { this.values = values; return this; },
        async all() { return { results: ids.map((id) => query.startsWith("SELECT e.*") ? { id, category_id: 3, subcategory: null, title: `站点 ${id}`, url: "https://example.com/", icon: "", visibility: "private", sort_order: 4 + id, subcategory_id: null } : { id }) }; },
        async first() { return query.includes("MAX") ? { max: 4 } : query.includes("FROM subcategories") ? (subcategory ? { id: 1 } : null) : category ? { id: 1 } : null; } };
      return statement;
    }, batch,
  } } as unknown as Env;
  return { env, updates, batch };
}

describe("批量整理", () => {
  it("批量修改可见性仅更新选中站点", async () => {
    const { env, updates, batch } = environment();
    expect((await batchEntries(env, { ids: [1, 2], action: "visibility", visibility: "private" })).status).toBe(200);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(updates.map((update) => [update.values[0], update.values[2]])).toEqual([["private", 1], ["private", 2]]);
  });
  it("移动追加到目标分类末尾且不修改可见性", async () => {
    const { env, updates } = environment();
    const response = await batchEntries(env, { ids: [1, 2], action: "move", categoryId: 3, subcategory: null });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, count: 2, entries: [{ id: 1, categoryId: 3, subcategory: null, sortOrder: 5 }, { id: 2, categoryId: 3, subcategory: null, sortOrder: 6 }], subcategories: [] });
    expect(updates.map((update) => update.values.slice(0, 3))).toEqual([[3, null, 5], [3, null, 6]]);
    expect(updates[0].query).not.toContain("visibility");
  });
  it("拒绝空选择、重复 ID、超限和不存在的站点，不产生部分写入", async () => {
    const { env, batch } = environment();
    for (const ids of [[], [1, 1], Array.from({ length: 51 }, (_, index) => index + 1), [1, 2, 3]]) {
      expect((await batchEntries(env, { ids, action: "visibility", visibility: "public" })).status).toBeGreaterThanOrEqual(400);
    }
    expect(batch).not.toHaveBeenCalled();
  });
  it("拒绝不存在的分类、错误子分类及非法可见性", async () => {
    for (const [category, subcategory] of [[false, true], [true, false]]) {
      const { env, batch } = environment([1, 2], category, subcategory);
      expect((await batchEntries(env, { ids: [1, 2], action: "move", categoryId: 3, subcategory: "tools" })).status).toBe(400);
      expect(batch).not.toHaveBeenCalled();
    }
    const { env, batch } = environment();
    expect((await batchEntries(env, { ids: [1, 2], action: "visibility", visibility: "invalid" })).status).toBe(400);
    expect(batch).not.toHaveBeenCalled();
  });
});
