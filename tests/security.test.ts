import { describe, expect, it } from "vitest";
import { allNavigation, sameOrigin, type Env } from "../src/worker";

describe("公开数据与请求来源", () => {
  it("跨站写请求不会通过同源校验", () => {
    expect(sameOrigin(new Request("https://nav.example.com/api/admin/entries", { headers: { origin: "https://evil.example" } }))).toBe(false);
    expect(sameOrigin(new Request("https://nav.example.com/api/admin/entries", { headers: { origin: "https://nav.example.com" } }))).toBe(true);
  });

  it("公开导航查询同时限制分类和条目可见性", async () => {
    const queries: string[] = [];
    const database = {
      prepare(query: string) {
        queries.push(query);
        return { all: async () => query.startsWith("SELECT id, name") ? { results: [{ id: 1, name: "公开", sort_order: 1, visibility: "public" }] } : { results: [{ id: 3, category_id: 1, subcategory: null, title: "站点", url: "https://example.com", icon: "🔗", note: null, visibility: "public", sort_order: 1, reminder_interval_days: null, next_reminder_at: null, last_checked_at: null }] } };
      },
    } as unknown as D1Database;
    const navigation = await allNavigation({ DB: database } as Env, true);
    expect(navigation.entries).toHaveLength(1);
    expect(queries.join(" ")).toContain("e.visibility = 'public' AND c.visibility = 'public'");
    expect(queries.join(" ")).toContain("e.subcategory IS NOT NULL AND TRIM(e.subcategory) <> ''");
    expect(navigation.entries[0]).not.toHaveProperty("privateNote");
  });
});
