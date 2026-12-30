import "./styles.css";
import "./file-transfer.css";
import { themeToggleMarkup } from "./appearance";
import { api, ApiError } from "./api";
import type { TransferFile, TransferList, TransferStatus } from "./file-transfer-shared";
import { filesFromDrop, transferApi, transferPath, uploadTransfer, type UploadDestination } from "./file-transfer-upload";

const root = document.querySelector<HTMLElement>("#files-app")!;
root.innerHTML = `
  <header class="files-header">
    <div><a href="/admin" class="header-link">← 返回导航管理</a><h1>文件传输</h1></div>
    <nav aria-label="管理工具">
      <a class="header-link" href="/admin/textdisk/">文本云盘</a>
      <a class="header-link" href="/admin/images/">个人图床</a>
    </nav>
    ${themeToggleMarkup()}
  </header>
  <main class="files-main">
    <section class="files-panel files-upload" aria-labelledby="files-upload-title">
      <div class="files-heading"><h2 id="files-upload-title">上传文件</h2><span id="files-usage"></span></div>
      <button id="files-drop" type="button" class="files-drop"><strong>选择或拖入文件</strong><span>保留原件 · 单文件最多 5 GiB</span></button>
      <p id="files-upload-notice" class="files-status files-danger" role="alert" hidden></p>
      <input id="files-picker" type="file" multiple hidden>
      <input id="files-resume-picker" type="file" hidden>
      <div class="files-options">
        <label>分组<input id="files-folder" maxlength="80" list="files-groups" placeholder="未分组"></label>
        <label>保留期限<select id="files-retention"><option value="temporary">上传完成后 7 天</option><option value="permanent">长期保存</option></select></label>
      </div>
      <ol id="files-queue" class="files-queue"></ol>
    </section>
    <section class="files-panel" aria-labelledby="files-list-title">
      <div class="files-heading"><h2 id="files-list-title">我的文件</h2></div>
      <form id="files-filters" class="files-filters">
        <label>名称<input name="q" maxlength="200" type="search" placeholder="搜索文件"></label>
        <label>分组<select name="folder"><option value="">全部分组</option><option value="folder:">未分组</option></select></label>
        <label>状态<select name="filter"><option value="all">全部状态</option><option value="temporary">临时</option><option value="permanent">长期</option><option value="uploading">待续传</option></select></label>
        <button type="submit" class="secondary-button">查询 / 刷新</button>
      </form>
      <p id="files-status" class="files-status" role="status"></p>
      <ul id="files-list" class="files-list"></ul>
      <button id="files-more" class="secondary-button" type="button" hidden>加载更多</button>
    </section>
  </main>
  <datalist id="files-groups"></datalist>
  <dialog id="files-dialog" class="files-dialog" aria-labelledby="files-edit-title">
    <div class="files-heading"><h2 id="files-edit-title">管理文件</h2><button id="files-close" type="button" class="secondary-button">关闭</button></div>
    <form id="files-edit" class="files-edit">
      <label>文件名<input name="name" maxlength="200" required></label>
      <label>分组<input name="folder" maxlength="80" list="files-groups"></label>
      <label>保留期限<select name="retention"><option value="temporary">7 天</option><option value="permanent">长期保存</option></select></label>
      <button class="primary-button" type="submit">保存文件信息</button>
    </form>
    <div class="files-share">
      <h3>下载链接</h3>
      <label>有效期<select id="files-share-duration"><option value="1">1 小时</option><option value="24" selected>24 小时</option><option value="168">7 天</option></select></label>
      <div class="files-actions">
        <button id="files-share-create" type="button" class="secondary-button">生成链接</button>
        <button id="files-share-revoke" type="button" class="secondary-button" hidden>撤回链接</button>
      </div>
      <div id="files-share-current" hidden>
        <label>取件地址<input id="files-share-link" readonly></label>
        <div class="files-actions"><button id="files-share-copy" type="button" class="secondary-button">复制链接</button><span id="files-share-expiry"></span></div>
      </div>
    </div>
    <p id="files-dialog-status" class="files-status" role="status"></p>
  </dialog>`;

