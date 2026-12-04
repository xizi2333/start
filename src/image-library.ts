import { hasActiveSession, type AuthConfig } from "./auth";

export interface ImageBucket {
  put(key: string, data: ArrayBuffer | Uint8Array, options?: { httpMetadata: { contentType: string } }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream; size: number } | null>;
  delete(key: string): Promise<void>;
}
export interface ImageEnv extends AuthConfig { IMAGES_BUCKET?: ImageBucket; ASSETS: Fetcher }
export interface LibraryImage {
  id: string; name: string; folder: string; mime: string; size: number; state: string;
  createdAt: number; shared: boolean; managedIcon: boolean; previewUrl: string; shareUrl: string | null;
}
export interface ImageRow {
  id: string; object_key: string; name: string; folder: string; mime: string; size: number;
  sha256: string; state: string; share_token: string | null; created_at: number; updated_at: number; source_host: string | null;
}
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_STORAGE_LIMIT_BYTES = 512 * 1024 ** 2;
const UPLOAD_CLEANUP_GRACE_MS = 5 * 60_000;

export class ImageCapacityError extends Error {
  constructor() { super("图床总容量上限为 0.5 GiB，剩余空间不足。请先清理不需要的图片。"); }
}

const ID = /^[a-f0-9]{32}$/;
const token = () => crypto.randomUUID().replaceAll("-", "");
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const error = (message: string, status = 400) => json({ error: message }, status);
const output = (row: ImageRow): LibraryImage => ({ id: row.id, name: row.name, folder: row.folder, mime: row.mime, size: row.size, state: row.state,
  createdAt: row.created_at, shared: !!row.share_token, managedIcon: !!row.source_host, previewUrl: `/api/admin/images/${row.id}/file`, shareUrl: row.share_token ? `/images/${row.id}/${row.share_token}` : null });

export function detectImage(bytes: Uint8Array): { mime: string; ext: string } | null {
  const match = (signature: number[], offset = 0) => signature.every((n, i) => bytes[offset + i] === n);
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.slice(offset, offset + length));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 33 && match([137,80,78,71,13,10,26,10]) && ascii(12,4) === "IHDR") {
    const w = view.getUint32(16), h = view.getUint32(20);
    return w && h && w * h <= 40_000_000 ? { mime: "image/png", ext: "png" } : null;
  }
  if (bytes.length >= 14 && ["GIF87a", "GIF89a"].includes(ascii(0,6))) {
    const w = view.getUint16(6,true), h = view.getUint16(8,true);
    return w && h && w * h <= 40_000_000 ? { mime: "image/gif", ext: "gif" } : null;
  }
  if (bytes.length >= 20 && ascii(0,4) === "RIFF" && ascii(8,4) === "WEBP" && ["VP8 ","VP8L","VP8X"].includes(ascii(12,4)) && view.getUint32(4,true) + 8 === bytes.length) return { mime: "image/webp", ext: "webp" };
  if (bytes.length >= 22 && match([0,0,1,0])) {
    const count = view.getUint16(4,true);
    if (count > 0 && count <= 256 && bytes.length >= 6 + 16 * count) {
      for (let i=0;i<count;i++) { const size=view.getUint32(14+i*16,true), offset=view.getUint32(18+i*16,true); if (!size || offset < 6+16*count || offset+size > bytes.length) return null; }
      return { mime: "image/x-icon", ext: "ico" };
    }
  }
  if (bytes.length >= 12 && match([255,216,255]) && bytes[bytes.length-2] === 255 && bytes[bytes.length-1] === 217) {
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 255) break;
      const marker=bytes[offset+1]; if (marker===255) { offset++; continue; }
      const size=view.getUint16(offset+2); if (size<2 || offset+2+size>bytes.length) break;
      if ([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(marker) && size>=8) {
        const h=view.getUint16(offset+5), w=view.getUint16(offset+7);
        return w && h && w*h<=40_000_000 ? { mime: "image/jpeg", ext: "jpg" } : null;
      }
      offset += size+2;
    }
  }
  return null;
}

