import { describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker";
import type { EntryChanges } from "../src/shared";

function environment(ungrouped = false) {
  const calls: Array<{ query: string; values: unknown[] }> = [];
  const env = { SESSION_TOKEN_PEPPER: "test-entry-pepper", DB: {
    prepare(query: string) {
      const statement = { query, values: [] as unknown[], bind(...values: unknown[]) { this.values = values; return this; },
        async first() { calls.push(this); return query.includes("admin_sessions") ? { expires_at: Date.now() + 60_000 } : { max: 8 }; },
        async run() { calls.push(this); return { meta: { last_row_id: 9, changes: 1 } }; },
        async all() {
          calls.push(this);
          return { results: [{ id: this.values[0], category_id: 2, subcategory: ungrouped ? null : "工具", title: "已保存站点", url: "https://example.com/", icon: "", note: null, private_note: "私密备注", visibility: "private", sort_order: 9,
            reminder_interval_days: 1, reminder_mode: "calendar", next_reminder_at: 123, last_checked_at: 50, subcategory_id: ungrouped ? null : 3, subcategory_sort_order: ungrouped ? null : 2 }] };
        },
      };
      return statement;
    },
  } } as unknown as Env;
  return { env, calls };
}

const payload = { categoryId: 2, subcategory: "工具", title: " 输入站名 ", url: "https://example.com", icon: "", note: "", privateNote: "私密备注", visibility: "private", reminderIntervalDays: 1 };
const request = (path: string, method: string, options: { cookie?: boolean; origin?: string } = {}) => new Request(`https://nav.example${path}`, {
  method, headers: { origin: options.origin ?? "https://nav.example", ...(options.cookie === false ? {} : { cookie: "nav_admin_session=test-session" }) }, body: JSON.stringify(payload),
});

describe("站点保存返回增量数据", () => {
  it("新增返回实际保存的站点及子分类，并保留 id 和 201 状态", async () => {
    const { env, calls } = environment();
    const response = await worker.fetch(request("/api/admin/entries", "POST"), env, {} as ExecutionContext);
    expect(response.status).toBe(201);
    const result = await response.json() as EntryChanges & { id: number };
    expect(result.id).toBe(9);
    expect(result.entries).toEqual([expect.objectContaining({ id: 9, title: "已保存站点", sortOrder: 9, privateNote: "私密备注", nextReminderAt: 123, lastCheckedAt: 50 })]);
    expect(result.subcategories).toEqual([{ id: 3, categoryId: 2, name: "工具", sortOrder: 2 }]);
    expect(calls.filter((call) => call.query.startsWith("SELECT e.*"))).toHaveLength(1);
    expect(calls.at(-1)?.values).toEqual([9]);
  });

  it("编辑返回对应站点的最终状态，未分组不产生虚假子分类", async () => {
    const { env, calls } = environment(true);
    const response = await worker.fetch(request("/api/admin/entries/5", "PUT"), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    const result = await response.json() as EntryChanges & { ok: boolean };
    expect(result.ok).toBe(true);
    expect(result.entries).toEqual([expect.objectContaining({ id: 5, subcategory: null, sortOrder: 9, reminderMode: "calendar" })]);
    expect(result.subcategories).toEqual([]);
    expect(calls.at(-1)?.values).toEqual([5]);
  });

  it("增量响应仍受登录和同源检查保护", async () => {
    const { env, calls } = environment();
    expect((await worker.fetch(request("/api/admin/entries", "POST", { cookie: false }), env, {} as ExecutionContext)).status).toBe(401);
    expect(calls).toHaveLength(0);
    expect((await worker.fetch(request("/api/admin/entries/5", "PUT", { origin: "https://other.example" }), env, {} as ExecutionContext)).status).toBe(403);
    expect(calls.every((call) => call.query.includes("admin_sessions"))).toBe(true);
  });

  it("签到返回保存后的时间与提醒状态，无需重新读取完整导航", async () => {
    const { env, calls } = environment();
    const response = await worker.fetch(request("/api/admin/entries/5/check-in", "POST"), env, {} as ExecutionContext);
    expect(response.status).toBe(200);
    const result = await response.json() as EntryChanges & { ok: boolean };
    expect(result.ok).toBe(true);
    expect(result.entries).toEqual([expect.objectContaining({ id: 5, nextReminderAt: 123, lastCheckedAt: 50 })]);
    expect(calls.at(-1)?.values).toEqual([5]);
    expect(calls.some((call) => call.query.includes("UPDATE entries SET last_checked_at"))).toBe(true);
  });
});