const element = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
const input = element<HTMLInputElement>("#files-picker");
const resumeInput = element<HTMLInputElement>("#files-resume-picker");
const drop = element<HTMLButtonElement>("#files-drop");
const uploadNotice = element("#files-upload-notice");
const filters = element<HTMLFormElement>("#files-filters");
const list = element<HTMLUListElement>("#files-list");
const queue = element<HTMLOListElement>("#files-queue");
const status = element("#files-status");
const more = element<HTMLButtonElement>("#files-more");
const dialog = element<HTMLDialogElement>("#files-dialog");
const dialogStatus = element("#files-dialog-status");
const editForm = element<HTMLFormElement>("#files-edit");
const shareInput = element<HTMLInputElement>("#files-share-link");
const shareRevoke = element<HTMLButtonElement>("#files-share-revoke");
const shareCreate = element<HTMLButtonElement>("#files-share-create");

let files: TransferFile[] = [];
let cursor: string | null = null;
let generation = 0;
let uploading = false;
let mutating = false;
let editing: TransferFile | undefined;
let resuming: TransferFile | undefined;
let ongoing: AbortController | undefined;

const escape = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const message = (error: unknown) => error instanceof Error ? error.message : "操作暂时失败。";
const date = (time: number) => new Date(time).toLocaleString();

function size(bytes: number) {
  const unit = bytes >= 1024 ** 3 ? 1024 ** 3 : bytes >= 1024 ** 2 ? 1024 ** 2 : bytes >= 1024 ? 1024 : 1;
  const label = { [1024 ** 3]: "GiB", [1024 ** 2]: "MiB", 1024: "KiB", 1: "B" }[unit];
  return `${Number((bytes / unit).toFixed(2))} ${label}`;
}

function fileState(file: TransferFile) {
  if (file.state === "uploading") return "待续传";
  if (file.state === "deleting") return "待清理";
  if (file.expiresAt !== null && file.expiresAt <= Date.now()) return "已过期";
  return file.permanent ? "长期保存" : `到期 ${date(file.expiresAt!)}`;
}

function renderFiles() {
  list.innerHTML = files.length ? files.map((file) => {
    const ready = file.state === "ready" && (file.expiresAt === null || file.expiresAt > Date.now());
    return `<li class="file-row" data-file-id="${escape(file.id)}">
      <div class="file-description"><strong>${escape(file.name)}</strong><span>${escape(file.folder || "未分组")} · ${size(file.size)} · ${escape(fileState(file))}${file.shareUrl ? " · 已分享" : ""}</span></div>
      <div class="files-actions">
        ${ready ? `<a class="secondary-button" href="${transferPath(escape(file.id))}/download">下载</a><button class="secondary-button" data-action="edit">管理 / 分享</button>` : ""}
        ${file.state === "uploading" ? '<button class="secondary-button" data-action="resume">选择原文件续传</button>' : ""}
        <button class="secondary-button files-danger" data-action="delete">${file.state === "uploading" ? "取消任务" : file.state === "deleting" ? "重试清理" : "删除"}</button>
      </div></li>`;
  }).join("") : '<li class="files-empty">暂无符合条件的文件。</li>';
  more.hidden = !cursor;
}