export async function readLimited(request: Pick<Request, "headers" | "body">, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get("content-length")) > limit) throw new Error("文件超过大小限制。");
  const reader = request.body?.getReader(); if (!reader) throw new Error("文件为空。");
  const chunks: Uint8Array[] = []; let total=0;
  while (true) { const {done,value}=await reader.read(); if (done) break; total+=value.length; if (total>limit) { await reader.cancel(); throw new Error("文件超过大小限制。"); } chunks.push(value); }
  const result=new Uint8Array(total); let offset=0; for (const chunk of chunks) { result.set(chunk,offset); offset+=chunk.length; } return result;
}
function metadata(value: unknown, limit: number, empty=false): string {
  if (typeof value!=="string" || value.length>limit || /[\u0000-\u001f\u007f]/.test(value) || (!empty && !value.trim())) throw new Error("名称或分组无效。");
  return value.trim();
}
async function rowById(env: ImageEnv, id: string) { return env.DB.prepare("SELECT * FROM image_library WHERE id = ?").bind(id).first<ImageRow>(); }

async function imageUsage(env: ImageEnv) {
  const result = await env.DB.prepare("SELECT COALESCE(SUM(size), 0) AS used FROM image_library").first<{ used: number }>();
  return { usedBytes: result?.used ?? 0, limitBytes: IMAGE_STORAGE_LIMIT_BYTES };
}

async function upload(request: Request, env: ImageEnv): Promise<Response> {
  const name=metadata(decodeURIComponent(request.headers.get("x-image-name") ?? "image"),160);
  const folder=metadata(decodeURIComponent(request.headers.get("x-image-folder") ?? ""),80,true);
  const bytes=await readLimited(request,MAX_IMAGE_BYTES), format=detectImage(bytes);
  if (!format) return error("仅支持有效的 PNG、JPEG、GIF、WebP、ICO 图片，不支持 SVG/HTML。",415);
  try {
    const {row,duplicate}=await saveImageBytes(env,bytes,{name,folder});
    return json({image:output(row),duplicate},duplicate?200:201);
  } catch (caught) {
    if (caught instanceof ImageCapacityError) return error(caught.message,409);
    return error("上传未完成，未生成外链。请刷新列表；若存在失败记录，可删除后重试。",503);
  }
}

export async function saveImageBytes(env: ImageEnv, bytes: Uint8Array<ArrayBuffer>, info: {name:string;folder:string;sourceHost?:string}): Promise<{row:ImageRow;duplicate:boolean}> {
  const format=detectImage(bytes);
  if (!format || !env.IMAGES_BUCKET) throw new Error("图片格式或图床配置无效。");
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  const find=()=>env.DB.prepare(`SELECT * FROM image_library WHERE sha256 = ? AND state = 'ready' AND ${info.sourceHost ? "source_host IS NOT NULL" : "source_host IS NULL AND share_token IS NULL"} LIMIT 1`).bind(sha).first<ImageRow>();
  const existing=await find();
  if (existing) return {row:existing,duplicate:true};
  const id=token(), key=`images/${id}.${format.ext}`, now=Date.now();
  try {
    // Reserve capacity in the same D1 statement so concurrent uploads cannot pass the same budget check.
    const reserved=await env.DB.prepare(`
      INSERT INTO image_library (id, object_key, name, folder, mime, size, sha256, state, share_token, created_at, updated_at, source_host)
      SELECT ?, ?, ?, ?, ?, ?, ?, 'uploading', NULL, ?, ?, ?
      WHERE (SELECT COALESCE(SUM(size), 0) FROM image_library) <= ?
    `).bind(id,key,info.name,info.folder,format.mime,bytes.length,sha,now,now,info.sourceHost??null,IMAGE_STORAGE_LIMIT_BYTES-bytes.length).run();
    if (!reserved.meta.changes) throw new ImageCapacityError();
  } catch (caught) {
    // Another isolate may have completed the same managed image concurrently.
    const winner=info.sourceHost ? await find() : null;
    if (winner) return {row:winner,duplicate:true};
    throw caught;
  }
  try {
    await env.IMAGES_BUCKET!.put(key,bytes,{httpMetadata:{contentType:format.mime}});
    // Never expose a row that has not finished writing to both stores.
    const updated=await env.DB.prepare("UPDATE image_library SET state = 'ready', updated_at = ? WHERE id = ? AND state = 'uploading'").bind(Date.now(),id).run();
    if (updated.meta.changes === 0) throw new Error("上传已取消。");
  } catch {
    try { await env.IMAGES_BUCKET!.delete(key); await env.DB.prepare("DELETE FROM image_library WHERE id = ?").bind(id).run(); }
    catch { await env.DB.prepare("UPDATE image_library SET state = 'failed', share_token = NULL WHERE id = ?").bind(id).run(); }
    throw new Error("图片保存失败。");
  }
  const row=await rowById(env,id);
  if (!row || row.state!=="ready") throw new Error("图片已删除。");
  return {row,duplicate:false};
}

