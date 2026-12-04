import { hasActiveSession, type AuthConfig } from "./auth";
import { readLimited } from "./image-library";
import {
  TRANSFER_FILE_LIMIT, TRANSFER_PART_SIZE, TRANSFER_SHARE_HOURS, transferPartCount, transferPartSize,
  type TransferFile, type TransferList, type TransferStatus,
} from "./file-transfer-shared";

interface TransferObject { size: number; etag: string; }
interface UploadedPart { partNumber: number; etag: string; }
interface Multipart {
  uploadId: string;
  uploadPart(partNumber: number, value: ReadableStream): Promise<UploadedPart>;
  complete(parts: UploadedPart[]): Promise<TransferObject>;
  abort(): Promise<void>;
}

export interface TransferBucket {
  head(key: string): Promise<TransferObject | null>;
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<(TransferObject & { body: ReadableStream }) | null>;
  put(key: string, value: ReadableStream | Uint8Array): Promise<TransferObject>;
  delete(key: string): Promise<void>;
  createMultipartUpload(key: string): Promise<Multipart>;
  resumeMultipartUpload(key: string, uploadId: string): Multipart;
}

export interface TransferEnv extends AuthConfig {
  ASSETS: Fetcher;
  TRANSFERS_BUCKET?: TransferBucket;
  TRANSFER_STORAGE_LIMIT_GIB?: string;
}

interface FileRow {
  id: string; name: string; folder: string; size: number; permanent: number; state: TransferFile["state"];
  upload_id: string | null; share_token: string | null; share_expires_at: number | null; expires_at: number | null;
  created_at: number; updated_at: number; operation_until: number;
}

interface PartRow { part_number: number; size: number; sha256: string; etag: string | null; lease_until: number; }
type Configured = TransferEnv & { TRANSFERS_BUCKET: TransferBucket };

const ID = /^[a-f0-9]{32}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const HOUR = 3_600_000;
const TEMP_LIFETIME = 168 * HOUR;
const UPLOAD_IDLE = 24 * HOUR;
const PART_TIMEOUT = 10 * 60_000;
const LEASE = 12 * 60_000;
const PRIVATE_HEADERS = { "cache-control": "private, no-store, no-transform", "referrer-policy": "no-referrer" };
const randomId = () => crypto.randomUUID().replaceAll("-", "");
const keyFor = (id: string) => `files/${id}`;
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: PRIVATE_HEADERS });
const error = (message: string, status = 400) => json({ error: message }, status);
const missing = () => new Response("Not Found", { status: 404, headers: PRIVATE_HEADERS });
const busy = () => json({ error: "该文件正在处理，请稍后刷新或重试。", code: "TRANSFER_BUSY" }, 409);
const changes = (result: D1Result) => Number(result.meta.changes ?? 0);
const isExpired = (row: FileRow, now: number) => row.expires_at !== null && row.expires_at <= now;
const lookup = (env: TransferEnv, id: string) =>
  env.DB.prepare("SELECT * FROM transfer_files WHERE id = ?").bind(id).first<FileRow>();

function quotaBytes(env: TransferEnv) {
  const configured = Number(env.TRANSFER_STORAGE_LIMIT_GIB);
  return Number.isSafeInteger(configured) && configured > 0 && configured <= Number.MAX_SAFE_INTEGER / 1024 ** 3
    ? configured * 1024 ** 3 : 8 * 1024 ** 3;
}

function cleanLabel(value: unknown, max: number, empty = false) {
  if (typeof value !== "string") return null;
  const label = value.trim();
  if ((!empty && !label) || label.length > max || /[\u0000-\u001f\u007f/\\]/.test(label) || label === "." || label === "..") return null;
  encodeURIComponent(label);
  return label;
}

async function payload(request: Request): Promise<Record<string, unknown>> {
  const value: unknown = JSON.parse(new TextDecoder().decode(await readLimited(request, 4096)));
  if (!value || Array.isArray(value) || typeof value !== "object") throw new SyntaxError();
  return value as Record<string, unknown>;
}

