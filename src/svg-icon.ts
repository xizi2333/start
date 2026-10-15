import { ApiError } from "./api";
import { isIconPlaceholder } from "./icon-placeholder";

export async function svgIconPng(encoded:string):Promise<Blob> {
  if (!encoded || encoded.length>Math.ceil(1024*1024/3)*4) throw new Error("SVG 图标超过大小限制。");
  let bytes:Uint8Array<ArrayBuffer>;
  try { bytes=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0)); }
  catch { throw new Error("SVG 图标数据无效。"); }
  if (bytes.length>1024*1024) throw new Error("SVG 图标超过大小限制。");
  if (isIconPlaceholder(bytes)) throw new ApiError("未找到站点图标。",404,"ICON_NOT_FOUND");
  const objectUrl=URL.createObjectURL(new Blob([bytes],{type:"image/svg+xml"}));
  const image=new Image();
  try {
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>finish(new Error("SVG 图标转换超时。")),6000);
      const finish=(error?:Error)=>{
        clearTimeout(timeout);image.onload=null;image.onerror=null;
        if (error) reject(error); else resolve();
      };
      image.onload=()=>finish();image.onerror=()=>finish(new Error("SVG 图标无法解码，原图标已保留。"));
      // Image mode disables scripts and external resources. Never insert SVG into the page DOM.
      image.src=objectUrl;
    });
    const width=image.naturalWidth,height=image.naturalHeight;
    if (!width || !height || width*height>40_000_000) throw new Error("SVG 图标尺寸无效或过大。");
    const scale=Math.min(1,256/Math.max(width,height)),canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    const context=canvas.getContext("2d");if (!context) throw new Error("当前浏览器无法转换 SVG 图标。");
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error("SVG 图标转换失败。")),"image/png"));
    if (!png.size || png.size>1024*1024 || png.type!=="image/png") throw new Error("转换后的图标格式或大小无效。");
    return png;
  } finally { image.onload=null;image.onerror=null;URL.revokeObjectURL(objectUrl); }
}
