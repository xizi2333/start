import { api } from "./api";
import { uiIcon } from "./ui-icons";
import type { LibraryImage } from "./image-library";

export function openImagePicker(onSelect:(url:string)=>void,trigger:HTMLElement) {
  if(document.querySelector(".emoji-picker-backdrop"))return;
  const esc=(v:string)=>v.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
  const backdrop=document.createElement("div");backdrop.className="emoji-picker-backdrop";
  backdrop.innerHTML=`<section class="emoji-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="hosted-icon-title"><div class="emoji-picker-heading"><h2 id="hosted-icon-title">图床图标</h2><button type="button" class="emoji-picker-close" aria-label="关闭图床选择">${uiIcon("close", 17)}</button></div><p class="form-hint">仅显示已开启外链的图片。<a href="/admin/images/" target="_blank" rel="noopener">打开图床上传 / 开启外链</a></p><form class="hosted-icon-search"><label class="sr-only" for="hosted-icon-query">搜索图片</label><input id="hosted-icon-query" placeholder="搜索图片名称" maxlength="160"><button type="submit" class="secondary-button">查询 / 刷新</button></form><p class="hosted-icon-status" role="status"></p><div class="hosted-icon-grid"></div><button type="button" class="secondary-button hosted-icon-more" hidden>加载更多</button></section>`;
  const parent=document.querySelector<HTMLElement>(".modal-card");if(parent)parent.inert=true;
  const close=()=>{backdrop.remove();if(parent)parent.inert=false;trigger.focus();};
  backdrop.querySelector<HTMLButtonElement>(".emoji-picker-close")!.onclick=close;
  backdrop.onclick=e=>{if(e.target===backdrop)close();};
  let cursor:string|null=null,items:LibraryImage[]=[],sequence=0;
  const grid=backdrop.querySelector<HTMLElement>(".hosted-icon-grid")!,status=backdrop.querySelector<HTMLElement>(".hosted-icon-status")!,more=backdrop.querySelector<HTMLButtonElement>(".hosted-icon-more")!;
  async function load(append=false) {
    const mine=++sequence;status.textContent="加载中…";more.disabled=true;
    const params=new URLSearchParams({visibility:"shared",q:backdrop.querySelector<HTMLInputElement>("input")!.value});if(append&&cursor)params.set("cursor",cursor);
    try{
      const data=await api<{items:LibraryImage[];cursor:string|null}>(`/api/admin/images?${params}`);if(mine!==sequence||!backdrop.isConnected)return;
      if(!Array.isArray(data.items))throw new Error("图床列表响应无效。");
      items=append?[...items,...data.items]:data.items;cursor=data.cursor;
      grid.innerHTML=items.map(i=>`<button type="button" class="hosted-icon-choice" data-image-id="${i.id}" title="${esc(i.name)}"><img src="${i.previewUrl}" alt="" loading="lazy"><span>${esc(i.name)}</span></button>`).join("");
      status.textContent=items.length?`${items.length} 张可选图片`:"暂无已开启外链的图片。";more.hidden=!cursor;
    }catch(error){if(mine===sequence)status.textContent=error instanceof Error?error.message:"加载失败。";}
    finally{if(mine===sequence)more.disabled=false;}
  }
  grid.onclick=e=>{const button=(e.target as Element).closest<HTMLElement>("[data-image-id]");const image=items.find(i=>i.id===button?.dataset.imageId);if(image?.shareUrl){onSelect(new URL(image.shareUrl,location.origin).href);close();}};
  backdrop.querySelector<HTMLFormElement>("form")!.onsubmit=e=>{e.preventDefault();void load();};more.onclick=()=>void load(true);
  document.body.append(backdrop);backdrop.querySelector<HTMLInputElement>("input")!.focus();void load();
}