function output(row: FileRow, now = Date.now()): TransferFile {
  const shareExpiresAt = row.share_expires_at === null ? null : Math.min(row.share_expires_at, row.expires_at ?? Infinity);
  return {
    id: row.id, name: row.name, folder: row.folder, size: row.size, state: row.state,
    permanent: row.permanent === 1, createdAt: row.created_at, expiresAt: row.expires_at, shareExpiresAt,
    shareUrl: row.state === "ready" && row.share_token && shareExpiresAt !== null && shareExpiresAt > now
      ? `/files/${row.id}/${row.share_token}` : null,
  };
}

async function partsFor(env: TransferEnv, id: string) {
  const { results } = await env.DB.prepare("SELECT * FROM transfer_parts WHERE file_id = ? ORDER BY part_number").bind(id).all<PartRow>();
  return results;
}

async function status(env: TransferEnv, row: FileRow, httpStatus = 200) {
  const parts = row.state === "uploading" ? await partsFor(env, row.id) : [];
  return json({
    file: output(row),
    parts: parts.filter(({ etag }) => etag !== null).map(({ part_number, size, sha256 }) => ({ partNumber: part_number, size, sha256 })),
  } satisfies TransferStatus, httpStatus);
}

async function list(env: TransferEnv, url: URL) {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
  const folder = url.searchParams.get("folder");
  const cursor = url.searchParams.get("cursor");
  const filter = url.searchParams.get("filter") ?? "all";
  if (!["all", "temporary", "permanent", "uploading"].includes(filter)) return error("筛选参数无效。");
  const clauses = ["1=1"];
  const args: unknown[] = [];
  if (cursor) {
    const match = /^(\d{1,15}):([a-f0-9]{32})$/.exec(cursor);
    if (!match) return error("分页参数无效。");
    clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
    args.push(Number(match[1]), Number(match[1]), match[2]);
  }
  if (q) { clauses.push("name LIKE ? ESCAPE '\\'"); args.push(`%${q.replace(/[\\%_]/g, "\\$&")}%`); }
  if (folder !== null) { clauses.push("folder = ?"); args.push(folder); }
  if (filter === "uploading") clauses.push("state = 'uploading'");
  if (filter === "temporary") clauses.push("state = 'ready' AND permanent = 0");
  if (filter === "permanent") clauses.push("state = 'ready' AND permanent = 1");

  const [files, folders, used] = await Promise.all([
    env.DB.prepare(`SELECT * FROM transfer_files WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT 41`).bind(...args).all<FileRow>(),
    env.DB.prepare("SELECT DISTINCT folder FROM transfer_files WHERE folder <> '' ORDER BY folder").all<{ folder: string }>(),
    env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS used FROM transfer_files").first<{ used: number }>(),
  ]);
  const page = files.results.slice(0, 40);
  const last = page.at(-1);
  return json({
    files: page.map((row) => output(row)), folders: folders.results.map(({ folder }) => folder),
    cursor: files.results.length > 40 && last ? `${last.created_at}:${last.id}` : null,
    usedBytes: used?.used ?? 0, limitBytes: quotaBytes(env),
  } satisfies TransferList);
}

// The timestamp also serves as a compare-and-set token when releasing the lease.
async function lock(env: TransferEnv, row: FileRow) {
  const now = Date.now();
  const until = now + LEASE;
  const result = await env.DB.prepare(`
    UPDATE transfer_files SET operation_until = ? WHERE id = ? AND state = ? AND operation_until <= ?
    AND NOT EXISTS (SELECT 1 FROM transfer_parts WHERE file_id = ? AND lease_until > ?)
  `).bind(until, row.id, row.state, now, row.id, now).run();
  return changes(result) ? until : null;
}

async function unlock(env: TransferEnv, id: string, until: number) {
  await env.DB.prepare("UPDATE transfer_files SET operation_until = 0 WHERE id = ? AND operation_until = ?").bind(id, until).run();
}

