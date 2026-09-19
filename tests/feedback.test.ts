import { describe, expect, it, vi } from "vitest";
import { feedbackValues, reviewFeedback, submitFeedback } from "../src/feedback";
import worker, { type Env } from "../src/worker";

function environment(options: { status?: string; siteTitle?: string; site?: string | null; admitted?: boolean; category?: boolean; subcategory?: boolean; inserted?: number } = {}) {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const env = { SESSION_TOKEN_PEPPER: "test-feedback-pepper", DB: {
    prepare(sql: string) {
      const statement = { sql, values: [] as unknown[], bind(...values: unknown[]) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes("RETURNING count")) return options.admitted === false ? null : { count: 1 };
          if (sql.includes("FROM visitor_feedback")) return { id: 1, site_title: options.siteTitle, status: options.status ?? "pending", site_url: options.site === undefined ? "https://example.com" : options.site };
          if (sql.includes("FROM subcategories")) return options.subcategory === false ? null : { id: 1 };
          if (sql.includes("FROM categories")) return options.category === false ? null : { id: 1 };
          return null;
        },
        async run() { calls.push(this); return { results: [], meta: { changes: 1 } }; },
      };
      return statement;
    },
    batch: vi.fn(async (statements) => { calls.push(...statements); return [{ meta: { changes: options.inserted ?? 1 } }, { meta: { changes: options.inserted ?? 1 } }]; }),
  } } as unknown as Env;
  return { env, calls };
}
const request = (body: unknown) => new Request("https://nav.example/api/public/feedback", { method: "POST", headers: { origin: "https://nav.example", "content-type": "application/json", "cf-connecting-ip": "192.0.2.1" }, body: JSON.stringify(body) });
const approval = { action: "approve", title: "推荐站点", url: "https://example.com", categoryId: 1, subcategory: "工具", visibility: "private" };

describe("访客留言", () => {
  it("允许纯留言和可选站点，链接单独填写时补充域名标题", () => {
    expect(feedbackValues({ message: " 建议增加工具分类 " })).toEqual({ message: "建议增加工具分类", siteTitle: null, siteUrl: null });
    expect(feedbackValues({ siteTitle: "示例" })).toEqual({ message: "", siteTitle: "示例", siteUrl: null });
    expect(feedbackValues({ siteUrl: "https://example.com" })).toEqual({ message: "", siteTitle: "example.com", siteUrl: "https://example.com/" });
    expect(feedbackValues({ message: "推荐", siteUrl: "https://example.com" })?.siteTitle).toBe("example.com");
    expect(feedbackValues({ message: "推荐", siteTitle: "示例", siteUrl: "https://example.com" })?.siteTitle).toBe("示例");
  });
  it("接受三个字段的任意非空组合", () => {
    for (let mask = 1; mask < 8; mask++) {
      expect(feedbackValues({ message: mask & 1 ? "留言" : "", siteTitle: mask & 2 ? "站名" : "", siteUrl: mask & 4 ? "https://example.com" : "" })).not.toBeNull();
    }
    expect(feedbackValues({})).toBeNull();
    expect(feedbackValues({ message: " ", siteTitle: " ", siteUrl: " " })).toBeNull();
  });
  it("仅站名的建议可以由管理员补全链接再批准", async () => {
    const { env } = environment({ site: null, siteTitle: "示例" });
    expect((await reviewFeedback(env, 1, { ...approval, url: "" })).status).toBe(400);
    expect((await reviewFeedback(env, 1, approval)).status).toBe(200);
    expect(env.DB.batch).toHaveBeenCalledTimes(1);
  });
  it("拒绝空留言、超长输入、非 HTTP URL 及带凭据的 URL", () => {
    for (const payload of [{ message: " " }, { message: "x".repeat(2001) }, { message: "x", siteUrl: "javascript:alert(1)" }, { message: "x", siteUrl: "https://user:password@example.com" }]) expect(feedbackValues(payload)).toBeNull();
  });
  it("提交后只保存留言，不直接创建导航，来源地址仅保存哈希", async () => {
    const { env, calls } = environment();
    expect((await submitFeedback(request({ message: "<script>test</script>" }), env)).status).toBe(201);
    expect(calls.some((call) => call.sql.includes("INSERT INTO entries"))).toBe(false);
    expect(calls.find((call) => call.sql.includes("INSERT INTO visitor_feedback"))?.values.slice(0, 3)).toEqual(["<script>test</script>", null, null]);
    expect(JSON.stringify(calls)).not.toContain("192.0.2.1");
  });
  it("限流拒绝和过大请求不会保存留言", async () => {
    const { env, calls } = environment({ admitted: false });
    expect((await submitFeedback(request({ message: "test" }), env)).status).toBe(429);
    expect((await submitFeedback(request({ message: "x".repeat(17000) }), env)).status).toBe(400);
    expect(calls.some((call) => call.sql.includes("INSERT INTO visitor_feedback"))).toBe(false);
  });
  it("未认证者不能读收件箱、不能审核；跨站不能提交", async () => {
    const { env } = environment();
    const ctx = {} as ExecutionContext;
    expect((await worker.fetch(new Request("https://nav.example/api/admin/feedback"), env, ctx)).status).toBe(401);
    expect((await worker.fetch(new Request("https://nav.example/api/admin/feedback/1", { method: "POST", body: JSON.stringify(approval) }), env, ctx)).status).toBe(401);
    expect((await worker.fetch(new Request("https://nav.example/api/public/feedback", { method: "POST", headers: { origin: "https://other.example" }, body: JSON.stringify({ message: "test" }) }), env, ctx)).status).toBe(403);
    expect((await worker.fetch(new Request("https://nav.example/api/public/feedback"), env, ctx)).status).toBe(404);
  });
  it("批准在同一批次创建站点和更新状态，不自动发布访客留言", async () => {
    const { env, calls } = environment();
    expect((await reviewFeedback(env, 1, approval)).status).toBe(200);
    expect(env.DB.batch).toHaveBeenCalledTimes(1);
    const insert = calls.find((call) => call.sql.includes("INSERT INTO entries"))!;
    expect(insert.values.slice(0, 5)).toEqual([1, "工具", "推荐站点", "https://example.com/", "private"]);
    expect(insert.sql).not.toContain("message");
  });
  it("已处理或同时被审核的记录不能再次新增", async () => {
    const handled = environment({ status: "approved" });
    expect((await reviewFeedback(handled.env, 1, approval)).status).toBe(409);
    expect(handled.env.DB.batch).not.toHaveBeenCalled();
    const raced = environment({ inserted: 0 });
    expect((await reviewFeedback(raced.env, 1, approval)).status).toBe(409);
  });
  it("纯留言可已读或忽略，不可批准建站；拒绝无效目标分类", async () => {
    const plain = environment({ site: null });
    expect((await reviewFeedback(plain.env, 1, approval)).status).toBe(400);
    expect((await reviewFeedback(plain.env, 1, { action: "read" })).status).toBe(200);
    expect((await reviewFeedback(plain.env, 1, { action: "ignore" })).status).toBe(200);
    const missingCategory = environment({ category: false });
    expect((await reviewFeedback(missingCategory.env, 1, approval)).status).toBe(400);
    expect(missingCategory.env.DB.batch).not.toHaveBeenCalled();
    const missingSubcategory = environment({ subcategory: false });
    expect((await reviewFeedback(missingSubcategory.env, 1, approval)).status).toBe(400);
  });
});