export async function imageAdmin(request: Request, env: ImageEnv): Promise<Response> {
  if (!(await hasActiveSession(request,env))) return error("需要管理员登录。",401);
  if (!["GET","HEAD"].includes(request.method) && request.headers.get("origin") !== new URL(request.url).origin) return error("请求来源无效。",403);
  if (!env.IMAGES_BUCKET) return error("图床尚未配置：请创建私有 R2 桶并绑定 IMAGES_BUCKET。",503);
  const url=new URL(request.url), path=url.pathname;
  try {
    if (path==="/api/admin/images" && request.method==="GET") {
      const q=(url.searchParams.get("q") ?? "").trim().slice(0,160), folder=(url.searchParams.get("folder") ?? "").slice(0,80);
      const cursor=url.searchParams.get("cursor") ?? ""; let beforeTime=Number.MAX_SAFE_INTEGER, beforeId="";
      if (cursor) { const parts=cursor.split(":"); beforeTime=Number(parts[0]); beforeId=parts[1] ?? ""; if (!Number.isSafeInteger(beforeTime) || beforeTime<0 || !ID.test(beforeId)) return error("分页参数无效。"); }
      const visibility=url.searchParams.get("visibility") ?? "all";
      if (!["all","private","shared"].includes(visibility)) return error("筛选参数无效。");
      const clauses=["(created_at < ? OR (created_at = ? AND id < ?))"], values:unknown[]=[beforeTime,beforeTime,beforeId];
      if (q) { clauses.push("name LIKE ? ESCAPE '\\'"); values.push(`%${q.replace(/[\\%_]/g,c=>`\\${c}`)}%`); }
      if (folder) { clauses.push("folder = ?"); values.push(folder); }
      if (visibility!=="all") clauses.push(visibility==="shared" ? "share_token IS NOT NULL AND state = 'ready'" : "share_token IS NULL AND source_host IS NULL");
      const [{ results: rows }, usage] = await Promise.all([
        env.DB.prepare(`SELECT * FROM image_library WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT 41`).bind(...values).all<ImageRow>(),
        imageUsage(env),
      ]);
      const more=rows.length>40; const items=rows.slice(0,40), last=items.at(-1);
      return json({ items:items.map(output), cursor:more && last ? `${last.created_at}:${last.id}` : null, ...usage });
    }
    if (path==="/api/admin/images" && request.method==="POST") return await upload(request,env);
    const match=path.match(/^\/api\/admin\/images\/([a-f0-9]{32})(\/file)?$/); if (!match) return error("未找到接口。",404);
    const row=await rowById(env,match[1]); if (!row) return error("图片不存在。",404);
    if (match[2] && ["GET","HEAD"].includes(request.method)) return imageResponse(request,env,row);
    if (match[2]) return error("不支持的操作。",405);
    if (request.method==="PATCH") {
      if (row.state!=="ready") return error("图片尚未就绪，请刷新或删除失败记录。",409);
      const payload=JSON.parse(new TextDecoder().decode(await readLimited(request,2048)));
      const name=metadata(payload.name ?? row.name,160), folder=metadata(payload.folder ?? row.folder,80,true);
      if (payload.shared!==undefined && typeof payload.shared!=="boolean") return error("分享选项无效。");
      if (row.source_host && payload.shared!==undefined) return error("站点图标的访问权限跟随导航可见性，不能单独开启外链。");
      // New capability on every enable operation prevents old revoked links from becoming valid again.
      const share=payload.shared===undefined ? row.share_token : payload.shared ? token() : null;
      const result=await env.DB.prepare("UPDATE image_library SET name = ?, folder = ?, share_token = ?, updated_at = ? WHERE id = ? AND state = 'ready'").bind(name,folder,share,Date.now(),row.id).run();
      if (result.meta.changes===0) return error("图片状态已变化，请刷新。",409);
      return json({ image:output((await rowById(env,row.id))!) });
    }
    if (request.method==="DELETE") {
      // Revoke first; R2 failure leaves a visible record so the admin can retry cleanup.
      // Wait for a recent upload before allowing deletion to release its reservation.
      const now = Date.now();
      const marked = await env.DB.prepare("UPDATE image_library SET state = 'deleting', share_token = NULL, updated_at = ? WHERE id = ? AND (state <> 'uploading' OR updated_at <= ?)")
        .bind(now,row.id,now-UPLOAD_CLEANUP_GRACE_MS).run();
      if (!marked.meta.changes) return error("图片正在上传，请稍后刷新或清理。",409);
      await env.IMAGES_BUCKET.delete(row.object_key);
      await env.DB.prepare("DELETE FROM image_library WHERE id = ? AND state = 'deleting'").bind(row.id).run();
      return json({ok:true,...await imageUsage(env)});
    }
    return error("不支持的操作。",405);
  } catch (caught) {
    const message=caught instanceof Error ? caught.message : "";
    if (/no such table.*image_library/i.test(message)) return error("请先执行 D1 迁移 0011_image_library.sql。",503);
    if (/no such column.*source_host/i.test(message)) return error("请先执行 D1 迁移 0012_site_icons.sql。",503);
    if (caught instanceof SyntaxError || caught instanceof URIError) return error("请求格式无效。");
    if (/大小限制|名称或分组|文件为空/.test(message)) return error(message,400);
    return error("图床操作失败，请刷新后重试；删除未完成的记录可再次删除。",503);
  }
}