async function create(request: Request, env: Configured) {
  const data = await payload(request);
  const { id, size, permanent } = data;
  const name = cleanLabel(data.name, 200), folder = cleanLabel(data.folder ?? "", 80, true);
  if (typeof id !== "string" || !ID.test(id) || !name || folder === null || typeof permanent !== "boolean"
      || typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || size > TRANSFER_FILE_LIMIT) {
    return error("文件或分组无效，单文件最大 5 GiB。");
  }
  const now = Date.now();
  const reserved = await env.DB.prepare(`
    INSERT OR IGNORE INTO transfer_files (id, name, folder, size, permanent, state, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, 'uploading', ?, ?
    WHERE (SELECT COALESCE(SUM(size), 0) FROM transfer_files) <= ?
  `).bind(id, name, folder, size, Number(permanent), now, now, quotaBytes(env) - size).run();
  const row = await lookup(env, id);
  if (!row) return error("传输区容量不足，请删除不需要的文件或等待清理后重试。", 409);
  if (row.name !== name || row.folder !== folder || row.permanent !== Number(permanent) || row.size !== size || row.state === "deleting") {
    return error("上传任务已变化，请刷新列表。", 409);
  }
  if (row.state !== "uploading" || row.size <= TRANSFER_PART_SIZE || row.upload_id) return status(env, row, changes(reserved) ? 201 : 200);
  return initializeMultipart(env, row, changes(reserved) ? 201 : 200);
}

async function initializeMultipart(env: Configured, row: FileRow, httpStatus = 200) {
  const until = await lock(env, row);
  if (!until) return busy();
  try {
    const current = await lookup(env, row.id);
    if (!current) return missing();
    if (!current.upload_id) {
      const upload = await env.TRANSFERS_BUCKET.createMultipartUpload(keyFor(row.id));
      const saved = await env.DB.prepare("UPDATE transfer_files SET upload_id = ?, updated_at = ? WHERE id = ? AND operation_until = ?")
        .bind(upload.uploadId, Date.now(), row.id, until).run();
      if (!changes(saved)) {
        await upload.abort();
        return busy();
      }
      current.upload_id = upload.uploadId;
    }
    return status(env, current, httpStatus);
  } finally { await unlock(env, row.id, until); }
}

async function writePart(request: Request, env: Configured, row: FileRow, partNumber: number) {
  if (row.state !== "uploading") return error("此上传任务已结束。", 409);
  if (partNumber < 1 || partNumber > transferPartCount(row.size)) return error("分片编号无效。");
  if (row.size > TRANSFER_PART_SIZE && !row.upload_id) return error("上传任务尚未初始化，请重新选择文件后继续。", 409);
  const size = transferPartSize(row.size, partNumber);
  const sha256 = request.headers.get("x-transfer-sha256") ?? "";
  const length = request.headers.get("content-length");
  if (!SHA256.test(sha256) || (length !== null && Number(length) !== size) || (!request.body && size > 0)) {
    return error("分片长度或摘要无效。");
  }

  const now = Date.now();
  const until = now + LEASE;
  const claim = await env.DB.prepare(`
    INSERT INTO transfer_parts (file_id, part_number, size, sha256, lease_until)
    SELECT id, ?, ?, ?, ? FROM transfer_files WHERE id = ? AND state = 'uploading' AND operation_until <= ?
    AND (SELECT COUNT(*) FROM transfer_parts WHERE file_id = ? AND lease_until > ?) < 2
    ON CONFLICT(file_id, part_number) DO UPDATE SET lease_until = excluded.lease_until
    WHERE transfer_parts.etag IS NULL AND transfer_parts.sha256 = excluded.sha256 AND transfer_parts.lease_until <= ?
  `).bind(partNumber, size, sha256, until, row.id, now, row.id, now, now).run();
  if (!changes(claim)) {
    const part = await env.DB.prepare("SELECT * FROM transfer_parts WHERE file_id = ? AND part_number = ?")
      .bind(row.id, partNumber).first<PartRow>();
    if (part && part.sha256 !== sha256) return error("文件内容与上传任务不符。", 409);
    return part?.etag ? json({ partNumber, size, sha256 }) : busy();
  }
  try {
    const etag = await storePart(request, env.TRANSFERS_BUCKET, row, partNumber, size);
    const [saved] = await env.DB.batch([
      env.DB.prepare("UPDATE transfer_parts SET etag = ?, lease_until = 0 WHERE file_id = ? AND part_number = ? AND lease_until = ?")
        .bind(etag, row.id, partNumber, until),
      env.DB.prepare("UPDATE transfer_files SET updated_at = ? WHERE id = ? AND state = 'uploading'").bind(Date.now(), row.id),
    ]);
    return changes(saved) ? json({ partNumber, size, sha256 }) : busy();
  } catch (caught) {
    await env.DB.prepare("UPDATE transfer_parts SET lease_until = 0 WHERE file_id = ? AND part_number = ? AND lease_until = ?")
      .bind(row.id, partNumber, until).run();
    throw caught;
  }
}

