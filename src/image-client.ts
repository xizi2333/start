import "./image-library.css";
import "./appearance";
import { api } from "./api";
import type { LibraryImage } from "./image-library";

const root=document.querySelector<HTMLElement>("#image-app")!;
const esc=(v:unknown)=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]!);
const size=(n:number)=>n<1024*1024?`${(n/1024).toFixed(1)} KB`:`${(n/1024/1024).toFixed(1)} MB`;
let items:LibraryImage[]=[],cursor:string|null=null,generation=0,uploading=false,mutating=false;
let retryFiles:File[]=[];
root.innerHTML=`<header><a href="/admin" class="back">← 返回导航</a><h1>个人图床</h1>
  <nav aria-label="管理工具"><a href="/admin/textdisk/">文本云盘</a><a href="/admin/files/">文件传输</a></nav>
</header>
<main><section class="panel upload-panel"><div><h2>上传图片</h2><p>默认私密 · PNG / JPEG / GIF / WebP / ICO · 每张最多 10 MB</p></div>
<p id="image-usage" hidden></p>
<div id="drop-zone" tabindex="0" role="button" aria-label="选择或拖拽图片上传"><strong>拖拽图片到这里，或点击选择</strong><span>也可以粘贴剪贴板中的图片；每批最多 20 张</span></div>
<input id="image-files" type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/x-icon,.ico" multiple hidden>
<div class="upload-options"><label>上传分组<input id="upload-folder" maxlength="80" placeholder="例如：生活、图标"></label><label class="check"><input id="icon-mode" type="checkbox">生成图标（缩小到 256 像素 WebP）</label></div>
<ol id="upload-log" aria-live="polite"></ol><button id="retry-uploads" hidden>重试失败图片</button></section>
<section class="panel"><form id="filters" class="toolbar"><label>搜索<input name="q" maxlength="160" placeholder="图片名称"></label><label>分组<input name="folder" maxlength="80" placeholder="全部分组"></label><label>访问<select name="visibility"><option value="all">全部</option><option value="private">私密</option><option value="shared">已开启外链</option></select></label><button type="submit">查询 / 刷新</button></form>
<p id="status" role="status"></p><div id="image-grid" class="image-grid"></div><button id="load-more" hidden>加载更多</button></section></main>
<dialog id="image-dialog"><form id="image-edit"><div class="dialog-heading"><h2>图片详情</h2><button type="button" id="close-dialog" aria-label="关闭">×</button></div><div id="detail-preview"></div><input name="id" type="hidden"><label>名称<input name="name" maxlength="160" required></label><label>分组<input name="folder" maxlength="80"></label><label class="check"><input name="shared" type="checkbox">开启外链（持有链接的人可查看）</label><p id="share-help">关闭外链会使已发布的链接及使用它的站点图标失效。</p><button type="submit">保存</button></form></dialog>
<dialog id="copy-dialog"><h2>复制链接</h2><textarea id="copy-text" readonly rows="4"></textarea><button id="close-copy">关闭</button></dialog>`;
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const status=el("status");
const message=(error:unknown)=>error instanceof Error?error.message:"操作失败，请重试。";

function renderUsage({usedBytes,limitBytes}:{usedBytes:number;limitBytes:number}) {
  const usage=el("image-usage");
  if(!Number.isFinite(usedBytes)||!Number.isFinite(limitBytes))return;
  usage.textContent=`已用 ${(usedBytes/1024**2).toFixed(2)} MiB / ${limitBytes/1024**3} GiB（含站点图标）`;
  usage.hidden=false;
}