export function imageHeaders(row: ImageRow, size: number): Headers {
  return new Headers({"content-type":row.mime,"content-length":String(size),"cache-control":"no-store","x-content-type-options":"nosniff","content-security-policy":"default-src 'none'; sandbox","referrer-policy":"no-referrer","content-disposition":`inline; filename*=UTF-8''${encodeURIComponent(row.name).replace(/['()*]/g,c=>`%${c.charCodeAt(0).toString(16)}`)}`});
}
export async function imageResponse(request: Request, env: ImageEnv, row: ImageRow): Promise<Response> {
  if (row.state!=="ready" || !env.IMAGES_BUCKET) return new Response("Not Found",{status:404,headers:{"cache-control":"no-store"}});
  const object=await env.IMAGES_BUCKET.get(row.object_key); if (!object) return new Response("Not Found",{status:404,headers:{"cache-control":"no-store"}});
  const headers=imageHeaders(row,object.size);
  if (request.method==="HEAD") { await object.body.cancel(); return new Response(null,{headers}); }
  return new Response(object.body,{headers});
}
export async function imageShare(request: Request, env: ImageEnv): Promise<Response> {
  const missing=()=>new Response("Not Found",{status:404,headers:{"cache-control":"no-store"}});
  if (!["GET","HEAD"].includes(request.method)) return missing();
  const match=new URL(request.url).pathname.match(/^\/images\/([a-f0-9]{32})\/([a-f0-9]{32})$/); if (!match || !env.IMAGES_BUCKET) return missing();
  try { const row=await rowById(env,match[1]); return row && row.share_token===match[2] && row.state==="ready" ? await imageResponse(request,env,row) : missing(); }
  catch { return missing(); }
}
export async function imagePage(request: Request, env: ImageEnv): Promise<Response> {
  if (request.method!=="GET") return error("不支持的操作。",405);
  if (!(await hasActiveSession(request,env))) { const url=new URL("/admin",request.url); url.searchParams.set("next","/admin/images/"); return Response.redirect(url,302); }
  return env.ASSETS.fetch(new Request(new URL("/admin/images/index.html",request.url)));
}