async function storePart(request: Request, bucket: TransferBucket, row: FileRow, partNumber: number, size: number) {
  const key = keyFor(row.id);
  if (!request.body) return (await bucket.put(key, new Uint8Array())).etag;
  const stream = new FixedLengthStream(size);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), PART_TIMEOUT);
  const pump = request.body.pipeTo(stream.writable, { signal: abort.signal });
  try {
    const upload = row.upload_id
      ? bucket.resumeMultipartUpload(key, row.upload_id).uploadPart(partNumber, stream.readable)
      : bucket.put(key, stream.readable);
    const [part] = await Promise.all([upload, pump]);
    return part.etag;
  } finally {
    clearTimeout(timer);
    abort.abort();
    await pump.catch(() => {});
  }
}

async function finish(env: Configured, row: FileRow) {
  if (row.state === "ready") return status(env, row);
  if (row.state !== "uploading") return busy();
  const until = await lock(env, row);
  if (!until) return busy();
  try {
    const parts = await partsFor(env, row.id);
    if (parts.length !== transferPartCount(row.size) || parts.some((part) => !part.etag)) return error("还有分片未完成。", 409);
    const key = keyFor(row.id);
    // A previous completion may have succeeded in R2 before its D1 update failed.
    let object = await env.TRANSFERS_BUCKET.head(key);
    if (!object && row.upload_id) {
      const upload = env.TRANSFERS_BUCKET.resumeMultipartUpload(key, row.upload_id);
      object = await upload.complete(parts.map(({ part_number, etag }) => ({ partNumber: part_number, etag: etag! })));
    }
    if (!object || object.size !== row.size) return error("存储中的文件大小异常，请取消此任务并重新上传。", 409);
    const now = Date.now();
    const expires = row.permanent ? null : now + TEMP_LIFETIME;
    const saved = await env.DB.prepare(`
      UPDATE transfer_files SET state = 'ready', expires_at = ?, updated_at = ?, upload_id = NULL
      WHERE id = ? AND state = 'uploading' AND operation_until = ?
    `).bind(expires, now, row.id, until).run();
    if (!changes(saved)) return busy();
    return status(env, { ...row, state: "ready", expires_at: expires });
  } finally { await unlock(env, row.id, until); }
}

async function edit(request: Request, env: Configured, row: FileRow) {
  const data = await payload(request);
  const now = Date.now();
  if (row.state !== "ready" || isExpired(row, now)) return error("文件尚未就绪或已过期。", 409);
  const name = cleanLabel(data.name ?? row.name, 200), folder = cleanLabel(data.folder ?? row.folder, 80, true);
  const permanent = data.permanent ?? Boolean(row.permanent);
  const hours = data.shareHours;
  if (!name || folder === null || typeof permanent !== "boolean"
      || (hours !== undefined && hours !== null && !TRANSFER_SHARE_HOURS.some((value) => value === hours))) {
    return error("文件名称、分组或分享期限无效。");
  }
  const expires = permanent ? null : row.expires_at ?? now + TEMP_LIFETIME;
  const shareToken = hours === undefined ? row.share_token : hours === null ? null : randomId();
  const requestedExpiry = hours === undefined ? row.share_expires_at : hours === null ? null : now + Number(hours) * HOUR;
  const shareExpiry = requestedExpiry === null ? null : Math.min(requestedExpiry, expires ?? Infinity);
  const saved = await env.DB.prepare(`
    UPDATE transfer_files SET name = ?, folder = ?, permanent = ?, expires_at = ?, share_token = ?, share_expires_at = ?, updated_at = ?
    WHERE id = ? AND state = 'ready' AND operation_until <= ? AND updated_at = ?
  `).bind(name, folder, Number(permanent), expires, shareToken, shareExpiry, Math.max(now, row.updated_at + 1), row.id, now, row.updated_at).run();
  if (!changes(saved)) return busy();
  const updated = await lookup(env, row.id);
  return updated ? status(env, updated) : missing();
}