async function load(append = false) {
  const request = ++generation;
  const params = new URLSearchParams();
  for (const [key, value] of new FormData(filters)) {
    if (typeof value === "string" && value) params.set(key, key === "folder" ? value.slice("folder:".length) : value);
  }
  if (append && cursor) params.set("cursor", cursor);
  more.disabled = true;
  status.textContent = "正在读取文件…";
  try {
    const data = await api<TransferList>(`${transferApi}?${params}`);
    if (request !== generation) return;
    files = append ? [...files, ...data.files.filter((file) => !files.some(({ id }) => id === file.id))] : data.files;
    cursor = data.cursor;
    const folder = filters.elements.namedItem("folder") as HTMLSelectElement;
    const selection = folder.value.slice("folder:".length);
    const groups = [...new Set([...data.folders, ...(selection ? [selection] : [])])];
    const selected = folder.value;
    folder.replaceChildren(new Option("全部分组", ""), new Option("未分组", "folder:"), ...groups.map((name) => new Option(name, `folder:${name}`)));
    folder.value = selected;
    element<HTMLDataListElement>("#files-groups").replaceChildren(...groups.map((name) => new Option(name, name)));
    element("#files-usage").textContent = `已用 ${size(data.usedBytes)} / ${size(data.limitBytes)}`;
    renderFiles();
    status.textContent = `已显示 ${files.length} 个文件`;
  } catch (caught) {
    if (request !== generation) return;
    if (caught instanceof ApiError && caught.status === 401) {
      location.assign("/admin?next=%2Fadmin%2Ffiles%2F");
      return;
    }
    status.textContent = message(caught);
  } finally { if (request === generation) more.disabled = false; }
}

function uploadRow(file: File) {
  const entry = document.createElement("li");
  const title = document.createElement("strong");
  const state = document.createElement("span");
  const progress = document.createElement("progress");
  const pause = document.createElement("button");
  title.textContent = file.name;
  pause.type = "button";
  pause.className = "secondary-button";
  pause.textContent = "暂停";
  progress.max = Math.max(file.size, 1);
  progress.value = 0;
  progress.setAttribute("aria-label", `${file.name} 上传进度`);
  entry.append(title, state, progress, pause);
  queue.append(entry);
  return { progress, state, pause };
}

async function uploadFiles(selected: File[], existing?: TransferFile) {
  if (!selected.length || uploading) return;
  uploading = true;
  drop.disabled = true;
  queue.replaceChildren();
  const folder = element<HTMLInputElement>("#files-folder").value.trim();
  const permanent = element<HTMLSelectElement>("#files-retention").value === "permanent";
  try {
    for (const file of selected) {
      const row = uploadRow(file);
      const controller = new AbortController();
      ongoing = controller;
      row.pause.onclick = () => controller.abort();
      const destination: UploadDestination = existing ?? {
        id: crypto.randomUUID().replaceAll("-", ""), name: file.name, folder, permanent,
      };
      try {
        const resumed = existing ? await api<TransferStatus>(transferPath(existing.id), { signal: controller.signal }) : undefined;
        await uploadTransfer(file, destination, controller.signal, (uploaded, label) => {
          row.progress.value = uploaded;
          row.state.textContent = `${label} ${size(uploaded)} / ${size(file.size)}`;
        }, resumed);
        row.progress.value = row.progress.max;
        row.state.textContent = "上传完成";
      } catch (caught) {
        row.state.textContent = controller.signal.aborted ? "已暂停，可从列表选择原文件续传。" : message(caught);
        row.state.className = "files-danger";
      } finally {
        row.pause.remove();
        ongoing = undefined;
      }
    }
  } finally {
    uploading = false;
    drop.disabled = false;
    await load();
  }
}

function displayShare(file: TransferFile) {
  const active = Boolean(file.shareUrl);
  element("#files-share-current").hidden = !active;
  shareRevoke.hidden = !active;
  shareCreate.textContent = active ? "重新生成链接" : "生成链接";
  shareInput.value = file.shareUrl ? new URL(file.shareUrl, location.origin).href : "";
  element("#files-share-expiry").textContent = file.shareExpiresAt ? `到期 ${date(file.shareExpiresAt)}` : "";
}

function openEditor(file: TransferFile) {
  editing = file;
  (editForm.elements.namedItem("name") as HTMLInputElement).value = file.name;
  (editForm.elements.namedItem("folder") as HTMLInputElement).value = file.folder;
  (editForm.elements.namedItem("retention") as HTMLSelectElement).value = file.permanent ? "permanent" : "temporary";
  element<HTMLSelectElement>("#files-share-duration").value = "24";
  dialogStatus.textContent = "";
  displayShare(file);
  dialog.showModal();
}

