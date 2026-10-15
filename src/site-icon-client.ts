import { api, ApiError } from "./api";
import { iconFromLink } from "./icon-url";

function browserCanLoad(url: string): Promise<boolean> {
  return new Promise(resolve=>{
    const image=new Image();
    const timeout=setTimeout(()=>finish(false),6000);
    const finish=(available:boolean)=>{
      clearTimeout(timeout);image.onload=null;image.onerror=null;resolve(available);
    };
    image.onload=()=>finish(image.naturalWidth>0 && image.naturalHeight>0);
    image.onerror=()=>finish(false);
    image.referrerPolicy="no-referrer";
    // Display-only fallback: no cross-origin pixel read or upload, so CORS is unnecessary.
    image.src=url;
  });
}

export async function requestSiteIcon(url: string): Promise<{iconUrl:string;hosted:boolean}> {
  try {
    let result=await api<{iconUrl?:string;conversion?:{mime?:string;base64?:string}}>("/api/admin/site-icons",{method:"POST",body:JSON.stringify({url,refresh:true})});
    if (result.conversion) {
      if (result.conversion.mime!=="image/svg+xml" || typeof result.conversion.base64!=="string") throw new Error("图标转换响应无效。");
      const {svgIconPng}=await import("./svg-icon");
      const png=await svgIconPng(result.conversion.base64);
      result=await api<{iconUrl:string}>("/api/admin/site-icons",{method:"POST",body:png,headers:{"content-type":"image/png","x-icon-url":encodeURIComponent(url)}});
    }
    if (typeof result.iconUrl!=="string" || !/^\/icons\/[a-f0-9]{32}$/.test(result.iconUrl)) throw new Error("图标响应无效，请检查前后端版本。");
    return {iconUrl:result.iconUrl,hosted:true};
  } catch (caught) {
    // Do not bypass authentication, storage failures, size checks or format validation.
    if (!(caught instanceof ApiError) || ![502,504].includes(caught.status??0) || caught.code!=="ICON_SOURCE_UNAVAILABLE") throw caught;
    const source=iconFromLink(url);
    if (!source || !await browserCanLoad(source)) throw caught;
    return {iconUrl:source,hosted:false};
  }
}