async function deleteContents(env: Configured, row: FileRow) {
  const key = keyFor(row.id);
  if (row.upload_id) {
    try { await env.TRANSFERS_BUCKET.resumeMultipartUpload(key, row.upload_id).abort(); }
    catch (caught) {
      if (!(caught instanceof Error) || !/\(10024\)$/.test(caught.message)) throw caught;
    }
  }
  await env.TRANSFERS_BUCKET.delete(key);
}

async function remove(env: Configured, row: FileRow): Promise<boolean> {
  const until = await lock(env, row);
  if (!until) return false;
  try {
    const current = await lookup(env, row.id);
    if (!current) return true;
    await env.DB.prepare(`
      UPDATE transfer_files SET state = 'deleting', share_token = NULL, share_expires_at = NULL
      WHERE id = ? AND operation_until = ?
    `).bind(row.id, until).run();
    await deleteContents(env, current);
    await env.DB.prepare("DELETE FROM transfer_files WHERE id = ? AND state = 'deleting' AND operation_until = ?").bind(row.id, until).run();
    return true;
  } finally { await unlock(env, row.id, until); }
}

export async function cleanupTransfers(env: TransferEnv, now: number) {
  if (!env.TRANSFERS_BUCKET) return;
  const configured = env as Configured;
  const wallTime = Date.now();
  const until = wallTime + LEASE;
  // Claim and revoke the whole batch before deleting from storage. Active uploads keep their leases.
  const { results } = await env.DB.prepare(`
    UPDATE transfer_files SET state = 'deleting', share_token = NULL, share_expires_at = NULL, operation_until = ?
    WHERE id IN (
      SELECT id FROM transfer_files AS file WHERE operation_until <= ? AND
      (state = 'deleting' OR (state = 'ready' AND expires_at <= ?) OR (state = 'uploading' AND updated_at <= ?))
      AND NOT EXISTS (SELECT 1 FROM transfer_parts WHERE file_id = file.id AND lease_until > ?)
      ORDER BY updated_at, id LIMIT 40
    )
    RETURNING *
  `).bind(until, wallTime, now, now - UPLOAD_IDLE, wallTime).all<FileRow>();
  const deleted: string[] = [], failed: string[] = [];
  for (const row of results) {
    try { await deleteContents(configured, row); deleted.push(row.id); }
    catch { failed.push(row.id); }
  }
  if (deleted.length) {
    await env.DB.prepare(`DELETE FROM transfer_files WHERE operation_until = ? AND id IN (${deleted.map(() => "?").join(",")})`)
      .bind(until, ...deleted).run();
  }
  if (failed.length) {
    console.warn("File transfer cleanup will retry", failed.length);
    await env.DB.prepare(`UPDATE transfer_files SET operation_until = 0, updated_at = ? WHERE operation_until = ? AND id IN (${failed.map(() => "?").join(",")})`)
      .bind(wallTime, until, ...failed).run();
  }
}

function byteRange(value: string | null, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value ?? "");
  if (!match || (!match[1] && !match[2])) return undefined;
  if (!size) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { offset: start, length: end - start + 1 } : null;
}

