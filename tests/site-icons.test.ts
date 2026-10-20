import { afterEach, describe, expect, it, vi } from "vitest";
import { createSession } from "../src/auth";
import { cachedSiteIcon } from "../src/site-icons";
import { saveImageBytes, type ImageBucket } from "../src/image-library";
import worker, { type Env } from "../src/worker";
import { placeholderSvg } from "./icon-placeholder-fixture";

const sqliteModule="node:sqlite", fsModule="node:fs";
const {DatabaseSync}=await import(sqliteModule).catch(()=>({DatabaseSync:null}));
const {readFileSync,readdirSync}=await import(fsModule);
const png=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
const origin="https://nav.example";
const imageResponse=()=>new Response(png,{headers:{"content-type":"text/html"}});
const deferred=<T>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};};
// Existing cases exercise image/storage behavior; metadata gets an independent valid fixture.
function mockSource(fetcher:typeof fetch) {
  vi.stubGlobal("fetch",(url:RequestInfo|URL,init?:RequestInit)=>new URL(String(url)).searchParams.get("response")==="json"
    ? Promise.resolve(Response.json({source:"link-tag",sourceUrl:"https://example.com/favicon.png"})) : fetcher(url,init));
}

async function setup() {
  const sql=new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter((f:string)=>f.endsWith(".sql")).sort()) sql.exec(readFileSync(`migrations/${file}`,"utf8"));
  const db={prepare(query:string) {let values:any[]=[];return {bind(...args:unknown[]){values=args;return this;},async first(){return sql.prepare(query).get(...values)??null;},async all(){return {results:sql.prepare(query).all(...values),meta:{}};},async run(){const result=sql.prepare(query).run(...values);return {results:[],meta:{...result,last_row_id:result.lastInsertRowid}};}};}} as unknown as D1Database;
  const objects=new Map<string,Uint8Array>();let failPut=false;
  const bucket:ImageBucket={async put(key,bytes){if(failPut)throw new Error("R2 failed");objects.set(key,new Uint8Array(bytes as Uint8Array));},async get(key){const b=objects.get(key);return b?{body:new Blob([b as Uint8Array<ArrayBuffer>]).stream(),size:b.length}:null;},async delete(key){objects.delete(key);}};
  const env={DB:db,IMAGES_BUCKET:bucket,ADMIN_PASSWORD:"test-only-password",SESSION_TOKEN_PEPPER:"site-icon-tests-only",ASSETS:{fetch:async()=>new Response("page")}} as Env;
  const session=await createSession(env),cookie=session.cookie.split(";")[0],tasks:Promise<unknown>[]=[];
  const call=(path:string,init:RequestInit={},admin=true)=>worker.fetch(new Request(origin+path,{...init,headers:{...(admin?{cookie,origin}:{}),...init.headers}}),env,{waitUntil(promise:Promise<unknown>){tasks.push(promise);}} as ExecutionContext);
  const get=(url="https://example.com/path?q=secret",refresh=false)=>call("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url,refresh})});
  sql.exec("INSERT INTO categories(id,name,visibility,created_at,updated_at) VALUES(1,'测试','public',0,0)");
  const add=(icon="",url="https://example.com/",visibility="public")=>call("/api/admin/entries",{method:"POST",body:JSON.stringify({categoryId:1,subcategory:"常用",title:"站点",url,icon,note:null,privateNote:null,visibility,reminderIntervalDays:null,reminderMode:"calendar"})});
  return {sql,env,objects,tasks,call,get,add,failPut:()=>{failPut=true;}};
}

afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();vi.restoreAllMocks();});
describe.skipIf(!DatabaseSync)("自动站点图标",()=>{
  it("先校验 Vemetric 元数据再下载固定 PNG，不访问元数据给出的任意 URL",async()=>{
    const t=await setup();try{
      const fetcher=vi.fn().mockResolvedValueOnce(Response.json({source:"manifest",url:"http://127.0.0.1/private",sourceUrl:"https://other.example/favicon.svg"})).mockResolvedValueOnce(imageResponse());vi.stubGlobal("fetch",fetcher);
      const result=await t.get("https://chatgpt.com/private?q=secret",true);expect(result.status).toBe(200);
      expect(fetcher.mock.calls.map(args=>String(args[0]))).toEqual(["https://favicon.vemetric.com/chatgpt.com?size=128&format=png&response=json","https://favicon.vemetric.com/chatgpt.com?size=128&format=png"]);
      expect(fetcher.mock.calls[0][1]).toMatchObject({redirect:"manual",headers:{accept:"application/json"}});
      expect(t.objects.size).toBe(1);expect(t.sql.prepare("SELECT source_host,mime FROM image_library").get()).toMatchObject({source_host:"chatgpt.com",mime:"image/png"});
    }finally{t.sql.close();}
  });
  it.each(["manual","preview","background"])("Vemetric 默认占位图在 %s 路径提示不存在，不下载、不预览、不回写",async mode=>{
    const t=await setup();try{
      vi.spyOn(console,"warn").mockImplementation(()=>{});
      const fetcher=vi.fn(async()=>Response.json({source:"default",sourceUrl:"default.svg",format:"png"}));vi.stubGlobal("fetch",fetcher);
      if(mode==="background"){
        expect((await t.add()).status).toBe(201);await Promise.all(t.tasks);expect(t.sql.prepare("SELECT icon FROM entries").get().icon).toBe("");
      }else{
        const result=await t.call("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url:"https://example.com/",preview:mode==="preview"})});
        expect(result.status).toBe(404);expect(await result.json()).toEqual({error:"未找到站点图标。",code:"ICON_NOT_FOUND"});
      }
      expect(fetcher).toHaveBeenCalledTimes(1);expect(t.objects.size).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM site_icon_cache").get().n).toBe(0);
    }finally{t.sql.close();}
  });
  it.each([{source:" DEFAULT "},{source:"link-tag",sourceUrl:"default.svg"}])("默认图标元数据 %j 也明确拒绝",async metadata=>{
    const t=await setup();try{
      const fetcher=vi.fn(async()=>Response.json(metadata));vi.stubGlobal("fetch",fetcher);
      expect((await t.get()).status).toBe(404);expect(fetcher).toHaveBeenCalledTimes(1);expect(t.objects.size).toBe(0);
    }finally{t.sql.close();}
  });
  it.each(["<html>challenge</html>","null","[]","{}",'{"source":7}','{"source":""}',"x".repeat(16385)])("元数据无效时禁止继续下载和浏览器未验证预览 (%#)",async body=>{
    const t=await setup();try{
      const fetcher=vi.fn(async()=>new Response(body));vi.stubGlobal("fetch",fetcher);
      const result=await t.get();expect(result.status).toBe(502);expect(await result.json()).toMatchObject({code:"ICON_METADATA_INVALID"});expect(fetcher).toHaveBeenCalledTimes(1);expect(t.objects.size).toBe(0);
    }finally{t.sql.close();}
  });
  it("元数据来源临时失败最多重试一次，成功后才下载图片",async()=>{
    const t=await setup();try{
      const fetcher=vi.fn().mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(Response.json({source:"link-tag"})).mockResolvedValueOnce(imageResponse());vi.stubGlobal("fetch",fetcher);
      expect((await t.get()).status).toBe(200);expect(fetcher).toHaveBeenCalledTimes(3);expect(t.objects.size).toBe(1);
    }finally{t.sql.close();}
  });
  it("元数据与图片共享 5 秒截止时间，元数据正文也受限时保护",async()=>{
    const t=await setup();try{
      vi.useFakeTimers();const started=deferred<void>();
      const fetcher=vi.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{started.resolve();setTimeout(()=>resolve(Response.json({source:"link-tag"})),4000);})).mockResolvedValueOnce(new Response(new ReadableStream({start(){}})));vi.stubGlobal("fetch",fetcher);
      const operation=t.get();await started.promise;await vi.advanceTimersByTimeAsync(5001);expect((await operation).status).toBe(504);expect(fetcher).toHaveBeenCalledTimes(2);expect(t.objects.size).toBe(0);
      const metadataStarted=deferred<void>();fetcher.mockReset().mockImplementationOnce(async()=>{metadataStarted.resolve();return new Response(new ReadableStream({start(){}}));});
      const metadataOperation=t.get();await metadataStarted.promise;await vi.advanceTimersByTimeAsync(5001);expect((await metadataOperation).status).toBe(504);expect(fetcher).toHaveBeenCalledTimes(1);
    }finally{t.sql.close();}
  });
  it("复用完整域名缓存、并发请求合并；私密普通图片与自动图标分开去重",async()=>{
    const t=await setup();try{
      const upload=await t.call("/api/admin/images",{method:"POST",body:png});expect(upload.status).toBe(201);
      const fetcher=vi.fn(async(_url:URL|RequestInfo,_init?:RequestInit)=>imageResponse());mockSource(fetcher);
      const urls=await Promise.all([cachedSiteIcon(t.env,"https://example.com/one"),cachedSiteIcon(t.env,"http://example.com/two")]);
      expect(urls[0]).toBe(urls[1]);expect(fetcher).toHaveBeenCalledTimes(1);expect(t.objects.size).toBe(2);
      expect(await cachedSiteIcon(t.env,"https://example.com/new")).toBe(urls[0]);expect(fetcher).toHaveBeenCalledTimes(1);
      expect(await cachedSiteIcon(t.env,"https://sub.example.com/new")).toBe(urls[0]);expect(fetcher).toHaveBeenCalledTimes(2);
      expect(t.sql.prepare("SELECT hostname FROM site_icon_cache ORDER BY hostname").all().map((r:any)=>r.hostname)).toEqual(["example.com","sub.example.com"]);
      expect(String(fetcher.mock.calls[0][0])).toBe("https://favicon.vemetric.com/example.com?size=128&format=png");
      const list=await (await t.call("/api/admin/images")).json() as any;
      expect(list.items.filter((i:any)=>i.managedIcon)).toHaveLength(1);expect(list.items.find((i:any)=>i.managedIcon).folder).toBe("站点图标");
      expect((await (await t.call("/api/admin/images?visibility=private")).json() as any).items).toHaveLength(1);
      expect((await (await t.call("/api/admin/images?visibility=shared")).json() as any).items).toHaveLength(0);
    }finally{t.sql.close();}
  });
  it("新增站点立即返回，图标后台回写，下次读取显示；已有自定义图标不触发下载",async()=>{
    const t=await setup();try{
      const gate=deferred<Response>(),started=deferred<void>();const fetcher=vi.fn(()=>{started.resolve();return gate.promise;});mockSource(fetcher);
      const response=await t.add();expect(response.status).toBe(201);const saved=await response.json() as any;expect(saved.entries[0].icon).toBe("");
      await started.promise;expect(t.tasks).toHaveLength(1);gate.resolve(imageResponse());await Promise.all(t.tasks);
      const icon=t.sql.prepare("SELECT icon FROM entries WHERE id = ?").get(saved.id).icon;expect(icon).toMatch(/^\/icons\/[a-f0-9]{32}$/);
      const nav=await (await t.call("/api/public/navigation",{},false)).json() as any;expect(nav.entries[0].icon).toBe(icon);
      for(const custom of ["🌐","https://external.example/icon.png","/images/a/b"])expect((await t.add(custom)).status).toBe(201);
      expect(t.tasks).toHaveLength(1);expect(fetcher).toHaveBeenCalledTimes(1);
    }finally{t.sql.close();}
  });
  it.each(["emoji","url","deleted"])("后台获取期间发生 %s 时不覆盖或重建站点",async change=>{
    const t=await setup();try{
      const gate=deferred<Response>(),started=deferred<void>();mockSource(()=>{started.resolve();return gate.promise;});
      const saved=await (await t.add()).json() as any;await started.promise;
      if(change==="emoji")t.sql.prepare("UPDATE entries SET icon = '🌐' WHERE id = ?").run(saved.id);
      if(change==="url")t.sql.prepare("UPDATE entries SET url = 'https://other.example/' WHERE id = ?").run(saved.id);
      if(change==="deleted")t.sql.prepare("DELETE FROM entries WHERE id = ?").run(saved.id);
      gate.resolve(imageResponse());await Promise.all(t.tasks);
      const row=t.sql.prepare("SELECT * FROM entries WHERE id = ?").get(saved.id);
      if(change==="deleted")expect(row).toBeUndefined();else expect(row.icon).toBe(change==="emoji"?"🌐":"");
    }finally{t.sql.close();}
  });
  it("图标访问随公开站点/分类/分组变化；管理员可预览未引用图标；普通私密图片不能通过图标路由访问",async()=>{
    const t=await setup();try{
      mockSource(async()=>imageResponse());const {iconUrl}=await (await t.get()).json() as any;
      expect((await t.call(iconUrl,{},false)).status).toBe(404);expect((await t.call(iconUrl)).status).toBe(200);
      const saved=await (await t.add(iconUrl)).json() as any;
      const res=await t.call(iconUrl,{},false);expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("private, no-cache, must-revalidate");expect(res.headers.get("content-type")).toBe("image/png");
      const head=await t.call(iconUrl,{method:"HEAD"},false);expect(head.status).toBe(200);expect(await head.text()).toBe("");
      for(const [hide,show] of [["UPDATE entries SET visibility='private'","UPDATE entries SET visibility='public'"],["UPDATE categories SET visibility='private'","UPDATE categories SET visibility='public'"],["UPDATE entries SET subcategory=NULL","UPDATE entries SET subcategory='常用'"]]){
        t.sql.exec(hide);expect((await t.call(iconUrl,{},false)).status).toBe(404);t.sql.exec(show);expect((await t.call(iconUrl,{},false)).status).toBe(200);
      }
      const id=iconUrl.split("/").at(-1);
      expect((await t.call(`/api/admin/images/${id}`,{method:"PATCH",body:'{"shared":true}'})).status).toBe(400);
      t.sql.prepare("DELETE FROM entries WHERE id = ?").run(saved.id);expect((await t.call(iconUrl,{},false)).status).toBe(404);expect(t.objects.size).toBe(1);
      const ordinary=await (await t.call("/api/admin/images",{method:"POST",body:png})).json() as any;
      expect((await t.call(`/icons/${ordinary.image.id}`)).status).toBe(404);
      expect((await t.call(`/api/admin/images/${id}`,{method:"DELETE"})).status).toBe(200);expect((await t.call(iconUrl)).status).toBe(404);expect(t.sql.prepare("SELECT COUNT(*) n FROM site_icon_cache").get().n).toBe(0);
    }finally{t.sql.close();}
  });
  it("公开图标一次 D1 查询完成校验，ETag 命中省去 R2；权限撤销后不能返回 304",async()=>{
    const t=await setup();try{
      mockSource(async()=>imageResponse());const icon=await cachedSiteIcon(t.env,"https://example.com/");await t.add(icon);
      const queries=vi.spyOn(t.env.DB,"prepare"),reads=vi.spyOn(t.env.IMAGES_BUCKET!,"get");
      const first=await t.call(icon,{},false);expect(first.status).toBe(200);expect(queries).toHaveBeenCalledTimes(1);expect(reads).toHaveBeenCalledTimes(1);
      const etag=first.headers.get("etag")!;expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
      queries.mockClear();reads.mockClear();
      const next=await t.call(icon,{headers:{"if-none-match":`"unrelated", W/${etag}`}},false);
      expect(next.status).toBe(304);expect(await next.text()).toBe("");expect(next.headers.has("content-length")).toBe(false);expect(queries).toHaveBeenCalledTimes(1);expect(reads).not.toHaveBeenCalled();
      const changed=await t.call(icon,{headers:{"if-none-match":'"unrelated"'}},false);expect(changed.status).toBe(200);
      t.sql.exec("UPDATE entries SET visibility='private'");expect((await t.call(icon,{headers:{"if-none-match":etag}},false)).status).toBe(404);
      expect((await t.call(icon,{headers:{"if-none-match":etag}})).status).toBe(304);
      t.sql.exec("UPDATE image_library SET state='deleting'");expect((await t.call(icon,{headers:{"if-none-match":etag}})).status).toBe(404);
    }finally{t.sql.close();}
  });
  it("内部边缘缓存复用图片但始终校验当前权限，不能通过内部键绕过；私密管理员缓存不能泄露",async()=>{
    const t=await setup();try{
      const stored=new Map<string,Response>();
      const edge={match:vi.fn(async(key:Request)=>stored.get(key.url)?.clone()),put:vi.fn(async(key:Request,value:Response)=>{stored.set(key.url,value.clone());})};
      vi.stubGlobal("caches",{default:edge});mockSource(async()=>imageResponse());
      const icon=await cachedSiteIcon(t.env,"https://example.com/");await t.add(icon);
      const reads=vi.spyOn(t.env.IMAGES_BUCKET!,"get");
      const first=await t.call(icon,{},false);expect(new Uint8Array(await first.arrayBuffer())).toEqual(png);await Promise.all(t.tasks);expect(reads).toHaveBeenCalledTimes(1);expect(edge.put).toHaveBeenCalledTimes(1);
      expect(edge.put.mock.calls[0][0].headers.has("cookie")).toBe(false);expect(edge.put.mock.calls[0][1].headers.get("cache-control")).toBe("public, max-age=86400");
      const cached=await t.call(icon,{},false);expect(new Uint8Array(await cached.arrayBuffer())).toEqual(png);expect(reads).toHaveBeenCalledTimes(1);expect(cached.headers.get("cache-control")).toBe("private, no-cache, must-revalidate");
      const head=await t.call(icon,{method:"HEAD"},false);expect(head.status).toBe(200);expect(await head.text()).toBe("");expect(reads).toHaveBeenCalledTimes(1);
      const internal=new URL([...stored.keys()][0]).pathname;expect((await t.call(internal,{},false)).status).toBe(404);
      const before=edge.match.mock.calls.length;t.sql.exec("UPDATE categories SET visibility='private'");
      expect((await t.call(icon,{},false)).status).toBe(404);expect(edge.match).toHaveBeenCalledTimes(before);
      expect((await t.call(icon)).status).toBe(200);expect(reads).toHaveBeenCalledTimes(1);
      t.sql.exec("UPDATE categories SET visibility='public'; UPDATE entries SET subcategory=NULL");expect((await t.call(icon,{},false)).status).toBe(404);
      t.sql.exec("UPDATE entries SET subcategory='常用'; UPDATE image_library SET state='deleting'");expect((await t.call(icon)).status).toBe(404);
    }finally{t.sql.close();}
  });
  it("Cache API 缺失或失败时回退 R2，HEAD 未命中不缓存空正文；普通图床仍禁止缓存",async()=>{
    const t=await setup();try{
      mockSource(async()=>imageResponse());const icon=await cachedSiteIcon(t.env,"https://example.com/");await t.add(icon);
      const edge={match:vi.fn(async()=>{throw new Error("cache unavailable");}),put:vi.fn(async()=>{throw new Error("cache full");})};vi.stubGlobal("caches",{default:edge});
      const head=await t.call(icon,{method:"HEAD"},false);expect(head.status).toBe(200);expect(await head.text()).toBe("");expect(edge.put).not.toHaveBeenCalled();
      expect((await t.call(icon,{},false)).status).toBe(200);await Promise.all(t.tasks);expect(edge.put).toHaveBeenCalledTimes(1);
      const ordinary=await (await t.call("/api/admin/images",{method:"POST",body:png})).json() as any;
      expect((await t.call(ordinary.image.previewUrl)).headers.get("cache-control")).toBe("no-store");
      const shared=await (await t.call(`/api/admin/images/${ordinary.image.id}`,{method:"PATCH",body:'{"shared":true}'})).json() as any;
      expect((await t.call(shared.image.shareUrl,{},false)).headers.get("cache-control")).toBe("no-store");
    }finally{t.sql.close();}
  });
  it("手动刷新成功才切换缓存，保留旧图标及旧引用；失败时原缓存仍可用",async()=>{
    const t=await setup();try{
      mockSource(async()=>imageResponse());const first=await cachedSiteIcon(t.env,"https://example.com/");
      const changed=Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"),c=>c.charCodeAt(0));mockSource(async()=>new Response(changed));
      const next=await cachedSiteIcon(t.env,"https://example.com/",true);expect(next).not.toBe(first);expect(t.objects.size).toBe(2);expect((await t.call(first)).status).toBe(200);
      mockSource(async()=>new Response("failed",{status:500}));expect((await t.get("https://example.com/",true)).status).toBe(502);expect(await cachedSiteIcon(t.env,"https://example.com/")).toBe(next);
    }finally{t.sql.close();}
  });
  it("并发持久化相同内容不会创建重复对象或删除胜出记录",async()=>{
    const t=await setup();try{
      const settled=await Promise.allSettled([saveImageBytes(t.env,png,{name:"one",folder:"站点图标",sourceHost:"one.example"}),saveImageBytes(t.env,png,{name:"two",folder:"站点图标",sourceHost:"two.example"})]);
      expect(settled.some(r=>r.status==="fulfilled")).toBe(true);expect(t.objects.size).toBe(1);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library WHERE state='ready'").get().n).toBe(1);
    }finally{t.sql.close();}
  });
  it("R2/D1 失败不影响新站点保存，失败对象被清理，未迁移时手动获取给出指引",async()=>{
    const t=await setup();try{
      vi.spyOn(console,"warn").mockImplementation(()=>{});mockSource(async()=>imageResponse());t.failPut();expect((await t.add()).status).toBe(201);await Promise.all(t.tasks);
      expect(t.sql.prepare("SELECT icon FROM entries").get().icon).toBe("");expect(t.objects.size).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
      expect((await t.get()).status).toBe(503);
      t.sql.exec("DROP TABLE site_icon_cache");expect(await (await t.get()).text()).toContain("0012_site_icons.sql");
    }finally{t.sql.close();}
    const d=await setup();try{
      mockSource(async()=>imageResponse());const original=d.env.DB.prepare.bind(d.env.DB);
      d.env.DB.prepare=(query:string)=>{if(query.includes("SET state = 'ready'"))throw new Error("D1 failed");return original(query);};
      expect((await d.get()).status).toBe(503);expect(d.objects.size).toBe(0);expect(d.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
    }finally{d.sql.close();}
  });
  it("鉴权/CSRF/输入校验，以及固定来源重定向限制",async()=>{
    const t=await setup();try{
      const fetcher=vi.fn(async()=>imageResponse());mockSource(fetcher);
      expect((await t.call("/api/admin/site-icons",{method:"POST",body:'{}'},false)).status).toBe(401);
      expect((await t.call("/api/admin/site-icons",{method:"POST",body:'{}',headers:{origin:"https://evil.example"}})).status).toBe(403);
      for(const url of ["file:///etc/passwd","https://user:pass@example.com","http://127.0.0.1","http://[::1]","http://localhost","http://home.local","https://example.com@127.0.0.1"]){expect((await t.get(url)).status).toBe(400);}
      expect((await t.call("/api/admin/site-icons",{method:"POST",body:'null'})).status).toBe(400);expect(fetcher).not.toHaveBeenCalled();
      mockSource(async()=>new Response(null,{status:302,headers:{location:"https://evil.example/a.png"}}));expect((await t.get()).status).toBe(502);
      const allowed=vi.fn().mockResolvedValueOnce(new Response(null,{status:302,headers:{location:"/cached.png"}})).mockResolvedValueOnce(imageResponse());mockSource(allowed);expect((await t.get()).status).toBe(200);expect(allowed).toHaveBeenCalledTimes(2);
      expect(allowed.mock.calls.every((args:any[])=>args[1].redirect==="manual")).toBe(true);
    }finally{t.sql.close();}
  });
  it("拒绝伪图片、SVG、超限声明和超限流；超时涵盖响应体读取",async()=>{
    const t=await setup();try{
      for(const response of [new Response("<svg/>"),new Response("<html/>"),new Response(png,{headers:{"content-length":String(1024*1024+1)}}),new Response(new Uint8Array(1024*1024+1))]){
        mockSource(async()=>response);expect((await t.get()).status).toBeGreaterThanOrEqual(400);
      }
      expect(t.objects.size).toBe(0);
      vi.useFakeTimers();const started=deferred<void>();mockSource(async()=>{started.resolve();return new Response(new ReadableStream({start(){}}));});
      const operation=t.get();await started.promise;await vi.advanceTimersByTimeAsync(5001);expect((await operation).status).toBe(504);expect(t.objects.size).toBe(0);
    }finally{t.sql.close();}
  });
  it("临时来源错误或网络中断最多重试一次，不把来源故障误报成站点没有图标",async()=>{
    const t=await setup();try{
      const fetcher=vi.fn().mockResolvedValueOnce(new Response(null,{status:503})).mockResolvedValueOnce(imageResponse());mockSource(fetcher);
      expect((await t.get()).status).toBe(200);expect(fetcher).toHaveBeenCalledTimes(2);
      fetcher.mockClear().mockRejectedValueOnce(new TypeError("network reset")).mockResolvedValueOnce(imageResponse());
      expect((await t.get("https://other.example/")).status).toBe(200);expect(fetcher).toHaveBeenCalledTimes(2);
      fetcher.mockReset().mockImplementation(async()=>new Response(null,{status:503}));
      const failed=await t.get("https://failed.example/");expect(failed.status).toBe(502);
      expect(await failed.json()).toMatchObject({code:"ICON_SOURCE_UNAVAILABLE",error:expect.stringContaining("HTTP 503")});expect(fetcher).toHaveBeenCalledTimes(2);
    }finally{t.sql.close();}
  });
  it("来源拒绝、限流和 Retry-After 不重试；格式和大小校验失败不给浏览器兜底标记",async()=>{
    const t=await setup();try{
      for(const [status,headers] of [[403,{}],[429,{}],[503,{"retry-after":"60"}]] as const){
        const fetcher=vi.fn(async()=>new Response(null,{status,headers}));mockSource(fetcher);
        const response=await t.get();expect(response.status).toBe(502);expect(await response.json()).toMatchObject({code:"ICON_SOURCE_UNAVAILABLE",error:expect.stringContaining(`HTTP ${status}`)});expect(fetcher).toHaveBeenCalledTimes(1);
      }
      for(const [response,status] of [[new Response("<svg/>"),415],[new Response(new Uint8Array(1024*1024+1)),413]] as const){
        const fetcher=vi.fn(async()=>response);mockSource(fetcher);
        const result=await t.get();expect(result.status).toBe(status);expect(await result.json()).not.toHaveProperty("code");expect(fetcher).toHaveBeenCalledTimes(1);
      }
    }finally{t.sql.close();}
  });
  it("重试与首个请求共享 5 秒截止时间，不延长后台任务",async()=>{
    const t=await setup();try{
      vi.useFakeTimers();const started=deferred<void>();let calls=0;
      mockSource(()=>{calls++;started.resolve();return calls===1?new Promise<Response>(r=>setTimeout(()=>r(new Response(null,{status:503})),4000)):new Promise<Response>(()=>{});});
      const operation=t.get();await started.promise;await vi.advanceTimersByTimeAsync(5001);
      const result=await operation;expect(result.status).toBe(504);expect(await result.json()).toMatchObject({code:"ICON_SOURCE_UNAVAILABLE"});expect(calls).toBe(2);
    }finally{t.sql.close();}
  });
  it("SVG 来源作为 JSON 转换数据交给已登录编辑器，仅转换后的 PNG 才存入图床",async()=>{
    const t=await setup();try{
      const svg='<?xml version="1.0"?><!-- icon --><svg xmlns="http://www.w3.org/2000/svg" width="48" height="46"><path fill="#863bff" d="M0 0h48v46H0z"/></svg>';
      const fetcher=vi.fn(async()=>new Response(svg,{headers:{"content-type":"image/png"}}));mockSource(fetcher);
      const source=await t.get("https://d-vps.com/",true);expect(source.status).toBe(200);
      expect(source.headers.get("content-type")).toContain("application/json");expect(source.headers.get("cache-control")).toBe("no-store");
      const data=await source.json() as any;expect(data.conversion.mime).toBe("image/svg+xml");expect(atob(data.conversion.base64)).toBe(svg);expect(fetcher).toHaveBeenCalledTimes(1);
      expect(t.objects.size).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
      const converted=await t.call("/api/admin/site-icons",{method:"POST",body:png,headers:{"content-type":"image/png","x-icon-url":encodeURIComponent("https://d-vps.com/")}});
      expect(converted.status).toBe(200);const {iconUrl}=await converted.json() as any;
      expect(iconUrl).toMatch(/^\/icons\/[a-f0-9]{32}$/);expect(t.objects.size).toBe(1);
      expect(t.sql.prepare("SELECT mime,folder,source_host FROM image_library").get()).toMatchObject({mime:"image/png",folder:"站点图标",source_host:"d-vps.com"});
      expect(await cachedSiteIcon(t.env,"https://d-vps.com/new")).toBe(iconUrl);expect(fetcher).toHaveBeenCalledTimes(1);
      expect((await t.call(iconUrl,{},false)).status).toBe(404);await t.add(iconUrl,"https://d-vps.com/");expect((await t.call(iconUrl,{},false)).status).toBe(200);
      expect((await t.call("/api/admin/images",{method:"POST",body:svg})).status).toBe(415);
    }finally{t.sql.close();}
  });
  it("SVG 转换不放行 HTML、DOCTYPE 或原始 SVG 上传；PNG 回传保留鉴权和来源检查",async()=>{
    const t=await setup();try{
      for(const content of ['<html><svg xmlns="http://www.w3.org/2000/svg"/></html>','<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"/>']){
        mockSource(async()=>new Response(content,{headers:{"content-type":"image/svg+xml"}}));expect((await t.get()).status).toBe(415);
      }
      const upload=(bytes:BodyInit=png,admin=true,headers:Record<string,string>={})=>t.call("/api/admin/site-icons",{method:"POST",body:bytes,headers:{"content-type":"image/png","x-icon-url":encodeURIComponent("https://d-vps.com/"),...headers}},admin);
      expect((await upload(png,false)).status).toBe(401);expect((await upload(png,true,{origin:"https://evil.example"})).status).toBe(403);
      expect((await upload('<svg xmlns="http://www.w3.org/2000/svg"/>')).status).toBe(415);
      expect((await upload(png,true,{"x-icon-url":encodeURIComponent("http://127.0.0.1/")})).status).toBe(400);
      expect((await upload(png,true,{"x-icon-url":"%invalid"})).status).toBe(400);
      expect((await upload(new Uint8Array(1024*1024+1))).status).toBe(400);expect(t.objects.size).toBe(0);
    }finally{t.sql.close();}
  });
  it.each([200,404,410])("来源 HTTP %s 的占位图统一提示不存在，不返回转换数据、不入库",async status=>{
    const t=await setup();try{
      const fetcher=vi.fn(async()=>new Response(placeholderSvg(),{status,headers:{"content-type":"image/svg+xml"}}));mockSource(fetcher);
      for(const preview of [false,true]){
        fetcher.mockClear();const result=await t.call("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url:"https://go.sssc.nyc.mn/",preview})});
        expect(result.status).toBe(404);expect(await result.json()).toEqual({error:"未找到站点图标。",code:"ICON_NOT_FOUND"});expect(fetcher).toHaveBeenCalledTimes(1);
      }
      expect(t.objects.size).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
    }finally{t.sql.close();}
  });
  it("已存旧图标链接的预览只读且先验证，正常 PNG/SVG 可预览但不自动保存",async()=>{
    const t=await setup();try{
      for(const [bytes,mime] of [[png,"image/png"],['<svg xmlns="http://www.w3.org/2000/svg" width="48" height="46"><text>G</text></svg>',"image/svg+xml"]] as const){
        mockSource(async()=>new Response(bytes,{headers:{"content-type":mime}}));
        const response=await t.call("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url:"https://example.com/",preview:true})});
        expect(response.status).toBe(200);expect(await response.json()).toMatchObject({preview:{mime,base64:expect.any(String)}});
      }
      expect(t.objects.size).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
      expect((await t.call("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url:"https://example.com/",preview:true})},false)).status).toBe(401);
    }finally{t.sql.close();}
  });
  it("后台遇到占位图不回写站点图标",async()=>{
    const t=await setup();try{
      vi.spyOn(console,"warn").mockImplementation(()=>{});mockSource(async()=>new Response(placeholderSvg()));
      expect((await t.add()).status).toBe(201);await Promise.all(t.tasks);
      expect(t.sql.prepare("SELECT icon FROM entries").get().icon).toBe("");expect(t.objects.size).toBe(0);
    }finally{t.sql.close();}
  });
});
