import { api } from "./api";

export async function siteIconPreview(url:string):Promise<Blob> {
  const {preview}=await api<{preview?:{mime?:string;base64?:string}}>("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url,preview:true})});
  if (!preview || typeof preview.base64!=="string" || preview.base64.length>Math.ceil(1024*1024/3)*4) throw new Error("图标预览响应无效。");
  if (preview.mime==="image/svg+xml") {
    const {svgIconPng}=await import("./svg-icon");return svgIconPng(preview.base64);
  }
  if (!["image/png","image/jpeg","image/gif","image/webp","image/x-icon"].includes(preview.mime??"")) throw new Error("图标预览格式无效。");
  let bytes:Uint8Array<ArrayBuffer>;
  try { bytes=Uint8Array.from(atob(preview.base64),char=>char.charCodeAt(0)); } catch { throw new Error("图标预览数据无效。"); }
  if (!bytes.length || bytes.length>1024*1024) throw new Error("图标预览大小无效。");
  return new Blob([bytes],{type:preview.mime});
}

export async function requestSiteIcon(url: string): Promise<{iconUrl:string}> {
  let result=await api<{iconUrl?:string;conversion?:{mime?:string;base64?:string}}>("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url,refresh:true})});
  if (result.conversion) {
    if (result.conversion.mime!=="image/svg+xml" || typeof result.conversion.base64!=="string") throw new Error("图标转换响应无效。");
    const {svgIconPng}=await import("./svg-icon");
    const png=await svgIconPng(result.conversion.base64);
    result=await api<{iconUrl:string}>("/api/admin/site-icons",{method:"POST",body:png,headers:{"content-type":"image/png","x-icon-url":encodeURIComponent(url)}});
  }
  if (typeof result.iconUrl!=="string" || !/^\/icons\/[a-f0-9]{32}$/.test(result.iconUrl)) throw new Error("图标响应无效，请检查前后端版本。");
  return {iconUrl:result.iconUrl};
}
