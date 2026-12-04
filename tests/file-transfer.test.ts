import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSession } from "../src/auth";
import { cleanupTransfers, type TransferBucket } from "../src/file-transfer";
import { TRANSFER_FILE_LIMIT, TRANSFER_PART_SIZE, transferPartCount, transferPartSize, type TransferStatus } from "../src/file-transfer-shared";
import worker, { type Env } from "../src/worker";

const sqliteModule = "node:sqlite", fsModule = "node:fs";
const { DatabaseSync } = await import(sqliteModule).catch(() => ({ DatabaseSync: null }));
const { readFileSync, readdirSync } = await import(fsModule);
const origin = "https://nav.example";
const base = "/api/admin/files";
const id = "1".repeat(32);
const filePath = `${base}/${id}`;
const hour = 3_600_000;
const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="), (c) => c.charCodeAt(0));

async function digest(input: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", input)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

class TestFixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(size: number) {
    let written = 0;
    super({
      transform(chunk, controller) {
        written += chunk.byteLength;
        if (written > size) throw new TypeError("stream too long");
        controller.enqueue(chunk);
      },
      flush() { if (written !== size) throw new TypeError("stream too short"); },
    });
  }
}

async function fixture() {
  const sql = new DatabaseSync(":memory:");
  for (const name of readdirSync("migrations").filter((file: string) => file.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(`migrations/${name}`, "utf8"));
  }
  const prepare = (query: string): D1PreparedStatement => {
    let params: unknown[] = [];
    return {
      bind(...values: unknown[]) { params = values; return this; },
      async first<T>() { return (sql.prepare(query).get(...params) ?? null) as T | null; },
      async all<T>() { return { results: sql.prepare(query).all(...params) as T[], meta: {} }; },
      async run() { return { results: [], meta: sql.prepare(query).run(...params) }; },
    };
  };
  const db: D1Database = { prepare, async batch(statements) { return Promise.all(statements.map((statement) => statement.run())); } };
  const objects = new Map<string, Uint8Array<ArrayBuffer>>();
  const uploads = new Map<string, Map<number, Uint8Array<ArrayBuffer>>>();
  const calls = { put: 0, part: 0, complete: 0, failDelete: false };
  function multipart(key: string, uploadId: string) {
    return {
      uploadId,
      async uploadPart(partNumber: number, value: ReadableStream) {
        calls.part++;
        const parts = uploads.get(uploadId)!;
        parts.set(partNumber, new Uint8Array(await new Response(value).arrayBuffer()));
        return { partNumber, etag: String(partNumber) };
      },
      async complete(parts: Array<{ partNumber: number; etag: string }>) {
        calls.complete++;
        const source = uploads.get(uploadId)!;
        const body = new Uint8Array(await new Blob(parts.map(({ partNumber }) => source.get(partNumber)!)).arrayBuffer());
        objects.set(key, body);
        uploads.delete(uploadId);
        return { size: body.length, etag: "object-etag" };
      },
      async abort() {
        if (!uploads.delete(uploadId)) throw new Error("NoSuchUpload (10024)");
      },
    };
  }
  const bucket: TransferBucket = {
    async put(key, input) {
      calls.put++;
      const body = input instanceof Uint8Array ? new Uint8Array(input) : new Uint8Array(await new Response(input).arrayBuffer());
      objects.set(key, body);
      return { size: body.length, etag: "object-etag" };
    },
    async head(key) { const body = objects.get(key); return body ? { size: body.length, etag: "object-etag" } : null; },
    async get(key, options) {
      const body = objects.get(key);
      if (!body) return null;
      const range = options?.range;
      return { body: new Blob([range ? body.slice(range.offset, range.offset + range.length) : body]).stream(), size: body.length, etag: "object-etag" };
    },
    async delete(key) {
      if (calls.failDelete) throw new Error("Temporary R2 error");
      objects.delete(key);
    },
    async createMultipartUpload(key) {
      const uploadId = crypto.randomUUID();
      uploads.set(uploadId, new Map());
      return multipart(key, uploadId);
    },
    resumeMultipartUpload: multipart,
  };
  const env: Env = { DB: db, TRANSFERS_BUCKET: bucket, ADMIN_PASSWORD: "test-only", SESSION_TOKEN_PEPPER: "transfers-tests", ASSETS: { fetch: async () => new Response("file page") } };
  const cookie = (await createSession(env)).cookie.split(";")[0];
  const fetch = (path: string, init: RequestInit = {}, admin = true) => worker.fetch(
    new Request(origin + path, { ...init, headers: { ...(admin ? { cookie, origin } : {}), ...init.headers } }), env, {} as ExecutionContext,
  );
  const command = (path: string, method: string, data: unknown = {}) => fetch(path, { method, body: JSON.stringify(data) });
  const create = (size = bytes.length, options: Record<string, unknown> = {}) => command(base, "POST", { id, size, name: "原图.png", permanent: false, ...options });
  const part = async (n: number, input: Uint8Array<ArrayBuffer>, sha256?: string) => fetch(`${filePath}/parts/${n}`, {
    method: "PUT", body: input, headers: { "x-transfer-sha256": sha256 ?? await digest(input) },
  });
  const complete = () => command(`${filePath}/complete`, "POST");
  return { sql, env, db, objects, uploads, calls, fetch, command, create, part, complete };
}

