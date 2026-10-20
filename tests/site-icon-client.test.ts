import { afterEach, describe, expect, it, vi } from "vitest";
import { requestSiteIcon,siteIconPreview } from "../src/site-icon-client";
const url="https://example.com/",managed="/icons/0123456789abcdef0123456789abcdef";
const conversion=vi.hoisted(()=>({svgIconPng:vi.fn()}));vi.mock("../src/svg-icon",()=>conversion);
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();conversion.svgIconPng.mockReset();});

function browserImage(loaded=true) {
  const images:{src:string;referrerPolicy:string}[]=[];
  class MockImage {
    onload:(()=>void)|null=null;onerror:(()=>void)|null=null;
    naturalWidth=32;naturalHeight=32;referrerPolicy="";value="";
    constructor(){images.push(this);}
    set src(value:string){this.value=value;queueMicrotask(()=>loaded?this.onload?.():this.onerror?.());}
    get src(){return this.value;}
  }
  vi.stubGlobal("Image",MockImage);return images;
}
describe("手动图标获取和已验证预览",()=>{
  it("服务器确认保存成功才使用托管链接",async()=>{
    const fetcher=vi.fn(async()=>Response.json({iconUrl:managed}));vi.stubGlobal("fetch",fetcher);
    expect(await requestSiteIcon(url)).toEqual({iconUrl:managed,hosted:true});expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([401,403,404,413,415,503])("HTTP %s 不使用浏览器兜底，保留鉴权、占位图和存储失败",async status=>{
    const ImageSpy=vi.fn();vi.stubGlobal("Image",ImageSpy);
    vi.stubGlobal("fetch",async()=>Response.json({error:"获取失败",code:status===404?"ICON_NOT_FOUND":"ICON_SOURCE_UNAVAILABLE"},{status}));
    await expect(requestSiteIcon(url)).rejects.toMatchObject({status});expect(ImageSpy).not.toHaveBeenCalled();
  });
  it("元数据无法验证时不会用可能包含默认占位图的外链兜底",async()=>{
    const ImageSpy=vi.fn();vi.stubGlobal("Image",ImageSpy);
    vi.stubGlobal("fetch",async()=>Response.json({error:"图标来源元数据无效。",code:"ICON_METADATA_INVALID"},{status:502}));
    await expect(requestSiteIcon(url)).rejects.toMatchObject({code:"ICON_METADATA_INVALID"});expect(ImageSpy).not.toHaveBeenCalled();
  });
  it.each([502,504])("来源 HTTP %s 时恢复浏览器直连同一第三方，仅返回外链且不上传",async status=>{
    const images=browserImage();
    const error=status===502?"图标来源请求失败（HTTP 403），不代表站点没有图标。请稍后重试。":"获取图标超时，请稍后重试。";
    const fetcher=vi.fn(async()=>Response.json({error,code:"ICON_SOURCE_UNAVAILABLE"},{status}));vi.stubGlobal("fetch",fetcher);
    expect(await requestSiteIcon("https://ip.net.coffee/private?q=secret")).toEqual({iconUrl:"https://favicon.vemetric.com/ip.net.coffee?size=128&format=png",hosted:false,sourceError:expect.stringContaining(error)});
    expect(images).toHaveLength(1);expect(images[0].src).toBe("https://favicon.vemetric.com/ip.net.coffee?size=128&format=png");expect(images[0].referrerPolicy).toBe("no-referrer");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("浏览器也加载失败或服务端故障未标记来源问题时，保留原错误",async()=>{
    const images=browserImage(false);
    const fetcher=vi.fn(async()=>Response.json({error:"来源请求失败",code:"ICON_SOURCE_UNAVAILABLE"},{status:502}));vi.stubGlobal("fetch",fetcher);
    await expect(requestSiteIcon(url)).rejects.toMatchObject({status:502,code:"ICON_SOURCE_UNAVAILABLE"});expect(images).toHaveLength(1);
    fetcher.mockResolvedValue(Response.json({error:"其他服务端错误"},{status:502}));
    await expect(requestSiteIcon(url)).rejects.toMatchObject({status:502,code:undefined});expect(images).toHaveLength(1);
  });
  it("浏览器加载最多等待 6 秒，超时清理事件处理并保留原错误",async()=>{
    vi.useFakeTimers();let image:{onload:unknown;onerror:unknown}|undefined;
    vi.stubGlobal("Image",class {onload=null;onerror=null;constructor(){image=this;}});
    vi.stubGlobal("fetch",async()=>Response.json({error:"来源请求失败",code:"ICON_SOURCE_UNAVAILABLE"},{status:504}));
    const result=requestSiteIcon(url);const rejected=expect(result).rejects.toMatchObject({status:504});
    await vi.advanceTimersByTimeAsync(6001);await rejected;expect(image).toMatchObject({onload:null,onerror:null});
  });
  it("拒绝服务端返回非托管地址",async()=>{
    vi.stubGlobal("fetch",async()=>Response.json({iconUrl:"https://www.faviconextractor.com/favicon/example.com"}));
    await expect(requestSiteIcon(url)).rejects.toThrow("图标响应无效");
  });
  it("SVG 转 PNG 并成功保存后才返回托管 URL",async()=>{
    const png=new Blob(["png"],{type:"image/png"});conversion.svgIconPng.mockResolvedValue(png);
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({conversion:{mime:"image/svg+xml",base64:"PHN2Zy8+"}})).mockResolvedValueOnce(Response.json({iconUrl:managed}));vi.stubGlobal("fetch",fetcher);
    expect(await requestSiteIcon(url)).toEqual({iconUrl:managed,hosted:true});expect(fetcher.mock.calls[1][1]).toMatchObject({body:png,headers:expect.objectContaining({"content-type":"image/png"})});
  });
  it("转换失败和保存失败不回填未验证图标",async()=>{
    const source=()=>Response.json({conversion:{mime:"image/svg+xml",base64:"PHN2Zy8+"}});const fetcher=vi.fn(async()=>source());vi.stubGlobal("fetch",fetcher);
    conversion.svgIconPng.mockRejectedValue(new Error("SVG 无法解码"));await expect(requestSiteIcon(url)).rejects.toThrow("SVG 无法解码");expect(fetcher).toHaveBeenCalledTimes(1);
    conversion.svgIconPng.mockResolvedValue(new Blob(["png"],{type:"image/png"}));fetcher.mockReset().mockResolvedValueOnce(source()).mockResolvedValueOnce(Response.json({error:"保存失败"},{status:503}));
    await expect(requestSiteIcon(url)).rejects.toMatchObject({status:503});
  });
  it("预览返回已验证的图片 Blob，只读请求不会上传保存",async()=>{
    const fetcher=vi.fn(async(_input:RequestInfo|URL,_options:RequestInit)=>Response.json({preview:{mime:"image/png",base64:btoa("image preview bytes")}}));vi.stubGlobal("fetch",fetcher);
    const blob=await siteIconPreview(url);expect(blob.type).toBe("image/png");expect(await blob.text()).toBe("image preview bytes");
    expect(fetcher).toHaveBeenCalledTimes(1);expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toEqual({url,preview:true});
  });
  it("SVG 预览只转换不上传；占位和非法数据不返回可显示结果",async()=>{
    const png=new Blob(["png"],{type:"image/png"});conversion.svgIconPng.mockResolvedValue(png);
    const fetcher=vi.fn().mockResolvedValue(Response.json({preview:{mime:"image/svg+xml",base64:"PHN2Zy8+"}}));vi.stubGlobal("fetch",fetcher);
    expect(await siteIconPreview(url)).toBe(png);expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValue(Response.json({error:"未找到站点图标。",code:"ICON_NOT_FOUND"},{status:404}));await expect(siteIconPreview(url)).rejects.toMatchObject({code:"ICON_NOT_FOUND"});
    for(const preview of [{mime:"text/html",base64:btoa("<html>")},{mime:"image/png",base64:"%invalid"},{mime:"image/png",base64:""}]){
      fetcher.mockResolvedValue(Response.json({preview}));await expect(siteIconPreview(url)).rejects.toThrow();
    }
  });
});
