// Match the provider's gray, centered single-letter SVG template, not arbitrary letter-based logos.
export function isIconPlaceholder(bytes:Uint8Array):boolean {
  if (bytes.length>4096) return false;
  const svg=new TextDecoder().decode(bytes).trim();
  const parts=svg.match(/^<svg\b([^>]*)>\s*<rect\b([^>]*)\/>\s*<text\b([^>]*)>\s*[a-z0-9]\s*<\/text>\s*<\/svg>$/i);
  if (!parts) return false;
  const attr=(tag:string,name:string)=>tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`,"i"))?.[2].toLowerCase();
  return attr(parts[1],"width")==="100" && attr(parts[1],"height")==="100"
    && attr(parts[2],"width")==="100%" && attr(parts[2],"height")==="100%"
    && ["#ccc","#cccccc"].includes(attr(parts[2],"fill")??"")
    && attr(parts[3],"x")==="50%" && attr(parts[3],"y")==="50%"
    && attr(parts[3],"font-size")==="48" && attr(parts[3],"text-anchor")==="middle"
    && attr(parts[3],"dominant-baseline")==="middle" && ["#000","#000000"].includes(attr(parts[3],"fill")??"");
}
