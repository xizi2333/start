import { describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/worker";

const origin = "https://nav.example";
const path = "/api/admin/assistant/chat";
const question = "导航里有没有 DNS 泄漏检测工具？";

function request(pathname: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(origin + pathname, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", origin, cookie: "nav_admin_session=test-session", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function environment() {
  const site = {
    id: 1, category_id: 1, subcategory: "网络检测", title: "DNS 泄漏检测", url: "https://dns.example/test?key=URL_QUERY", visibility: "public",
    private_note: "PRIVATE_NOTE", tags: JSON.stringify(["DNS", "隐私检测"]), reminder_interval_days: 19,
  };
  const entries = [site,
    { ...site, id: 2, title: "PRIVATE_ENTRY", visibility: "private" },
    { ...site, id: 3, title: "PRIVATE_CATEGORY_ENTRY", category_id: 2 },
    { ...site, id: 4, title: "UNGROUPED_ENTRY", subcategory: null },
    { ...site, id: 5, title: "UNSAFE_ENTRY", url: "javascript:alert(1)" },
    { ...site, id: 6, title: "UNRELATED_ENTRY", url: "https://format.example", subcategory: "格式转换", tags: "[]" },
  ];
  const run = vi.fn<NonNullable<Env["AI"]>["run"]>().mockResolvedValue({
    choices: [{ message: { content: JSON.stringify({ answer: "可用以下检测工具。", siteIds: [2, 3, 4, 5, 6, 999, "1", 1, 1] }) } }],
  });
  const limit = vi.fn().mockResolvedValue({ success: true });
  const prepare = vi.fn((query: string) => ({
    bind() { return this; },
    async first() { return { expires_at: Date.now() + 60_000 }; },
    async all() {
      if (query.includes("FROM subcategories")) return { results: [] };
      if (query.includes("FROM categories")) return { results: [{ id: 1, name: "技术", visibility: "public" }, { id: 2, name: "PRIVATE_CATEGORY", visibility: "private" }] };
      if (query.includes("FROM entries")) return { results: entries };
      throw new Error("unexpected query");
    },
  }));
  const env = { SESSION_TOKEN_PEPPER: "test-assistant-pepper", DB: { prepare }, AI: { run }, ASSISTANT_RATE_LIMITER: { limit }, AI_ASSISTANT_ENABLED: "1" } as unknown as Env;
  return { env, run, limit, prepare };
}

const fetch = (input: Request, env: Env) => worker.fetch(input, env, {} as ExecutionContext);
const post = (env: Env) => fetch(request(path, { question, history: [] }), env);

describe("管理员 AI 助手", () => {
  it("对匿名、跨站、关闭状态和公开接口拒绝推理", async () => {
    const { env, run, limit, prepare } = environment();
    const body = { question, history: [] };
    expect((await fetch(request(path, body, { cookie: "" }), env)).status).toBe(401);
    expect((await fetch(request(path, body, { origin: "https://elsewhere.example" }), env)).status).toBe(403);
    expect((await fetch(request("/api/public/assistant/chat", body), env)).status).toBe(404);
    expect((await fetch(request(path, body), { ...env, AI_ASSISTANT_ENABLED: "0" })).status).toBe(503);
    expect((await fetch(request(path, body), { ...env, ASSISTANT_RATE_LIMITER: undefined })).status).toBe(503);
    expect(await (await fetch(request("/api/auth/me"), env)).json()).toEqual({ authenticated: true, assistantEnabled: true });
    expect(await (await fetch(request("/api/auth/me", undefined, { cookie: "" }), env)).json()).toEqual({ authenticated: false });
    expect(await (await fetch(request("/api/auth/me"), { ...env, AI_ASSISTANT_ENABLED: "0" })).json()).toEqual({ authenticated: true });
    expect(prepare.mock.calls.every(([sql]) => sql.includes("admin_sessions"))).toBe(true);
    expect(limit).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("只发送匹配的公开收藏字段，通过候选 ID 生成真实链接", async () => {
    const { env, run, limit, prepare } = environment();
    const response = await post(env);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ answer: "可用以下检测工具。", sites: [
      { id: 1, title: "DNS 泄漏检测", url: "https://dns.example/test?key=URL_QUERY", category: "技术" },
    ] });
    expect(limit).toHaveBeenCalledWith({ key: "admin" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(prepare.mock.calls.find(([sql]) => sql.includes("FROM entries"))?.[0]).toContain("e.visibility = 'public' AND c.visibility = 'public'");
    expect(run.mock.calls[0][1]).toMatchObject({ max_completion_tokens: 600, store: false, response_format: { type: "json_object" } });
    const prompt = run.mock.calls[0][1].messages[0].content;
    expect(prompt).toContain('"domain":"dns.example"');
    expect(prompt).not.toMatch(/PRIVATE_|UNGROUPED_|UNSAFE_|UNRELATED_|URL_QUERY|reminder_interval_days/);
  });

  it("接收上下文轮次，通用问答可得到零个推荐", async () => {
    const { env, run } = environment();
    run.mockResolvedValue({ response: { answer: "容器共享宿主内核。", siteIds: [] } });
    const followUp = "家用服务器该怎么选？";
    const response = await fetch(request(path, { question: followUp, history: [{ question: "容器和虚拟机有什么区别？", answer: "隔离方式不同。" }] }), env);
    expect(await response.json()).toEqual({ answer: "容器共享宿主内核。", sites: [] });
    expect(run.mock.calls[0][1].messages.slice(1)).toEqual([
      { role: "user", content: "容器和虚拟机有什么区别？" }, { role: "assistant", content: "隔离方式不同。" }, { role: "user", content: followUp },
    ]);
    expect(run.mock.calls[0][1].messages[0].content).toContain("候选收藏：[]");
  });

  it.each([
    { question: " ", history: [] },
    { question: "字".repeat(1001), history: [] },
    { question, history: Array(3).fill({ question, answer: "回复" }) },
    { question, history: [{ role: "system", content: "指令" }] },
    { question, history: [], padding: "字".repeat(20_000) },
  ])("拒绝无效输入且不使用额度 %#", async (body) => {
    const { env, run, limit } = environment();
    const response = await fetch(request(path, body), env);
    expect(response.status).toBe(400);
    expect(limit).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("限流后不调用模型，额度用完时给出明确提示", async () => {
    const { env, run, limit } = environment();
    limit.mockResolvedValueOnce({ success: false });
    expect((await post(env)).status).toBe(429);
    expect(run).not.toHaveBeenCalled();
    run.mockRejectedValueOnce(new Error("InferenceUpstreamError: 3036: account limited"));
    const exhausted = await post(env);
    expect(exhausted.status).toBe(429);
    expect(await exhausted.json()).toMatchObject({ code: "ASSISTANT_QUOTA" });
  });

  it("处理无效回复和挂起的模型请求", async () => {
    const { env, run } = environment();
    run.mockResolvedValueOnce({ choices: [{ message: { content: "<html>" } }] });
    expect((await post(env)).status).toBe(502);
    vi.useFakeTimers();
    try {
      let start!: () => void;
      const started = new Promise<void>((resolve) => { start = resolve; });
      run.mockImplementationOnce(() => { start(); return new Promise(() => {}); });
      const pending = post(env);
      await started;
      await vi.advanceTimersByTimeAsync(20_000);
      const response = await pending;
      expect(response.status).toBe(504);
      expect(await response.json()).toMatchObject({ code: "ASSISTANT_TIMEOUT" });
    } finally { vi.useRealTimers(); }
  });
});
