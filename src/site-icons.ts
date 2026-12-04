import { hasActiveSession } from "./auth";
import { isIconPlaceholder } from "./icon-placeholder";
import { ICON_PROVIDER_ORIGIN, iconFromLink } from "./icon-url";
import { detectImage, ImageCapacityError, imageHeaders, imageResponse, readLimited, saveImageBytes, type ImageEnv, type ImageRow } from "./image-library";

const PROVIDER = ICON_PROVIDER_ORIGIN;
const MAX_ICON_BYTES = 1024 * 1024;
const TIMEOUT_MS = 5000;
class IconError extends Error {
  constructor(message: string, readonly status = 502, readonly retryable = false, readonly code?:string) { super(message); }
}
class SvgIcon extends IconError {
  constructor(readonly bytes:Uint8Array<ArrayBuffer>) { super("SVG 图标需要由浏览器转换后保存。",415); }
}
function svgImage(bytes:Uint8Array):boolean {
  // Detect a UTF-8 SVG root, never an HTML page containing an inline SVG.
  const prefix=new TextDecoder().decode(bytes.subarray(0,4096)).replace(/^\uFEFF/,"");
  return /^\s*(?:<\?xml\s[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(prefix);
}
function base64(bytes:Uint8Array):string {
  let binary="";
  for (let offset=0;offset<bytes.length;offset+=32768) binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));
  return btoa(binary);
}
const json = (value: unknown, status = 200) => Response.json(value, {status, headers:{"cache-control":"no-store"}});

function hostname(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) throw new IconError("链接 URL 无效。",400);
  let url: URL;
  try { url = new URL(value); } catch { throw new IconError("链接 URL 无效。",400); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  // The provider receives a public hostname only; never credentials, paths, IPs or local names.
  if (!["http:","https:"].includes(url.protocol) || url.username || url.password || host.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(host) ||
      /\.(?:localhost|local|internal|test|invalid)$/i.test(host)) throw new IconError("请填写有效的公开站点域名。",400);
  return host;
}

async function download(host: string): Promise<Uint8Array<ArrayBuffer>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response | undefined;
  // A separate deadline also covers stalled bodies and providers that ignore abort.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const sourceResponse = async (url:URL,accept:string):Promise<Response> => {
      for (let redirects = 0; redirects <= 2; redirects++) {
        controller.signal.throwIfAborted();
        response = await fetch(url,{redirect:"manual",signal:controller.signal,headers:{accept}});
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location || redirects === 2) throw new IconError("图标来源重定向无效。");
          const next = new URL(location,url);
          if (next.origin !== PROVIDER || next.username || next.password) throw new IconError("图标来源重定向无效。");
          url = next;
          continue;
        }
        if ([404,410].includes(response.status)) throw new IconError("未找到站点图标。",404,false,"ICON_NOT_FOUND");
        if (!response.ok) throw new IconError(`图标来源请求失败（HTTP ${response.status}），不代表站点没有图标。请稍后重试。`,502,
          [408,425,500,502,503,504].includes(response.status) && !response.headers.has("retry-after"),"ICON_SOURCE_UNAVAILABLE");
        return response;
      }
      throw new IconError("图标来源重定向无效。");
    };
    const attempt = async () => {
      const url=new URL(iconFromLink(`https://${host}/`)), metadataUrl=new URL(url);
      metadataUrl.searchParams.set("response","json");
      const metadataResponse=await sourceResponse(metadataUrl,"application/json");
      let metadataBytes:Uint8Array<ArrayBuffer>;
      try { metadataBytes=await readLimited(metadataResponse,16384); }
      catch(caught) {
        if (caught instanceof Error && /大小限制|文件为空/.test(caught.message))
          throw new IconError("图标来源元数据无效，请稍后重试。",502,false,"ICON_METADATA_INVALID");
        throw caught;
      }
      let metadata:unknown;
      try { metadata=JSON.parse(new TextDecoder().decode(metadataBytes)); }
      catch { throw new IconError("图标来源元数据无效，请稍后重试。",502,false,"ICON_METADATA_INVALID"); }
      if (!metadata || typeof metadata!=="object" || Array.isArray(metadata) ||
          !("source" in metadata) || typeof metadata.source!=="string" || !metadata.source.trim() || metadata.source.length>100)
        throw new IconError("图标来源元数据无效，请稍后重试。",502,false,"ICON_METADATA_INVALID");
      if (metadata.source.trim().toLowerCase()==="default" || "sourceUrl" in metadata && metadata.sourceUrl==="default.svg")
        throw new IconError("未找到站点图标。",404,false,"ICON_NOT_FOUND");
      // Never follow metadata.url/sourceUrl: download only the fixed provider image endpoint.
      const imageResponse=await sourceResponse(url,"image/png,image/jpeg,image/gif,image/webp,image/x-icon");
      let bytes:Uint8Array<ArrayBuffer>;
      try { bytes=await readLimited(imageResponse,MAX_ICON_BYTES); }
      catch (caught) {
        if (caught instanceof Error && /大小限制/.test(caught.message)) throw new IconError("图标超过 1 MB 限制。",413);
        if (caught instanceof Error && /文件为空/.test(caught.message)) throw new IconError("图标来源返回空文件。",415);
        throw caught;
      }
      if (isIconPlaceholder(bytes)) throw new IconError("未找到站点图标。",404,false,"ICON_NOT_FOUND");
      if (!detectImage(bytes)) {
        if (svgImage(bytes)) throw new SvgIcon(bytes);
        throw new IconError("图标格式无效，仅支持 PNG、JPEG、GIF、WebP、ICO，SVG 需转换。",415);
      }
      return bytes;
    };
    const operation = async () => {
      try { return await attempt(); }
      catch (caught) {
        // One retry shares the original deadline; do not retry validation, denial or rate-limit responses.
        if (controller.signal.aborted || caught instanceof IconError && !caught.retryable) throw caught;
        if (response?.body && !response.body.locked) void response.body.cancel().catch(()=>{});
        return await attempt();
      }
    };
    return await Promise.race([operation(),new Promise<never>((_,reject)=>{
      deadline=setTimeout(()=>reject(new IconError("获取图标超时，请稍后重试。",504,false,"ICON_SOURCE_UNAVAILABLE")),TIMEOUT_MS);
    })]);
  } catch (caught) {
    if (controller.signal.aborted) throw new IconError("获取图标超时，请稍后重试。",504,false,"ICON_SOURCE_UNAVAILABLE");
    if (caught instanceof IconError) throw caught;
    throw new IconError("服务器暂时无法访问图标来源，请稍后重试。",502,false,"ICON_SOURCE_UNAVAILABLE");
  } finally {
    clearTimeout(timer); clearTimeout(deadline);
    controller.abort();
    // Cancelling the locked reader is handled by abort; cancel unlocked error bodies too.
    if (response?.body && !response.body.locked) void response.body.cancel().catch(()=>{});
  }
}

