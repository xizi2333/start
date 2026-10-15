export class ApiError extends Error {
  constructor(message:string,readonly status?:number,readonly code?:string) { super(message); }
}

async function readResponse(url: string, options: RequestInit): Promise<{ response: Response; text: string }> {
  const attempts = (options.method ?? "GET").toUpperCase() === "GET" ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    let response: Response | undefined;
    try {
      response = await fetch(url, {
        ...options,
        headers: { "content-type": "application/json", ...(options.headers ?? {}) },
        credentials: "same-origin",
        cache: "no-store",
      });
      return { response, text: await response.text() };
    } catch (caught) {
      if (options.signal?.aborted || (caught instanceof Error && caught.name === "AbortError")) throw caught;
      if (attempt + 1 < attempts && (!response || response.ok)) continue;
      throw new ApiError(response
        ? `${url}（HTTP ${response.status}）响应正文读取失败，可能是传输中断或解码失败，请重试。`
        : `${url} 请求未能完成，请检查网络连接后重试。`);
    }
  }
  throw new ApiError(`${url} 请求未能完成。`);
}

// TypeScript generics do not validate data returned by a server at runtime.
export async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const { response, text } = await readResponse(url, options);
  const context = `${url}（HTTP ${response.status}）`;
  const type = response.headers.get("content-type") ?? "";
  if (!/^application\/(?:[\w.-]+\+)?json\b/i.test(type)) {
    throw new ApiError(`${context} 未返回 JSON 数据。请检查 Worker API 是否启动、API 路由或代理是否正确；仅启动 Vite 无法提供后台接口。`);
  }
  let payload: unknown;
  try { payload = JSON.parse(text); }
  catch { throw new ApiError(`${context} 返回的 JSON 无法解析，请重试并检查接口响应。`); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new ApiError(`${context} 返回的数据格式无效。`);
  const data = payload as Record<string, unknown>;
  if (!response.ok) throw new ApiError(`${context}：${typeof data.error === "string" ? data.error : "请求失败，请稍后重试。"}`,response.status,typeof data.code==="string"?data.code:undefined);
  const path = url.split("?")[0];
  const method = (options.method ?? "GET").toUpperCase();
  const entryMutation = (method === "POST" && (path === "/api/admin/entries" || path === "/api/admin/entries/batch"))
    || (method === "PUT" && /^\/api\/admin\/entries\/\d+$/.test(path))
    || (method === "POST" && /^\/api\/admin\/entries\/\d+\/check-in$/.test(path));
  const requiredArrays = entryMutation ? ["entries", "subcategories"]
    : path === "/api/public/navigation" || path === "/api/admin/navigation" ? ["categories", "subcategories", "entries"]
    : path === "/api/admin/subscriptions" && (!options.method || options.method === "GET") ? ["subscriptions"]
    : path === "/api/admin/reminders" ? ["reminders"] : [];
  for (const key of requiredArrays) {
    if (!Array.isArray(data[key])) throw new ApiError(`${context} 缺少有效的 ${key} 数组，请检查前后端版本是否一致。`);
  }
  if (path === "/api/auth/me" && typeof data.authenticated !== "boolean") throw new ApiError(`${context} 缺少有效的登录状态。`);
  return data as T;
}
