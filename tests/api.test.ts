import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api";

afterEach(() => vi.unstubAllGlobals());
const respond = (response: Response) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

describe("API 响应边界校验", () => {
  it("HTTP 200 的 HTML 首页不会被吞成空对象", async () => {
    respond(new Response("<!doctype html><html>首页</html>", { headers: { "content-type": "text/html" } }));
    await expect(api("/api/public/navigation")).rejects.toThrow("/api/public/navigation（HTTP 200） 未返回 JSON");
  });
  it("拒绝损坏 JSON、null 和非对象响应", async () => {
    for (const body of ["{", "null", "[]", "true"]) {
      respond(new Response(body, { headers: { "content-type": "application/json" } }));
      await expect(api("/api/admin/navigation")).rejects.toThrow();
    }
  });
  it("导航和提醒数组缺失时在赋值给页面状态之前拒绝", async () => {
    for (const path of ["/api/admin/navigation", "/api/public/navigation", "/api/admin/subscriptions", "/api/admin/reminders"]) {
      respond(Response.json({})); await expect(api(path)).rejects.toThrow("数组");
    }
    respond(Response.json({ categories: [], entries: [], subcategories: null }));
    await expect(api("/api/admin/navigation")).rejects.toThrow("subcategories");
  });
  it("正常空导航仍可加载，保留后端错误和接口地址", async () => {
    const empty = { categories: [], subcategories: [], entries: [] };
    respond(Response.json(empty)); expect(await api("/api/public/navigation")).toEqual(empty);
    respond(Response.json({ error: "需要管理员登录。" }, { status: 401 }));
    await expect(api("/api/admin/navigation")).rejects.toThrow("/api/admin/navigation（HTTP 401）：需要管理员登录。");
  });
  it("无效登录状态不会被当成已登出，写入响应无需列表数组", async () => {
    respond(Response.json({})); await expect(api("/api/auth/me")).rejects.toThrow("登录状态");
    respond(Response.json({ ok: true })); expect(await api("/api/admin/subscriptions", { method: "POST" })).toEqual({ ok: true });
  });
});