const pending = new WeakMap<D1Database,Map<string,Promise<string>>>();
async function saveSiteIcon(env:ImageEnv,host:string,bytes:Uint8Array<ArrayBuffer>):Promise<string> {
  const {row}=await saveImageBytes(env,bytes,{name:host,folder:"站点图标",sourceHost:host});
  await env.DB.prepare("INSERT INTO site_icon_cache (hostname, image_id, updated_at) SELECT ?, id, ? FROM image_library WHERE id = ? AND state = 'ready' ON CONFLICT(hostname) DO UPDATE SET image_id = excluded.image_id, updated_at = excluded.updated_at")
    .bind(host,Date.now(),row.id).run();
  return `/icons/${row.id}`;
}
export async function cachedSiteIcon(env: ImageEnv, url: string, refresh = false): Promise<string> {
  if (!env.IMAGES_BUCKET) throw new IconError("图床尚未配置 IMAGES_BUCKET。",503);
  const host = hostname(url);
  let tasks = pending.get(env.DB);
  if (!tasks) { tasks = new Map(); pending.set(env.DB,tasks); }
  // Both automatic and explicit requests for the same host share an in-flight download.
  const running = tasks.get(host);
  if (running) return running;
  const task = (async () => {
    if (!refresh) {
      const cached = await env.DB.prepare("SELECT i.id FROM site_icon_cache c JOIN image_library i ON i.id = c.image_id WHERE c.hostname = ? AND i.state = 'ready' AND i.source_host IS NOT NULL").bind(host).first<{id:string}>();
      if (cached) return `/icons/${cached.id}`;
    }
    const bytes = await download(host);
    return saveSiteIcon(env,host,bytes);
  })();
  tasks.set(host,task);
  try { return await task; } finally { if (tasks.get(host)===task) tasks.delete(host); }
}

export async function cacheEntryIcon(env: ImageEnv, id: number, expectedUrl: string): Promise<void> {
  const entry=await env.DB.prepare("SELECT id FROM entries WHERE id = ? AND url = ? AND icon = ''").bind(id,expectedUrl).first();
  if (!entry) return;
  const icon=await cachedSiteIcon(env,expectedUrl);
  // A delayed task must not overwrite an edit or resurrect a deleted entry.
  await env.DB.prepare("UPDATE entries SET icon = ?, updated_at = ? WHERE id = ? AND url = ? AND icon = ''")
    .bind(icon,Date.now(),id,expectedUrl).run();
}

