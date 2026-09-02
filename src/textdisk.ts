import { hasActiveSession, type AuthConfig } from "./auth";

export interface TextdiskEnv extends AuthConfig {
  DB: D1Database;
  ASSETS: Fetcher;
}

type DbRow = Record<string, unknown>;

const ADMIN_PAGE = "/admin/textdisk/index.html";
const MAX_PATH_LENGTH = 512;
const MAX_TOKEN_LENGTH = 128;
const MAX_CONTENT_LENGTH = 2_000_000;
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function text(value: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(String(value), {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", ...headers },
  });
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: JSON_HEADERS });
}

function error(message: string, status: number): Response {
  return json({ error: message }, status);
}

function isFolder(path: string): boolean {
  return path.endsWith("/");
}

function sanitizePath(path: string): string {
  if (!path) return "";
  const parts = path.split("/");
  if (path.length > MAX_PATH_LENGTH || path.startsWith("/") || path.includes("\\") || path.includes("|")
    || parts.some((part, index) => !part && index !== parts.length - 1 || part === "." || part === "..")) {
    throw new Error("非法文件名");
  }
  return path;
}

function decodePath(value: string): string {
  try {
    return sanitizePath(decodeURIComponent(value));
  } catch {
    throw new Error("非法文件名");
  }
}

function sanitizeToken(token: string): string {
  if (!token || token.length > MAX_TOKEN_LENGTH || !/^[A-Za-z0-9._~-]+$/.test(token)) throw new Error("Token 无效");
  return token;
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return Boolean(origin) && origin === new URL(request.url).origin;
}

function requireSameOrigin(request: Request): Response | null {
  return sameOrigin(request) ? null : error("请求来源无效。", 403);
}

function baseName(path: string): string {
  const parts = path.split("/");
  return isFolder(path) ? `${parts[parts.length - 2]}/` : parts[parts.length - 1];
}

