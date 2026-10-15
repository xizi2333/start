import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api";

afterEach(() => vi.unstubAllGlobals());
const respond = (response: Response) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));

describe("API 响应边界校验", () => {
  it("GET 正文读取中断时仅重试一次", async () => {
    const broken = new Response(null, { headers: { "content-type": "application/json" } });
    vi.spyOn(broken, "text").mockRejectedValue(new TypeError("terminated"));
    const fetcher = vi.fn().mockResolvedValueOnce(broken).mockResolvedValueOnce(Response.json({ subscriptions: [] }));
    vi.stubGlobal("fetch", fetcher);
    expect(await api("/api/admin/subscriptions")).toEqual({ subscriptions: [] });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("持续读取失败与 JSON 格式损坏分别报告，不无限重试", async () => {
    const broken = new Response(null, { headers: { "content-type": "application/json" } });
    vi.spyOn(broken, "text").mockRejectedValue(new TypeError("decode failed"));
    const fetcher = vi.fn().mockResolvedValue(broken); vi.stubGlobal("fetch", fetcher);
    await expect(api("/api/admin/subscriptions")).rejects.toThrow("响应正文读取失败");
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockClear().mockResolvedValue(new Response("{", { headers: { "content-type": "application/json" } }));
    await expect(api("/api/admin/subscriptions")).rejects.toThrow("JSON 无法解析");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("只重试 GET 网络错误，写入和主动取消不重发", async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError("network error")); vi.stubGlobal("fetch", fetcher);
    await expect(api("/api/admin/subscriptions")).rejects.toThrow("网络连接");
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockClear();
    await expect(api("/api/admin/subscriptions", { method: "POST", body: "{}" })).rejects.toThrow("网络连接");
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockClear().mockRejectedValue(new DOMException("cancelled", "AbortError"));
    await expect(api("/api/admin/subscriptions")).rejects.toThrow("cancelled");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("HTTP 错误不自动重试", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ error: "需要登录" }, { status: 401 })); vi.stubGlobal("fetch", fetcher);
    await expect(api("/api/admin/subscriptions")).rejects.toThrow("需要登录");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("保留结构化 HTTP 状态和业务错误码供特定调用方处理",async()=>{
    respond(Response.json({error:"来源不可用",code:"ICON_SOURCE_UNAVAILABLE"},{status:502}));
    await expect(api("/api/admin/site-icons",{method:"POST",body:"{}"})).rejects.toMatchObject({status:502,code:"ICON_SOURCE_UNAVAILABLE"});
  });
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

  it("站点保存、签到和批量整理必须返回增量数组，删除保留原响应", async () => {
    for (const [path, method] of [["/api/admin/entries", "POST"], ["/api/admin/entries/1", "PUT"], ["/api/admin/entries/batch", "POST"], ["/api/admin/entries/1/check-in", "POST"]]) {
      respond(Response.json({ ok: true }));
      await expect(api(path, { method })).rejects.toThrow("entries 数组");
      respond(Response.json({ entries: [], subcategories: null }));
      await expect(api(path, { method })).rejects.toThrow("subcategories 数组");
      const result = { ok: true, entries: [], subcategories: [] };
      respond(Response.json(result));
      expect(await api(path, { method })).toEqual(result);
    }
    for (const [path, method] of [["/api/admin/entries/1", "DELETE"]]) {
      respond(Response.json({ ok: true }));
      expect(await api(path, { method })).toEqual({ ok: true });
    }
  });
});