async function download(request: Request, env: Configured, row: FileRow) {
  if (row.state !== "ready" || isExpired(row, Date.now())) return missing();
  const key = keyFor(row.id);
  const head = await env.TRANSFERS_BUCKET.head(key);
  if (!head || head.size !== row.size) return missing();
  const etag = `"${head.etag}"`;
  const ifRange = request.headers.get("if-range");
  const range = request.method === "GET" && (!ifRange || ifRange === etag)
    ? byteRange(request.headers.get("range"), row.size) : undefined;
  const headers = new Headers({
    ...PRIVATE_HEADERS,
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "accept-ranges": "bytes",
    etag,
  });
  if (range === null) {
    headers.set("content-range", `bytes */${row.size}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${row.size}`);
  headers.set("content-length", String(range?.length ?? row.size));
  if (request.method === "HEAD") return new Response(null, { headers });
  const object = await env.TRANSFERS_BUCKET.get(key, range ? { range } : undefined);
  if (!object || object.etag !== head.etag) {
    await object?.body.cancel();
    return missing();
  }
  return new Response(object.body, { status: range ? 206 : 200, headers });
}

export async function transferAdmin(request: Request, env: TransferEnv): Promise<Response> {
  if (!await hasActiveSession(request, env)) return error("需要管理员登录。", 401);
  const url = new URL(request.url);
  const method = request.method;
  if (!["GET", "HEAD"].includes(method) && request.headers.get("origin") !== url.origin) return error("请求来源无效。", 403);
  if (!env.TRANSFERS_BUCKET) return error("文件传输尚未配置私有 R2 桶。", 503);
  const configured = env as Configured;
  try {
    if (url.pathname === "/api/admin/files") {
      if (method === "GET") return await list(configured, url);
      if (method === "POST") return await create(request, configured);
      return error("不支持的操作。", 405);
    }
    const match = /^\/api\/admin\/files\/([a-f0-9]{32})(?:\/(download|complete|parts\/([1-9]\d{0,2})))?$/.exec(url.pathname);
    if (!match) return missing();
    const [, id, action, number] = match;
    const row = await lookup(configured, id);
    if (!row) return !action && method === "DELETE" ? json({ ok: true }) : missing();
    if (number && method === "PUT") return await writePart(request, configured, row, Number(number));
    if (action === "complete" && method === "POST") return await finish(configured, row);
    if (action === "download" && ["GET", "HEAD"].includes(method)) return await download(request, configured, row);
    if (!action && method === "GET") return await status(configured, row);
    if (!action && method === "PATCH") return await edit(request, configured, row);
    if (!action && method === "DELETE") return await remove(configured, row) ? json({ ok: true }) : busy();
    return error("不支持的操作。", 405);
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "";
    if (/no such table.*transfer_/i.test(message)) return error("请先应用文件传输数据库迁移 0014_file_transfers.sql。", 503);
    if (caught instanceof SyntaxError || caught instanceof URIError || /文件为空|文件超过大小限制/.test(message)) {
      return error("请求格式或长度无效。");
    }
    return error("文件操作暂时失败，请刷新后重试。", 503);
  }
}

export async function transferShare(request: Request, env: TransferEnv): Promise<Response> {
  const path = new URL(request.url).pathname;
  const match = /^\/files\/([a-f0-9]{32})\/([a-f0-9]{32})$/.exec(path);
  if (!match || !env.TRANSFERS_BUCKET || !["GET", "HEAD"].includes(request.method)) return missing();
  try {
    const row = await lookup(env, match[1]);
    return row && row.share_token === match[2] && row.share_expires_at !== null && row.share_expires_at > Date.now()
      ? await download(request, env as Configured, row) : missing();
  } catch { return missing(); }
}

export async function transferPage(request: Request, env: TransferEnv): Promise<Response> {
  if (request.method !== "GET") return error("不支持的操作。", 405);
  const url = new URL(request.url);
  if (!await hasActiveSession(request, env)) return Response.redirect(new URL("/admin?next=%2Fadmin%2Ffiles%2F", url), 302);
  url.pathname = "/admin/files/index.html";
  return env.ASSETS.fetch(new Request(url));
}