async function edit(data: object, text: string) {
  if (!editing || mutating) return;
  mutating = true;
  const buttons = [...dialog.querySelectorAll<HTMLButtonElement>("button")];
  for (const button of buttons) button.disabled = true;
  try {
    const result = await api<TransferStatus>(transferPath(editing.id), { method: "PATCH", body: JSON.stringify(data) });
    editing = result.file;
    displayShare(editing);
    dialogStatus.textContent = text;
    await load();
  } catch (caught) { dialogStatus.textContent = message(caught); }
  finally { mutating = false; for (const button of buttons) button.disabled = false; }
}

drop.onclick = () => input.click();
input.onchange = () => {
  const selected = [...input.files ?? []];
  input.value = "";
  if (selected.length) uploadNotice.hidden = true;
  void uploadFiles(selected);
};
resumeInput.onchange = () => {
  const selected = [...resumeInput.files ?? []], task = resuming;
  resumeInput.value = ""; resuming = undefined;
  if (task) void uploadFiles(selected, task);
};
drop.ondragover = (event) => { event.preventDefault(); drop.classList.toggle("is-over", !uploading); };
drop.ondragleave = () => drop.classList.remove("is-over");
drop.ondrop = (event) => {
  event.preventDefault(); drop.classList.remove("is-over");
  if (!event.dataTransfer || uploading) return;
  const { files, skippedFolders } = filesFromDrop(event.dataTransfer);
  uploadNotice.hidden = skippedFolders === 0;
  uploadNotice.textContent = skippedFolders ? `已跳过 ${skippedFolders} 个文件夹。请先将文件夹打包成 ZIP，再上传 ZIP 文件。` : "";
  void uploadFiles(files);
};
filters.onsubmit = (event) => { event.preventDefault(); void load(); };
more.onclick = () => void load(true);

list.addEventListener("click", async (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
  const file = files.find(({ id }) => id === button?.closest<HTMLElement>("[data-file-id]")?.dataset.fileId);
  if (!button || !file || mutating) return;
  if (button.dataset.action === "edit") { openEditor(file); return; }
  if (button.dataset.action === "resume") {
    if (uploading) { status.textContent = "请先等待当前批次完成。"; return; }
    resuming = file;
    resumeInput.click();
    return;
  }
  if (button.dataset.action !== "delete" || !confirm(`清除「${file.name}」？已发出的下载链接会同时失效。`)) return;
  mutating = true;
  button.disabled = true;
  try {
    await api(transferPath(file.id), { method: "DELETE" });
    await load();
    status.textContent = "文件已清理。";
  } catch (caught) {
    await load();
    status.textContent = message(caught);
  } finally { mutating = false; button.disabled = false; }
});

editForm.onsubmit = (event) => {
  event.preventDefault();
  const data = new FormData(editForm);
  void edit({ name: data.get("name"), folder: data.get("folder"), permanent: data.get("retention") === "permanent" }, "文件信息已保存。");
};
shareCreate.onclick = () => void edit({ shareHours: Number(element<HTMLSelectElement>("#files-share-duration").value) }, "下载链接已生成。");
shareRevoke.onclick = () => void edit({ shareHours: null }, "链接已撤回。");
element<HTMLButtonElement>("#files-share-copy").onclick = async () => {
  try { await navigator.clipboard.writeText(shareInput.value); dialogStatus.textContent = "已复制下载链接。"; }
  catch { shareInput.select(); dialogStatus.textContent = "请选择复制已选中的下载链接。"; }
};
element<HTMLButtonElement>("#files-close").onclick = () => dialog.close();
dialog.oncancel = (event) => { if (mutating) event.preventDefault(); };
window.addEventListener("beforeunload", (event) => { if (ongoing) { event.preventDefault(); event.returnValue = ""; } });
void load();
