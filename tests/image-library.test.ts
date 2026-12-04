import { describe, it, expect } from "vitest";
import { createSession } from "../src/auth";
import { detectImage, IMAGE_STORAGE_LIMIT_BYTES, MAX_IMAGE_BYTES, type ImageBucket } from "../src/image-library";
import worker, { type Env } from "../src/worker";

const sqliteModule="node:sqlite", fsModule="node:fs";
const {DatabaseSync}=await import(sqliteModule).catch(()=>({DatabaseSync:null}));
const {readFileSync,readdirSync}=await import(fsModule);
const png=Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="),c=>c.charCodeAt(0));
const origin="https://nav.example";
async function setup() {
  const sql=new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations").filter((f:string)=>f.endsWith(".sql")).sort()) sql.exec(readFileSync(`migrations/${file}`,"utf8"));
  const db={prepare(query:string) { let values:any[]=[]; return {bind(...args:unknown[]) {values=args;return this;}, async first(){return sql.prepare(query).get(...values)??null;},async all(){return {results:sql.prepare(query).all(...values),meta:{}};},async run(){return {results:[],meta:sql.prepare(query).run(...values)};} }; }} as unknown as D1Database;
  const objects=new Map<string,Uint8Array>(); let failPut=false,failDelete=false;
  const bucket:ImageBucket={async put(key,bytes){if(failPut)throw new Error("R2 failed");objects.set(key,new Uint8Array(bytes as Uint8Array));return {};},async get(key){const b=objects.get(key);return b?{body:new Blob([b as Uint8Array<ArrayBuffer>]).stream(),size:b.length}:null;},async delete(key){if(failDelete)throw new Error("R2 failed");objects.delete(key);}};
  const env={DB:db,IMAGES_BUCKET:bucket,ADMIN_PASSWORD:"test-only-password",SESSION_TOKEN_PEPPER:"image-tests-only",ASSETS:{fetch:async()=>new Response("page")}} as Env;
  const session=await createSession(env), cookie=session.cookie.split(";")[0];
  const call=(path:string,init:RequestInit={},admin=true)=>worker.fetch(new Request(origin+path,{...init,headers:{...(admin?{cookie,origin}:{}),...init.headers}}),env,{} as ExecutionContext);
  const upload=()=>call("/api/admin/images",{method:"POST",body:png,headers:{"x-image-name":encodeURIComponent("测试.png"),"content-type":"text/html"}});
  return {sql,env,objects,call,upload,failPut:(value:boolean)=>failPut=value,failDelete:(value:boolean)=>failDelete=value};
}
describe("图片格式校验",()=>{
  it("以内容识别而非扩展名或 MIME；拒绝 SVG、HTML、伪图片和超大像素 PNG",()=>{
    expect(detectImage(png)?.mime).toBe("image/png");
    for(const value of ["<svg onload='alert(1)'/>","<html>test</html>","PNG fake"] )expect(detectImage(new TextEncoder().encode(value))).toBeNull();
    const huge=png.slice();new DataView(huge.buffer).setUint32(16,100000);new DataView(huge.buffer).setUint32(20,100000);expect(detectImage(huge)).toBeNull();
  });
});
describe.skipIf(!DatabaseSync)("R2 图床鉴权及数据一致性",()=>{
  it("普通上传和站点图标共享容量预留，并发时不会超额写入 R2",async()=>{
    const t=await setup();
    const bucket=t.env.IMAGES_BUCKET!;
    const put=bucket.put.bind(bucket);
    let start!:()=>void, release!:()=>void;
    const started=new Promise<void>(resolve=>{start=resolve;});
    const writing=new Promise<void>(resolve=>{release=resolve;});
    bucket.put=async(...args)=>{start();await writing;return put(...args);};
    try{
      t.sql.prepare(`INSERT INTO image_library (id, object_key, name, mime, size, sha256, state, created_at, updated_at)
        VALUES ('old', 'old.png', '旧图', 'image/png', ?, 'old', 'failed', 0, 0)`).run(IMAGE_STORAGE_LIMIT_BYTES-png.length);
      const upload=t.upload();
      try{
        await started;
        const pending=t.sql.prepare("SELECT id FROM image_library WHERE state = 'uploading'").get();
        expect((await t.call(`/api/admin/images/${pending.id}`,{method:"DELETE"})).status).toBe(409);
        const full=await t.call("/api/admin/site-icons",{method:"POST",body:png,headers:{
          "content-type":"image/png","x-icon-url":encodeURIComponent("https://example.com"),
        }});
        expect(full.status).toBe(409);
        expect((await full.json() as {error:string}).error).toContain("0.5 GiB");
        expect(t.objects.size).toBe(0);
        const usage=await (await t.call("/api/admin/images?visibility=shared")).json();
        expect(usage).toMatchObject({items:[],usedBytes:IMAGE_STORAGE_LIMIT_BYTES,limitBytes:IMAGE_STORAGE_LIMIT_BYTES});
      }finally{release();await upload;}
      expect(await (await t.upload()).json()).toMatchObject({duplicate:true});
      expect(t.objects.size).toBe(1);
    }finally{t.sql.close();}
  });

  it("删除失败保留图床占用，清理成功后重新允许上传",async()=>{
    const t=await setup();try{
      const imageId="e".repeat(32);
      t.sql.prepare(`INSERT INTO image_library (id, object_key, name, mime, size, sha256, state, created_at, updated_at)
        VALUES (?, 'old.png', '旧图', 'image/png', ?, 'old', 'ready', 0, 0)`).run(imageId,IMAGE_STORAGE_LIMIT_BYTES);
      expect((await t.upload()).status).toBe(409);
      t.failDelete(true);
      expect((await t.call(`/api/admin/images/${imageId}`,{method:"DELETE"})).status).toBe(503);
      expect((await t.upload()).status).toBe(409);
      t.failDelete(false);
      const cleaned=await t.call(`/api/admin/images/${imageId}`,{method:"DELETE"});
      expect(await cleaned.json()).toMatchObject({ok:true,usedBytes:0,limitBytes:IMAGE_STORAGE_LIMIT_BYTES});
      expect((await t.upload()).status).toBe(201);
    }finally{t.sql.close();}
  });

  it("默认私密、私密去重、分享撤销和重新开启后旧链接失效",async()=>{
    const t=await setup();try {
      const response=await t.upload();expect(response.status).toBe(201);const {image}=await response.json() as any;
      expect(image.shared).toBe(false);expect(image.shareUrl).toBeNull();expect(t.objects.size).toBe(1);
      expect((await t.call(image.previewUrl,{},false)).status).toBe(401);
      expect((await t.call(image.previewUrl)).headers.get("content-type")).toBe("image/png");
      expect((await (await t.upload()).json() as any).duplicate).toBe(true);expect(t.objects.size).toBe(1);
      const share=async(shared:boolean)=>(await (await t.call(`/api/admin/images/${image.id}`,{method:"PATCH",body:JSON.stringify({shared})})).json() as any).image;
      const first=await share(true);const publicResponse=await t.call(first.shareUrl,{},false);expect(publicResponse.status).toBe(200);expect(publicResponse.headers.get("cache-control")).toBe("no-store");expect(publicResponse.headers.get("x-content-type-options")).toBe("nosniff");
      await share(false);expect((await t.call(first.shareUrl,{},false)).status).toBe(404);
      const next=await share(true);expect(next.shareUrl).not.toBe(first.shareUrl);expect((await t.call(first.shareUrl,{},false)).status).toBe(404);
      expect((await t.upload()).status).toBe(201);expect(t.objects.size).toBe(2); // Shared original is not reused by private upload.
    }finally{t.sql.close();}
  });
  it("上传失败清理元数据，删除失败立即撤销链接且保留重试入口",async()=>{
    const t=await setup();try{
      t.failPut(true);expect((await t.upload()).status).toBe(503);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
      t.failPut(false);const {image}=await (await t.upload()).json() as any;
      const shared=(await (await t.call(`/api/admin/images/${image.id}`,{method:"PATCH",body:'{"shared":true}'})).json() as any).image;
      t.failDelete(true);expect((await t.call(`/api/admin/images/${image.id}`,{method:"DELETE"})).status).toBe(503);expect((await t.call(shared.shareUrl,{},false)).status).toBe(404);
      expect(t.sql.prepare("SELECT state FROM image_library").get().state).toBe("deleting");
      t.failDelete(false);expect((await t.call(`/api/admin/images/${image.id}`,{method:"DELETE"})).status).toBe(200);expect(t.objects.size).toBe(0);
    }finally{t.sql.close();}
  });
  it("D1 完成写入失败时清理已上传对象",async()=>{
    const t=await setup();try{
      const original=t.env.DB.prepare.bind(t.env.DB);
      t.env.DB.prepare=(query:string)=>{if(query.includes("SET state = 'ready'"))throw new Error("D1 failed");return original(query);};
      expect((await t.upload()).status).toBe(503);expect(t.objects.size).toBe(0);expect(t.sql.prepare("SELECT COUNT(*) n FROM image_library").get().n).toBe(0);
    }finally{t.sql.close();}
  });
  it("鉴权、CSRF、文件大小、缺失绑定/迁移均给出正确错误",async()=>{
    const t=await setup();try{
      expect((await t.call("/admin/images/",{},false)).headers.get("location")).toContain("next=%2Fadmin%2Fimages%2F");
      expect((await t.call("/api/admin/images",{},false)).status).toBe(401);
      expect((await t.call("/api/admin/images",{method:"POST",body:png,headers:{origin:"https://evil.example"}})).status).toBe(403);
      expect((await t.call("/api/admin/images",{method:"POST",body:png,headers:{"content-length":String(MAX_IMAGE_BYTES+1)}})).status).toBe(400);
      expect((await t.call("/api/admin/images",{method:"POST",body:"<svg/>"})).status).toBe(415);
      const b=t.env.IMAGES_BUCKET;delete t.env.IMAGES_BUCKET;expect((await t.call("/api/admin/images")).status).toBe(503);t.env.IMAGES_BUCKET=b;
      t.sql.exec("DROP TABLE image_library");expect(await (await t.call("/api/admin/images")).text()).toContain("0011_image_library.sql");
    }finally{t.sql.close();}
  });
  it("分组和特殊字符名称安全保存，分页筛选不读取其他记录",async()=>{
    const t=await setup();try{
      const {image}=await (await t.upload()).json() as any;
      await t.call(`/api/admin/images/${image.id}`,{method:"PATCH",body:JSON.stringify({name:'<img onerror="x">%.png',folder:"图标"})});
      const data=await (await t.call("/api/admin/images?q=%25&folder="+encodeURIComponent("图标"))).json() as any;expect(data.items).toHaveLength(1);expect(data.items[0].shareUrl).toBeNull();
      expect((await (await t.call("/api/admin/images?visibility=shared")).json() as any).items).toEqual([]);
      expect((await t.call("/api/admin/images?cursor=invalid")).status).toBe(400);
    }finally{t.sql.close();}
  });
});