function render() {
  el("image-grid").innerHTML=items.map(image=>`<article class="image-card" data-id="${image.id}">
    ${image.state==="ready"?`<button class="image-preview" data-action="edit" aria-label="查看 ${esc(image.name)}"><img src="${image.previewUrl}" loading="lazy" decoding="async" alt="${esc(image.name)}"></button>`:`<div class="image-preview incomplete">${image.state==="uploading"?"上传未完成":image.state==="deleting"?"删除未完成，可重试":"上传失败，可清理"}</div>`}
    <div class="image-meta"><strong title="${esc(image.name)}">${esc(image.name)}</strong><span>${esc(image.folder||"未分组")} · ${size(image.size)}</span><span class="badge ${image.shared?"shared":""}">${image.managedIcon?"随导航可见性":image.shared?"已开启外链":"私密"}</span></div>
    <div class="card-buttons">${image.state==="ready"?`<button data-action="edit">管理</button>${image.shared?'<button data-action="copy">链接</button><button data-action="markdown">Markdown</button>':''}<a href="${image.previewUrl}" download="${esc(image.name)}">下载</a>`:""}<button class="danger" data-action="delete">${image.state==="deleting"?"重试删除":"删除"}</button></div></article>`).join("");
  el("load-more").hidden=!cursor;
  if (!items.length) el("image-grid").innerHTML='<p class="empty">暂无图片。</p>';
}
async function load(append=false) {
  const mine=++generation;
  const params=new URLSearchParams(new FormData(el<HTMLFormElement>("filters")) as unknown as Record<string,string>);
  if (append && cursor) params.set("cursor",cursor);
  el<HTMLButtonElement>("load-more").disabled=true;status.textContent="加载中…";
  try {
    const data=await api<{items:LibraryImage[];cursor:string|null;usedBytes:number;limitBytes:number}>(`/api/admin/images?${params}`);
    if (mine!==generation) return;
    if (!Array.isArray(data.items)) throw new Error("图床列表响应无效，请检查前后端版本。");
    items=append?[...items,...data.items.filter(i=>!items.some(old=>old.id===i.id))]:data.items;cursor=data.cursor;renderUsage(data);render();status.textContent=`已显示 ${items.length} 张图片`;return true;
  }catch(error){if(mine===generation)status.textContent=message(error);}
  finally{if(mine===generation)el<HTMLButtonElement>("load-more").disabled=false;}
}
async function copy(text:string) {
  try{await navigator.clipboard.writeText(text);status.textContent="已复制。";}
  catch{el<HTMLTextAreaElement>("copy-text").value=text;el<HTMLDialogElement>("copy-dialog").showModal();el<HTMLTextAreaElement>("copy-text").select();}
}
function edit(image:LibraryImage) {
  const form=el<HTMLFormElement>("image-edit");
  for(const name of ["id","name","folder"] as const)(form.elements.namedItem(name) as HTMLInputElement).value=image[name];
  (form.elements.namedItem("shared") as HTMLInputElement).checked=image.shared;
  const shareInput=form.elements.namedItem("shared") as HTMLInputElement;
  shareInput.disabled=image.managedIcon;
  shareInput.closest("label")!.hidden=image.managedIcon;
  el("share-help").hidden=image.managedIcon;
  el("detail-preview").innerHTML=`<img src="${image.previewUrl}" alt="${esc(image.name)}"><p>${size(image.size)} · ${esc(image.mime)} · ${esc(new Date(image.createdAt).toLocaleString())}</p>${image.managedIcon?"<p>站点图标：被公开分类下的公开站点引用时访客可见，其余情况仅管理员可见。删除会使引用它的图标失效。</p>":""}`;
  el<HTMLDialogElement>("image-dialog").showModal();
}
el("image-grid").addEventListener("click",async event=>{
  const button=(event.target as Element).closest<HTMLButtonElement>("button[data-action]");if(!button||mutating)return;
  const image=items.find(i=>i.id===button.closest<HTMLElement>("[data-id]")?.dataset.id);if(!image)return;
  const action=button.dataset.action;
  if(action==="edit"){edit(image);return;}
  if(action==="copy"||action==="markdown"){
    if(!image.shareUrl)return;
    const url=new URL(image.shareUrl,location.origin).href;
    await copy(action==="copy"?url:`![${image.name.replace(/[\[\]\\\r\n]/g,"_")}](${url})`);return;
  }
  if(action==="delete"){
    if(!confirm(`删除“${image.name}”？图片及外链将不可用，使用它的图标也会失效。`))return;
    mutating=true;button.disabled=true;
    try{const data=await api<{usedBytes:number;limitBytes:number}>(`/api/admin/images/${image.id}`,{method:"DELETE",body:"{}"});items=items.filter(i=>i.id!==image.id);renderUsage(data);render();status.textContent="图片已删除。";}
    catch(error){await load();status.textContent=message(error);}finally{mutating=false;button.disabled=false;}
  }
});
el<HTMLFormElement>("image-edit").addEventListener("submit",async event=>{
  event.preventDefault();if(mutating)return;
  const form=event.currentTarget as HTMLFormElement, data=new FormData(form), id=String(data.get("id")), image=items.find(i=>i.id===id);if(!image)return;
  const shared=data.has("shared");if(shared&&!image.shared&&!confirm("开启外链后，持有链接的人无需登录即可查看这张图片。确认开启？"))return;
  const payload={name:data.get("name"),folder:data.get("folder"),...(!image.managedIcon&&shared!==image.shared?{shared}:{})};
  mutating=true;const button=form.querySelector<HTMLButtonElement>('button[type="submit"]')!;button.disabled=true;
  try{const result=await api<{image:LibraryImage}>(`/api/admin/images/${id}`,{method:"PATCH",body:JSON.stringify(payload)});items=items.map(i=>i.id===id?result.image:i);render();el<HTMLDialogElement>("image-dialog").close();status.textContent="已保存。";}
  catch(error){status.textContent=message(error);alert(message(error));}finally{mutating=false;button.disabled=false;}
});
el("close-dialog").onclick=()=>{if(!mutating)el<HTMLDialogElement>("image-dialog").close();};
el("close-copy").onclick=()=>el<HTMLDialogElement>("copy-dialog").close();
el("filters").onsubmit=event=>{event.preventDefault();void load();};
el("load-more").onclick=()=>void load(true);

