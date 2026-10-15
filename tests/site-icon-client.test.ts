import { afterEach, describe, expect, it, vi } from "vitest";
import { requestSiteIcon } from "../src/site-icon-client";
import { iconFromLink } from "../src/icon-url";

const url="https://neoheberg.fr/?lang=en", managed="/icons/0123456789abcdef0123456789abcdef";
const conversion=vi.hoisted(()=>({svgIconPng:vi.fn()}));
vi.mock("../src/svg-icon",()=>conversion);
function browserImage(mode:"load"|"error"|"timeout"="load") {
  const created:FakeImage[]=[];
  class FakeImage {
    onload:(()=>void)|null=null;onerror:(()=>void)|null=null;
    naturalWidth=32;naturalHeight=32;referrerPolicy="";source="";
    constructor(){created.push(this);}
    set src(value:string){this.source=value;if(mode!=="timeout")queueMicrotask(()=>mode==="load"?this.onload?.():this.onerror?.());}
  }
  vi.stubGlobal("Image",FakeImage);return created;
}
const sourceError=(status=502,code="ICON_SOURCE_UNAVAILABLE")=>Response.json({error:"图标来源请求失败",code},{status});
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();conversion.svgIconPng.mockReset();});

describe("手动图标获取浏览器兜底",()=>{
  it("服务器成功时使用托管 URL，不请求浏览器来源",async()=>{
    const images=browserImage();const fetcher=vi.fn(async()=>Response.json({iconUrl:managed}));vi.stubGlobal("fetch",fetcher);
    expect(await requestSiteIcon(url)).toEqual({iconUrl:managed,hosted:true});expect(images).toHaveLength(0);expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([502,504])("来源故障 HTTP %s 时仅使用浏览器验证成功的固定来源链接",async status=>{
    const images=browserImage();vi.stubGlobal("fetch",async()=>sourceError(status));
    expect(await requestSiteIcon(url)).toEqual({iconUrl:"https://www.faviconextractor.com/favicon/neoheberg.fr?larger=true",hosted:false});
    expect(images).toHaveLength(1);expect(images[0].referrerPolicy).toBe("no-referrer");expect(images[0].onload).toBeNull();expect(images[0].onerror).toBeNull();
  });
  it("浏览器也加载失败时保留来源错误，让编辑器保留原图标",async()=>{
    browserImage("error");vi.stubGlobal("fetch",async()=>sourceError());await expect(requestSiteIcon(url)).rejects.toMatchObject({code:"ICON_SOURCE_UNAVAILABLE"});
  });
  it("登录、CSRF、格式、大小、存储错误以及无明确来源标记的 502 不进入兜底",async()=>{
    const images=browserImage();
    for(const status of [400,401,403,413,415,503]){
      vi.stubGlobal("fetch",async()=>sourceError(status));await expect(requestSiteIcon(url)).rejects.toMatchObject({status});
    }
    vi.stubGlobal("fetch",async()=>sourceError(502,"UNRELATED_FAILURE"));await expect(requestSiteIcon(url)).rejects.toMatchObject({status:502});expect(images).toHaveLength(0);
  });
  it("拒绝服务端返回不受信任的 URL，来源地址只包含域名",async()=>{
    const images=browserImage();vi.stubGlobal("fetch",async()=>Response.json({iconUrl:"https://other.example/arbitrary.png"}));
    await expect(requestSiteIcon(url)).rejects.toThrow("图标响应无效");expect(images).toHaveLength(0);
    expect(iconFromLink(url)).not.toContain("lang");expect(iconFromLink("file:///private")).toBe("");
  });
  it("浏览器兜底最多等待 6 秒，迟到的加载事件已被解除",async()=>{
    vi.useFakeTimers();const images=browserImage("timeout");vi.stubGlobal("fetch",async()=>sourceError());
    const request=requestSiteIcon(url);const check=expect(request).rejects.toMatchObject({status:502});
    await vi.advanceTimersByTimeAsync(6001);await check;expect(images[0].onload).toBeNull();expect(images[0].onerror).toBeNull();
  });
  it("SVG 转换为 PNG 后回传，同样只有保存成功才返回托管 URL",async()=>{
    const png=new Blob(["PNG conversion test"],{type:"image/png"}),images=browserImage();conversion.svgIconPng.mockResolvedValue(png);
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({conversion:{mime:"image/svg+xml",base64:"PHN2Zy8+"}})).mockResolvedValueOnce(Response.json({iconUrl:managed}));vi.stubGlobal("fetch",fetcher);
    expect(await requestSiteIcon(url)).toEqual({iconUrl:managed,hosted:true});expect(conversion.svgIconPng).toHaveBeenCalledWith("PHN2Zy8+");
    expect(fetcher).toHaveBeenCalledTimes(2);expect(images).toHaveLength(0);
    expect(fetcher.mock.calls[1][1]).toMatchObject({body:png,headers:expect.objectContaining({"content-type":"image/png","x-icon-url":encodeURIComponent(url)})});
  });
  it("转换失败或 PNG 保存失败都保留错误，不改用未保存的数据",async()=>{
    browserImage();const source=()=>Response.json({conversion:{mime:"image/svg+xml",base64:"PHN2Zy8+"}});
    const fetcher=vi.fn(async()=>source());vi.stubGlobal("fetch",fetcher);conversion.svgIconPng.mockRejectedValue(new Error("SVG 无法解码"));
    await expect(requestSiteIcon(url)).rejects.toThrow("SVG 无法解码");expect(fetcher).toHaveBeenCalledTimes(1);
    conversion.svgIconPng.mockResolvedValue(new Blob(["png"],{type:"image/png"}));fetcher.mockReset().mockResolvedValueOnce(source()).mockResolvedValueOnce(Response.json({error:"保存失败"},{status:503}));
    await expect(requestSiteIcon(url)).rejects.toMatchObject({status:503});expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
