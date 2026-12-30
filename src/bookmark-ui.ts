import { backup, exportHtml, importHtml, planMerge, TRANSFER_LIMIT, validateBackup } from "./bookmarks";
import { uiIcon } from "./ui-icons";
import type { NavigationPayload } from "./shared";

type Snapshot = { backup: ReturnType<typeof backup>; revision: string };
type Api = <T>(path: string, init?: RequestInit) => Promise<T>;
const escape = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
function download(name: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

export function transferMarkup() {
  return `<div id="transfer-panel" class="stack-form">
    <div class="transfer-grid">
      <section class="stack-form"><h3>导出与备份</h3><label class="transfer-check"><input type="checkbox" id="export-private">HTML 包含私密及未分组站点</label>
      <div class="form-actions"><button type="button" class="secondary-button" id="export-html">${uiIcon("download", 14)}<span>导出 HTML</span></button><button type="button" class="secondary-button" id="export-json">${uiIcon("download", 14)}<span>下载 JSON 备份</span></button></div>
      <p class="form-hint">JSON 仅含导航分类、站点、备注与签到状态，不含文件、留言、订阅与登录凭据，请按私密数据保管。</p></section>
      <section class="stack-form"><h3>导入与恢复</h3><label>选择文件<input id="transfer-file" type="file" accept=".html,.htm,.json"></label>
      <label>恢复方式<select id="transfer-mode"><option value="merge">合并：保留现有数据，追加站点</option><option value="replace">覆盖：用 JSON 替换全部导航数据</option></select></label>
      <label class="transfer-check"><input type="checkbox" id="transfer-duplicates">仍添加重复网址（默认跳过）</label>
      <div class="form-actions"><button type="button" class="secondary-button" id="transfer-preview">预览文件</button></div></section>
    </div>
    <div id="transfer-summary"></div>
    <p id="transfer-status" role="status" aria-live="polite"></p></div>`;
}

export function bindTransfer(api: Api, onDone: () => Promise<void>) {
  const panel = document.querySelector<HTMLElement>("#transfer-panel");
  if (!panel) return;
  const get = <T extends HTMLElement>(id: string) => panel.querySelector<T>(`#${id}`)!;
  const status = get("transfer-status"), summary = get("transfer-summary");
  let preview: { snapshot: Snapshot; incoming: NavigationPayload } | null = null;
  let busy = false;
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    busy = true; status.textContent = "处理中…";
    const controls = [...panel.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input,select,button")];
    controls.forEach((control) => control.disabled = true);
    try { await work(); } catch (error) { status.textContent = error instanceof Error ? error.message : "操作失败，请重试。"; }
    finally { busy = false; controls.forEach((control) => control.disabled = false); }
  };
  for (const id of ["transfer-file", "transfer-mode", "transfer-duplicates"]) get(id).addEventListener("change", () => { preview = null; summary.innerHTML = ""; status.textContent = ""; });
  get("export-html").addEventListener("click", () => void run(async () => {
    const snapshot = await api<Snapshot>("/api/admin/navigation/backup");
    const includePrivate = get<HTMLInputElement>("export-private").checked;
    download(`bookmarks-${stamp()}.html`, exportHtml(snapshot.backup.navigation, includePrivate), "text/html;charset=utf-8");
    status.textContent = includePrivate ? "已生成 HTML，包含私密及未分组站点。" : "已生成 HTML，仅包含访客可见站点。";
  }));
  get("export-json").addEventListener("click", () => void run(async () => {
    const snapshot = await api<Snapshot>("/api/admin/navigation/backup");
    download(`navigation-${stamp()}.json`, JSON.stringify(snapshot.backup, null, 2), "application/json");
    status.textContent = "已生成导航备份，请保管好包含私密数据的文件。";
  }));
  get("transfer-preview").addEventListener("click", () => void run(async () => {
    preview = null; summary.innerHTML = "";
    const file = get<HTMLInputElement>("transfer-file").files?.[0];
    if (!file) throw new Error("请先选择 HTML 或 JSON 文件。");
    if (file.size > TRANSFER_LIMIT) throw new Error("文件不能超过 5 MB。");
    const mode = get<HTMLSelectElement>("transfer-mode").value;
    const keepDuplicates = get<HTMLInputElement>("transfer-duplicates").checked;
    const text = (await file.text()).replace(/^\uFEFF/, "");
    const isJson = file.name.toLowerCase().endsWith(".json");
    if (mode === "replace" && !isJson) throw new Error("HTML 仅支持合并导入，覆盖恢复需要本站 JSON 备份。");
    if (!isJson && !/\.html?$/i.test(file.name)) throw new Error("请选择 HTML 或 JSON 文件。");
    const parsed = isJson ? { navigation: validateBackup(JSON.parse(text)), invalid: 0, flattened: 0 } : importHtml(text);
    const snapshot = await api<Snapshot>("/api/admin/navigation/backup");
    const plan = planMerge(snapshot.backup.navigation, parsed.navigation, keepDuplicates);
    const incoming = parsed.navigation;
    const data = mode === "replace" ? incoming : plan.added;
    preview = { snapshot, incoming };
    const categories = new Map([...snapshot.backup.navigation.categories, ...data.categories].map((c) => [c.id, c.name]));
    summary.innerHTML = `<p>${mode === "replace" ? "恢复" : "新增"} ${data.categories.length} 个分类、${data.subcategories.length} 个子分类、${data.entries.length} 个站点。</p>
      ${mode === "merge" ? `<p>重复网址 ${plan.duplicates} 个（${keepDuplicates ? "保留" : "跳过"}），同站点不同页面 ${plan.sameSite} 个（允许添加）。</p><p>同名分类合并，现有站点和分类属性保持不变。</p>` : `<p>将覆盖当前 ${snapshot.backup.navigation.entries.length} 个站点及全部导航分类，按备份保留重复项。</p>`}
      ${!isJson ? `<p>全部导入为私密。无效或超长条目跳过 ${parsed.invalid} 个；深层路径合并 ${parsed.flattened} 个。</p>` : ""}
      <div class="transfer-rows"><table><thead><tr><th>站点 / 网址</th><th>分类 / 子分类</th><th>属性</th></tr></thead><tbody>${data.entries.slice(0, 200).map((e) => `<tr><td>${escape(e.title)}<small>${escape(e.url)}</small></td><td>${escape(categories.get(e.categoryId))} / ${escape(e.subcategory ?? "未分组")}</td><td>${e.visibility === "private" ? "私密" : "公开"}</td></tr>`).join("")}</tbody></table></div>${data.entries.length > 200 ? "<p>仅展示前 200 个站点，确认后处理全部条目。</p>" : ""}
      ${mode === "replace" ? `<label>输入“覆盖恢复”确认<input id="transfer-confirm" autocomplete="off"></label><p class="form-hint">先下载当前备份并确认文件已保存，再执行覆盖。</p><button type="button" class="secondary-button" id="transfer-safety-backup">下载覆盖前备份</button><label class="transfer-check"><input type="checkbox" id="transfer-saved">我已保存覆盖前备份</label>` : ""}
      <button type="button" class="primary-button" id="transfer-apply">${mode === "replace" ? "确认覆盖恢复" : "确认合并导入"}</button>`;
    let safetyDownloaded = false;
    get("transfer-safety-backup")?.addEventListener("click", () => {
      download(`navigation-before-restore-${stamp()}.json`, JSON.stringify(snapshot.backup, null, 2), "application/json"); safetyDownloaded = true;
    });
    get("transfer-apply").addEventListener("click", () => void run(async () => {
      if (!preview) throw new Error("请重新预览文件。");
      const confirm = get<HTMLInputElement>("transfer-confirm")?.value ?? "";
      if (mode === "replace" && (confirm !== "覆盖恢复" || !safetyDownloaded || !get<HTMLInputElement>("transfer-saved").checked)) throw new Error("请下载并保存当前备份，然后输入“覆盖恢复”确认。");
      const result = await api<{ imported: number }>("/api/admin/navigation/restore", { method: "POST", body: JSON.stringify({ backup: backup(incoming), revision: snapshot.revision, mode, keepDuplicates, confirm }) });
      preview = null; summary.innerHTML = "";
      status.textContent = `已完成，写入 ${result.imported} 个站点。`;
      await onDone();
    }));
    status.textContent = "预览完成，尚未写入。";
  }));
}