async function asIcon(file:File):Promise<File> {
  if(file.type==="image/gif")throw new Error("动态图请取消图标模式后上传，避免丢失动画。");
  const bitmap=await createImageBitmap(file);
  try{
    if(bitmap.width*bitmap.height>40_000_000)throw new Error("图片尺寸过大。");
    const scale=Math.min(1,256/Math.max(bitmap.width,bitmap.height)),canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    canvas.getContext("2d")!.drawImage(bitmap,0,0,canvas.width,canvas.height);
    const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error("图标转换失败。")),"image/webp",.9));
    return new File([blob],file.name.replace(/\.[^.]+$/,"")+".webp",{type:blob.type});
  }finally{bitmap.close();}
}
async function upload(files:File[]) {
  if(uploading){status.textContent="正在上传，请等待当前批次完成。";return;}
  if(!files.length)return;if(files.length>20){status.textContent="每批最多 20 张图片。";return;}
  uploading=true;retryFiles=[];el("upload-log").replaceChildren();el("retry-uploads").hidden=true;
  const folder=el<HTMLInputElement>("upload-folder").value,iconMode=el<HTMLInputElement>("icon-mode").checked;
  el<HTMLInputElement>("image-files").disabled=true;
  for(const [index,file] of files.entries()){
    const line=document.createElement("li");line.textContent=`${index+1}/${files.length} · ${file.name} · 上传中…`;el("upload-log").append(line);
    try{
      if(file.size>10*1024*1024)throw new Error("超过 10 MB。");
      if(!file.size)throw new Error("文件为空。");
      const image=iconMode?await asIcon(file):file;
      const result=await api<{image:LibraryImage;duplicate:boolean}>("/api/admin/images",{method:"POST",body:image,headers:{"content-type":image.type||"application/octet-stream","x-image-name":encodeURIComponent(image.name),"x-image-folder":encodeURIComponent(folder)}});
      line.textContent=`${file.name} · ${result.duplicate?"已存在相同私密图片，已复用":"已上传（私密）"}`;
    }catch(error){retryFiles.push(file);line.textContent=`${file.name} · ${message(error)}`;line.className="failed";}
  }
  uploading=false;el<HTMLInputElement>("image-files").disabled=false;el("retry-uploads").hidden=!retryFiles.length;
  if(await load())status.textContent=`本批完成：成功 ${files.length-retryFiles.length} 张，失败 ${retryFiles.length} 张。`;
}
el("retry-uploads").onclick=()=>void upload([...retryFiles]);
const input=el<HTMLInputElement>("image-files"),drop=el("drop-zone");
drop.onclick=()=>input.click();drop.onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();input.click();}};
input.onchange=()=>{void upload([...input.files??[]]);input.value="";};
drop.ondragover=e=>{e.preventDefault();drop.classList.add("dragging");};drop.ondragleave=()=>drop.classList.remove("dragging");
drop.ondrop=e=>{e.preventDefault();drop.classList.remove("dragging");void upload([...e.dataTransfer?.files??[]]);};
document.addEventListener("paste",event=>{
  if((event.target as Element)?.closest("input,textarea,dialog"))return;
  const files=[...event.clipboardData?.files??[]].filter(file=>file.type.startsWith("image/"));if(files.length){event.preventDefault();void upload(files);}
});
window.addEventListener("beforeunload",event=>{if(uploading||mutating){event.preventDefault();event.returnValue="";}});
void load();