export async function siteIconAdmin(request: Request, env: ImageEnv): Promise<Response> {
  if (!(await hasActiveSession(request,env))) return json({error:"需要管理员登录。"},401);
  if (request.headers.get("origin") !== new URL(request.url).origin) return json({error:"请求来源无效。"},403);
  if (request.method !== "POST") return json({error:"不支持的操作。"},405);
  try {
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()==="image/png") {
      if (!env.IMAGES_BUCKET) throw new IconError("图床尚未配置 IMAGES_BUCKET。",503);
      const host=hostname(decodeURIComponent(request.headers.get("x-icon-url")??""));
      const bytes=await readLimited(request,MAX_ICON_BYTES);
      if (detectImage(bytes)?.mime!=="image/png") throw new IconError("转换结果必须是有效的 PNG 图片。",415);
      return json({iconUrl:await saveSiteIcon(env,host,bytes)});
    }
    const payload=JSON.parse(new TextDecoder().decode(await readLimited(request,4096)));
    if (!payload || typeof payload!=="object" || Array.isArray(payload) || (payload.refresh!==undefined && typeof payload.refresh!=="boolean") || (payload.preview!==undefined && typeof payload.preview!=="boolean")) return json({error:"请求格式无效。"},400);
    if (payload.preview===true) {
      try {
        const bytes=await download(hostname(payload.url));
        return json({preview:{mime:detectImage(bytes)!.mime,base64:base64(bytes)}});
      } catch (caught) {
        if (caught instanceof SvgIcon) return json({preview:{mime:"image/svg+xml",base64:base64(caught.bytes)}});
        throw caught;
      }
    }
    return json({iconUrl:await cachedSiteIcon(env,payload.url,payload.refresh===true)});
  } catch (caught) {
    // Raw SVG is returned only as JSON data to the authenticated editor, never served or stored as an image/document.
    if (caught instanceof SvgIcon) return json({conversion:{mime:"image/svg+xml",base64:base64(caught.bytes)}});
    if (caught instanceof ImageCapacityError) return json({error:caught.message},409);
    if (caught instanceof IconError) return json({error:caught.message,...(caught.code?{code:caught.code}:{})},caught.status);
    if (caught instanceof SyntaxError || caught instanceof URIError || caught instanceof Error && /大小限制|文件为空/.test(caught.message)) return json({error:"请求格式无效。"},400);
    if (caught instanceof Error && /no such (?:table|column)/i.test(caught.message)) return json({error:"请先执行 D1 迁移 0012_site_icons.sql。"},503);
    return json({error:"图标保存失败，请稍后重试；原有图标已保留。"},503);
  }
}

export async function siteIconFile(request: Request, env: ImageEnv, ctx?: ExecutionContext): Promise<Response> {
  const missing=()=>new Response("Not Found",{status:404,headers:{"cache-control":"no-store"}});
  const match=new URL(request.url).pathname.match(/^\/icons\/([a-f0-9]{32})$/);
  if (!match || !env.IMAGES_BUCKET || !["GET","HEAD"].includes(request.method)) return missing();
  try {
    // Keep current permissions in D1; only immutable image bytes may use the edge cache.
    const row=await env.DB.prepare("SELECT i.*, EXISTS (SELECT 1 FROM entries e JOIN categories c ON c.id = e.category_id WHERE e.icon = ? AND e.visibility = 'public' AND c.visibility = 'public' AND e.subcategory IS NOT NULL AND TRIM(e.subcategory) <> '') AS public_reference FROM image_library i WHERE i.id = ? AND i.source_host IS NOT NULL AND i.state = 'ready'")
      .bind(`/icons/${match[1]}`,match[1]).first<ImageRow & {public_reference:number}>();
    if (!row) return missing();
    if (!row.public_reference && !(await hasActiveSession(request,env))) return missing();
    const headers=imageHeaders(row,row.size), etag=`"${row.sha256}"`;
    // Browsers can retain bytes, but must revalidate authorization on every use.
    headers.set("cache-control","private, no-cache, must-revalidate");
    headers.set("etag",etag);
    if (request.headers.get("if-none-match")?.split(",").some(tag=>tag.trim()==="*" || tag.trim().replace(/^W\//,"")===etag)) {
      headers.delete("content-length");
      return new Response(null,{status:304,headers});
    }
    const cache=(globalThis.caches as (CacheStorage & {default?:Cache}) | undefined)?.default;
    // This key is deliberately rejected by the public /icons/{id} route.
    const cacheKey=new Request(new URL(`/icons/_body/v1/${row.id}/${row.sha256}`,request.url));
    let response:Response|undefined;
    if (cache) { try { response=await cache.match(cacheKey); } catch { /* Cache failure falls back to R2. */ } }
    if (response && response.status!==200) { void response.body?.cancel().catch(()=>{}); response=undefined; }
    if (!response) {
      response=await imageResponse(request,env,row);
      if (!response.ok) return response;
      if (cache && ctx?.waitUntil && request.method==="GET") {
        const copy=response.clone(), cacheHeaders=new Headers(copy.headers);
        cacheHeaders.set("cache-control","public, max-age=86400");
        const store=async()=>{ await cache.put(cacheKey,new Response(copy.body,{headers:cacheHeaders})); };
        ctx.waitUntil(store().catch(()=>{}));
      }
    }
    if (request.method==="HEAD") { void response.body?.cancel().catch(()=>{}); return new Response(null,{headers}); }
    return new Response(response.body,{headers});
  } catch { return missing(); }
}