function likePrefix(path: string): string {
  return `${path.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
}

async function getFileList(env: TextdiskEnv): Promise<Array<{ name: string; isFolder: boolean }>> {
  const result = await env.DB.prepare("SELECT path, is_folder FROM textdisk_files ORDER BY path").all<DbRow>();
  return result.results.map((row) => ({ name: String(row.path), isFolder: Number(row.is_folder) === 1 }));
}

async function getFileContent(env: TextdiskEnv, filename: string): Promise<string> {
  const row = await env.DB.prepare("SELECT content FROM textdisk_files WHERE path = ? AND is_folder = 0").bind(filename).first<DbRow>();
  return String(row?.content ?? "");
}

async function saveFileContent(env: TextdiskEnv, filename: string, content: string): Promise<void> {
  if (content.length > MAX_CONTENT_LENGTH) throw new Error("文件内容过大");
  const result = await env.DB.prepare("UPDATE textdisk_files SET content = ?, updated_at = unixepoch() WHERE path = ? AND is_folder = 0")
    .bind(content, filename).run();
  if (result.meta.changes === 0) throw new Error("文件不存在，请先创建文件");
}

async function createNewFile(env: TextdiskEnv, filename: string): Promise<void> {
  await env.DB.prepare("INSERT INTO textdisk_files (path, is_folder, content, token, created_at, updated_at) VALUES (?, 0, '', NULL, unixepoch(), unixepoch())")
    .bind(filename).run();
}

async function createNewFolder(env: TextdiskEnv, filename: string): Promise<void> {
  await env.DB.prepare("INSERT INTO textdisk_files (path, is_folder, content, token, created_at, updated_at) VALUES (?, 1, NULL, NULL, unixepoch(), unixepoch())")
    .bind(filename).run();
}

async function deleteFile(env: TextdiskEnv, filename: string): Promise<void> {
  if (isFolder(filename)) {
    await env.DB.prepare("DELETE FROM textdisk_files WHERE path = ? OR path LIKE ? ESCAPE '\\'")
      .bind(filename, likePrefix(filename)).run();
    return;
  }
  await env.DB.prepare("DELETE FROM textdisk_files WHERE path = ?").bind(filename).run();
}

async function renameFile(env: TextdiskEnv, oldName: string, requestedName: string): Promise<void> {
  const rows = (await env.DB.prepare("SELECT path, is_folder FROM textdisk_files").all<DbRow>()).results;
  const oldRow = rows.find((row) => String(row.path) === oldName);
  if (!oldRow) throw new Error("文件或文件夹不存在");

  const folder = Number(oldRow.is_folder) === 1;
  const newName = folder && !requestedName.endsWith("/") ? `${requestedName}/` : requestedName;
  sanitizePath(newName);
  if (oldName === newName) return;
  if (folder && newName.startsWith(oldName)) throw new Error("不能将文件夹移动到自身或其子文件夹中");

  const sourcePrefix = folder ? oldName : "";
  const moving = rows
    .map((row) => String(row.path))
    .filter((path) => path === oldName || (folder && path.startsWith(sourcePrefix)));
  const replacements = moving.map((path) => ({ oldPath: path, newPath: folder ? newName + path.slice(sourcePrefix.length) : newName }));
  const movingSet = new Set(moving);
  if (replacements.some(({ newPath }) => rows.some((row) => !movingSet.has(String(row.path)) && String(row.path) === newPath))) {
    throw new Error("目标名称已存在");
  }

  await env.DB.batch(replacements.map(({ oldPath, newPath }) => env.DB.prepare("UPDATE textdisk_files SET path = ?, updated_at = unixepoch() WHERE path = ?")
    .bind(newPath, oldPath)));
}

async function moveItem(env: TextdiskEnv, itemName: string, targetFolder: string): Promise<void> {
  const target = targetFolder ? (targetFolder.endsWith("/") ? targetFolder : `${targetFolder}/`) : "";
  if (isFolder(itemName) && target.startsWith(itemName)) throw new Error("不能将文件夹移动到自身或其子文件夹中");
  const newPath = `${target}${baseName(itemName)}`;
  sanitizePath(newPath);
  await renameFile(env, itemName, newPath);
}

async function getFileToken(env: TextdiskEnv, filename: string): Promise<string> {
  const row = await env.DB.prepare("SELECT token FROM textdisk_files WHERE path = ? AND is_folder = 0").bind(filename).first<DbRow>();
  return String(row?.token ?? "");
}

async function saveFileToken(env: TextdiskEnv, filename: string, customToken: string): Promise<string> {
  const existing = await env.DB.prepare("SELECT is_folder FROM textdisk_files WHERE path = ?").bind(filename).first<DbRow>();
  if (!existing || Number(existing.is_folder) === 1) throw new Error("文件不存在");
  const token = sanitizeToken(customToken || crypto.randomUUID());
  await env.DB.prepare("UPDATE textdisk_files SET token = ?, updated_at = unixepoch() WHERE path = ? AND is_folder = 0")
    .bind(token, filename).run();
  return token;
}

async function adminApi(request: Request, env: TextdiskEnv, url: URL): Promise<Response> {
  if (!(await hasActiveSession(request, env))) return error("需要管理员登录。", 401);
  if (request.method !== "GET") {
    const originError = requireSameOrigin(request);
    if (originError) return originError;
  }

  if (request.method === "GET" && url.searchParams.get("action") === "get_tree") return json(await getFileList(env));
  if (request.method === "GET" && url.searchParams.get("action") === "get_content") {
    const filename = sanitizePath(url.searchParams.get("file") ?? "");
    if (!filename || isFolder(filename)) return error("文件名无效。", 400);
    return text(await getFileContent(env, filename));
  }

  if (request.method === "POST" && request.headers.has("X-File-Name")) {
    let filename: string;
    try {
      filename = decodePath(request.headers.get("X-File-Name") ?? "");
    } catch (caught) {
      return error(caught instanceof Error ? caught.message : "文件名无效。", 400);
    }
    if (!filename || isFolder(filename)) return error("文件名无效。", 400);
    const content = await request.text();
    try {
      await saveFileContent(env, filename, content);
      return text("保存成功");
    } catch (caught) {
      return error(caught instanceof Error ? caught.message : "保存失败。", 400);
    }
  }

  if (request.method !== "POST") return error("未找到接口。", 404);
  const command = await request.text();
  try {
    if (command.startsWith("FILE_TOKEN|")) {
      const [, filename, customToken = ""] = command.split("|");
      if (!filename) return error("缺少文件名", 400);
      return text(await saveFileToken(env, sanitizePath(filename), customToken.trim()));
    }
    if (command.startsWith("GET_TOKEN|")) {
      const [, filename] = command.split("|");
      if (!filename) return error("缺少文件名", 400);
      return text((await getFileToken(env, sanitizePath(filename))) || "该文件未生成Token");
    }
    if (!command.startsWith("FILE_OP|")) return error("未找到接口。", 404);

    const [, operation, ...args] = command.split("|");
    if (operation === "new") {
      const filename = sanitizePath(`${args[1] ?? ""}${args[0]?.trim() ?? ""}`);
      if (!filename) return error("文件名不能为空", 400);
      await createNewFile(env, filename);
      return json({ success: true, path: filename });
    }
    if (operation === "newfolder") {
      const name = args[0]?.trim() ?? "";
      if (!name) return error("文件夹名不能为空", 400);
      const filename = sanitizePath(`${args[1] ?? ""}${name.endsWith("/") ? name : `${name}/`}`);
      await createNewFolder(env, filename);
      return json({ success: true, path: filename });
    }
    if (operation === "delete") {
      await deleteFile(env, sanitizePath(args[0] ?? ""));
      return text("删除成功");
    }
    if (operation === "rename") {
      await renameFile(env, sanitizePath(args[0] ?? ""), sanitizePath(args[1]?.trim() ?? ""));
      return text("重命名成功");
    }
    if (operation === "move") {
      await moveItem(env, sanitizePath(args[0] ?? ""), sanitizePath(args[1] ?? ""));
      return text("移动成功");
    }
    return error("未知操作", 400);
  } catch (caught) {
    return error(caught instanceof Error ? caught.message : "操作失败。", 400);
  }
}

export async function textdiskAdmin(request: Request, env: TextdiskEnv): Promise<Response> {
  const url = new URL(request.url);
  const isApiRequest = request.method !== "GET" || url.searchParams.has("action") || url.searchParams.has("file") || request.headers.has("X-File-Name");
  if (!isApiRequest) {
    if (!(await hasActiveSession(request, env))) {
      const loginUrl = new URL("/admin", request.url);
      loginUrl.searchParams.set("next", "/admin/textdisk/");
      return Response.redirect(loginUrl, 302);
    }
    return env.ASSETS.fetch(new Request(new URL(ADMIN_PAGE, request.url), { headers: { accept: "text/html" } }));
  }
  return adminApi(request, env, url);
}

export async function textdiskShare(request: Request, env: TextdiskEnv): Promise<Response> {
  if (request.method !== "GET") return text("Not Found", 404);
  const prefix = "/textdisk/";
  const raw = new URL(request.url).pathname.slice(prefix.length);
  const separator = raw.indexOf("/");
  if (separator <= 0 || separator === raw.length - 1) return text("格式错误：/textdisk/<Token>/<路径>/<文件名>", 400);

  try {
    const token = sanitizeToken(decodeURIComponent(raw.slice(0, separator)));
    const filename = decodePath(raw.slice(separator + 1));
    if (!filename || isFolder(filename)) throw new Error("文件名无效");
    const row = await env.DB.prepare("SELECT content FROM textdisk_files WHERE path = ? AND token = ? AND is_folder = 0")
      .bind(filename, token).first<DbRow>();
    return row ? text(row.content ?? "", 200, { "cache-control": "no-store" }) : text("Token无效或文件不存在", 403);
  } catch (caught) {
    return text(caught instanceof Error ? caught.message : "访问失败", 400);
  }
}