describe.skipIf(!DatabaseSync)("文件传输", () => {
  beforeEach(() => vi.stubGlobal("FixedLengthStream", TestFixedLengthStream));
  afterEach(() => vi.unstubAllGlobals());

  it("保护管理入口和写入，原图无损，支持 Range、HEAD 和撤回分享", async () => {
    const t = await fixture();
    try {
      expect((await t.fetch("/admin/files/", {}, false)).headers.get("location")).toContain("next=%2Fadmin%2Ffiles%2F");
      expect((await t.fetch("/admin/files/")).status).toBe(200);
      expect((await t.fetch(base, {}, false)).status).toBe(401);
      expect((await t.fetch(base, { method: "POST", headers: { origin: "https://other.example" } })).status).toBe(403);
      expect((await t.create()).status).toBe(201);
      expect((await t.fetch(`${filePath}/download`)).status).toBe(404);
      expect((await t.part(1, bytes)).status).toBe(200);
      expect((await t.part(1, bytes)).status).toBe(200);
      expect(t.calls.put).toBe(1);
      expect((await t.complete()).status).toBe(200);
      expect((await t.complete()).status).toBe(200);
      expect((await t.fetch(`${filePath}/download`, {}, false)).status).toBe(401);
      const full = await t.fetch(`${filePath}/download`);
      expect(full.headers.get("content-disposition")).toContain("attachment");
      expect(full.headers.get("cache-control")).toContain("no-transform");
      expect(await digest(new Uint8Array(await full.arrayBuffer()))).toBe(await digest(bytes));
      const partial = await t.fetch(`${filePath}/download`, { headers: { range: "bytes=1-5" } });
      expect(partial.status).toBe(206);
      expect(partial.headers.get("content-range")).toBe(`bytes 1-5/${bytes.length}`);
      expect(new Uint8Array(await partial.arrayBuffer())).toEqual(bytes.slice(1, 6));
      expect((await t.fetch(`${filePath}/download`, { method: "HEAD" })).headers.get("content-length")).toBe(String(bytes.length));
      expect((await t.fetch(`${filePath}/download`, { headers: { range: "bytes=1000-" } })).status).toBe(416);
      const update = async (body: object) => (await (await t.command(filePath, "PATCH", body)).json() as TransferStatus).file;
      const first = await update({ name: "照片.png", folder: "家", shareHours: 24 });
      expect((await t.fetch(first.shareUrl!, {}, false)).status).toBe(200);
      const second = await update({ shareHours: 1 });
      expect(second.shareUrl).not.toBe(first.shareUrl);
      expect((await t.fetch(first.shareUrl!, {}, false)).status).toBe(404);
      await update({ shareHours: null });
      expect((await t.fetch(second.shareUrl!, {}, false)).status).toBe(404);
    } finally { t.sql.close(); }
  });

  it("分片断点恢复并处理 R2 完成后 D1 失败，视频原始字节保持一致", async () => {
    const t = await fixture();
    try {
      const partOne = new Uint8Array(TRANSFER_PART_SIZE);
      partOne.set(Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]));
      const partTwo = Uint8Array.of(231, 47, 210);
      expect((await t.create(partOne.length + partTwo.length, { name: "原件.mp4", permanent: true })).status).toBe(201);
      expect((await t.part(1, partOne)).status).toBe(200);
      expect((await t.complete()).status).toBe(409);
      const progress = await (await t.fetch(filePath)).json() as TransferStatus;
      expect(progress.parts).toEqual([{ partNumber: 1, size: partOne.length, sha256: await digest(partOne) }]);
      expect((await t.part(1, partOne, "a".repeat(64))).status).toBe(409);
      const tailHash = await digest(partTwo);
      expect((await t.part(2, Uint8Array.of(1), tailHash)).status).toBe(503);
      expect((await t.part(2, partTwo, tailHash)).status).toBe(200);
      const prepare = t.db.prepare;
      let fail = true;
      t.db.prepare = (query) => {
        if (fail && query.includes("SET state = 'ready'")) { fail = false; throw new Error("D1 write interrupted"); }
        return prepare(query);
      };
      expect((await t.complete()).status).toBe(503);
      expect((await t.fetch(`${filePath}/download`)).status).toBe(404);
      expect((await t.complete()).status).toBe(200);
      expect(t.calls.complete).toBe(1);
      const source = new Uint8Array(await new Blob([partOne, partTwo]).arrayBuffer());
      const downloaded = new Uint8Array(await (await t.fetch(`${filePath}/download`)).arrayBuffer());
      expect(await digest(downloaded)).toBe(await digest(source));
    } finally { t.sql.close(); }
  });

  it("原子分配 8 GiB 额度，覆盖 5 GiB 边界及失败删除重试", async () => {
    const t = await fixture();
    try {
      expect(transferPartCount(TRANSFER_FILE_LIMIT)).toBe(320);
      expect(transferPartSize(TRANSFER_FILE_LIMIT, 320)).toBe(TRANSFER_PART_SIZE);
      expect((await t.create(TRANSFER_FILE_LIMIT + 1)).status).toBe(400);
      const results = await Promise.all([t.create(TRANSFER_FILE_LIMIT), t.create(TRANSFER_FILE_LIMIT, { id: "2".repeat(32) })]);
      expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
      const stored = await results.find((response) => response.status === 201)!.json() as TransferStatus;
      t.calls.failDelete = true;
      const deleting = `${base}/${stored.file.id}`;
      expect((await t.fetch(deleting, { method: "DELETE" })).status).toBe(503);
      expect((await (await t.fetch(base)).json() as { usedBytes: number }).usedBytes).toBe(TRANSFER_FILE_LIMIT);
      t.calls.failDelete = false;
      expect((await t.fetch(deleting, { method: "DELETE" })).status).toBe(200);
      expect((await t.fetch(deleting, { method: "DELETE" })).status).toBe(200);
      expect((await (await t.fetch(base)).json() as { usedBytes: number }).usedBytes).toBe(0);
    } finally { t.sql.close(); }
  });

  it("链接按文件期限即时失效，Cron 清理临时文件并保留长期文件", async () => {
    const t = await fixture();
    try {
      await t.create();
      await t.part(1, bytes);
      await t.complete();
      const share = await (await t.command(filePath, "PATCH", { shareHours: 168 })).json() as TransferStatus;
      expect(share.file.shareExpiresAt).toBe(share.file.expiresAt);
      t.sql.prepare("UPDATE transfer_files SET expires_at = ? WHERE id = ?").run(Date.now() - 1, id);
      expect((await t.fetch(share.file.shareUrl!, {}, false)).status).toBe(404);
      const otherId = "2".repeat(32);
      await t.create(0, { id: otherId, permanent: true });
      const emptyHash = await digest(new Uint8Array());
      await t.fetch(`${base}/${otherId}/parts/1`, { method: "PUT", headers: { "x-transfer-sha256": emptyHash } });
      await t.command(`${base}/${otherId}/complete`, "POST");
      const idleId = "3".repeat(32);
      await t.create(TRANSFER_PART_SIZE + 1, { id: idleId });
      t.sql.prepare("UPDATE transfer_files SET updated_at = ? WHERE id = ?").run(Date.now() - 25 * hour, idleId);
      await cleanupTransfers(t.env, Date.now());
      expect((await t.fetch(filePath)).status).toBe(404);
      expect((await t.fetch(`${base}/${idleId}`)).status).toBe(404);
      expect((await t.fetch(`${base}/${otherId}/download`)).status).toBe(200);
    } finally { t.sql.close(); }
  });
});
