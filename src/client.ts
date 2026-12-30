import "./styles.css";
import { api, ApiError } from "./api";
import { emojiPool, assignFallbackIcons } from "./icons";
import { isImageIcon, iconFromLink, providerIconSite } from "./icon-url";
import { browserSourceIcon, requestSiteIcon, siteIconPreview } from "./site-icon-client";
import { appearance, currentLayout, layoutToggleMarkup, setAppearance, themeToggleMarkup } from "./appearance";
import { uiIcon } from "./ui-icons";
import { matchesEntryTag, parseTagInput } from "./tags";
import { checkInTiming, renewalDate, subscriptionTiming } from "./reminder-display";
import { matchingEntries } from "./url-matching";
import { loadPinyinSearch, searchNavigation } from "./search";
import { applyNavigationOrder, matchesSubcategory, mergeEntryChanges, mergeVisibleOrder, visibleNavigation, type SubcategoryFilter } from "./navigation";
import { ALL_REMINDER_EMAIL_TYPES, MAX_REMINDER_EMAILS, REMINDER_EMAIL_TYPES } from "./shared";
import type { Category, Entry, EntryChanges, NavigationPayload, ReminderRecipient, ReminderSettings, Subcategory, Subscription, SubscriptionListPayload, FeedbackInbox, VisitorFeedback } from "./shared";

const app = document.querySelector<HTMLElement>("#app")!;
let assistant: ReturnType<typeof import("./assistant-client").mountAssistant> | undefined;
let transferUi: typeof import("./bookmark-ui") | undefined;
let vpsStockUi: typeof import("./vps-stock-client") | undefined;
let entryPreviewUrl:string|undefined;

type Modal = "transfer" | "feedback" | "feedback-approve" | "batch" | "category" | "entry" | "subcategory" | "reminders" | "reminder-settings" | "reminder-hub" | "subscriptions" | "subscription" | "vps-stock" | null;
const searchEngines = {
  internal: { label: "站内", url: "" },
  google: { label: "谷歌", url: "https://www.google.com/search?q=" },
  baidu: { label: "百度", url: "https://www.baidu.com/s?wd=" },
  bing: { label: "必应", url: "https://cn.bing.com/search?q=" },
} as const;
type SearchEngine = keyof typeof searchEngines;

const state: {
  publicNavigation: NavigationPayload | null;
  navigation: NavigationPayload | null;
  reminderSettings: ReminderSettings;
  subscriptions: Subscription[];
  subscriptionStorageReady: boolean;
  selectedCategory: number | null;
  selectedSubcategory: SubcategoryFilter;
  selectedEngine: SearchEngine;
  internalSearchQuery: string;
  isManaging: boolean;
  modal: Modal;
  editingCategory: Category | null;
  editingSubcategory: Subcategory | null;
  editingEntry: Entry | null;
  editingSubscription: Subscription | null;
} = {
  publicNavigation: null,
  navigation: null,
  reminderSettings: { adminEmail: null, adminEmails: [], recipients: [], deliveryConfigured: false, storageReady: true },
  subscriptions: [],
  subscriptionStorageReady: true,
  selectedCategory: null,
  selectedSubcategory: null,
  selectedEngine: "internal",
  internalSearchQuery: "",
  isManaging: false,
  modal: null,
  editingCategory: null,
  editingSubcategory: null,
  editingEntry: null,
  editingSubscription: null,
};

let inbox: FeedbackInbox = { items: [], total: 0 };
let reviewingFeedback: VisitorFeedback | null = null;
const feedbackDraft = { message: "", siteTitle: "", siteUrl: "", website: "" };
let feedbackOpen = location.hash === "#visitor-feedback";
let feedbackSuccess = "";
let fallbackIcons = new Map<number, string>();
let fallbackSource: Entry[] | undefined;
const selectedEntries = new Set<number>();
const subcategorySelections = new Map<number, SubcategoryFilter>();
let selectedTag = "";
const subcategoryScrollPositions = new Map<number, number>();
let stopDragScrolling = () => {};
let mutationPending = false;
let reminderLoadError = "";
let reminderLoading = false;
let adminLoadGeneration = 0;
let renderedModal: Modal = null;
let modalFormSnapshot = "";
let modalReturnFocus: { action: string; id?: string } | null = null;

function formSnapshot(): string {
  const form = app.querySelector<HTMLFormElement>(".modal-card form:not([data-search-form])");
  return form ? JSON.stringify([...new FormData(form)]) : "";
}

function modalIsDirty(): boolean {
  return !!renderedModal && formSnapshot() !== modalFormSnapshot;
}

function focusableElements(container: Element): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')]
    .filter((element) => element.getClientRects().length > 0);
}

document.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  const emoji = document.querySelector<HTMLElement>(".emoji-picker-dialog");
  const dialog = emoji ?? app.querySelector<HTMLElement>(".modal-card");
  if (!dialog) {
    if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement && (active.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)))) {
        const search = app.querySelector<HTMLInputElement>("#search-query");
        if (search) {
          event.preventDefault();
          search.focus();
          search.select();
        }
      }
    } else if (event.key === "Escape") {
      const openMore = app.querySelector<HTMLDetailsElement>(".header-more[open]");
      if (openMore) {
        event.preventDefault();
        openMore.open = false;
        openMore.querySelector<HTMLElement>("summary")?.focus();
        return;
      }
      const search = app.querySelector<HTMLInputElement>("#search-query");
      if (search && document.activeElement === search && state.internalSearchQuery) {
        event.preventDefault();
        state.internalSearchQuery = "";
        search.value = "";
        search.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    if (emoji) emoji.querySelector<HTMLButtonElement>(".emoji-picker-close")?.click();
    else if (app.querySelector("#feedback-form")) app.querySelector<HTMLButtonElement>('[data-action="close-modal"]')?.click();
    else closeModal();
  } else if (event.key === "Tab") {
    const elements = focusableElements(dialog);
    const first = elements[0];
    const last = elements.at(-1);
    if (!first) { event.preventDefault(); return; }
    if (!dialog.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }
});

window.addEventListener("beforeunload", (event) => {
  if (!modalIsDirty() && !Object.values(feedbackDraft).some((value) => value.trim())) return;
  event.preventDefault();
  event.returnValue = "";
});

// Capture image failures even in search results inserted after the initial render.
app.addEventListener("error", (event) => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.hasAttribute("data-fallback")) return;
  const fallback = document.createElement("span");
  fallback.textContent = image.dataset.fallback || "🔗";
  fallback.setAttribute("aria-hidden", "true");
  image.replaceWith(fallback);
}, true);

app.addEventListener("click", (event) => {
  const target = event.target as Element;
  const openMore = app.querySelector<HTMLDetailsElement>(".header-more[open]");
  if (openMore && !openMore.contains(target)) openMore.open = false;
  const edit = target.closest<HTMLButtonElement>("[data-search-result-edit]");
  if (edit) {
    void handleAdminAction(edit);
    return;
  }
  const locate = target.closest<HTMLButtonElement>("[data-search-result-locate]");
  if (!locate) return;
  const admin = location.pathname === "/admin";
  const navigation = admin ? state.navigation : state.publicNavigation;
  const entry = navigation?.entries.find((item) => item.id === Number(locate.dataset.searchResultLocate));
  if (!entry) return;

  selectedEntries.clear();
  selectedTag = "";
  state.selectedCategory = entry.categoryId;
  state.selectedSubcategory = entry.subcategory?.trim() ? entry.subcategory : null;
  if (admin) renderAdminView();
  else renderPublicView();

  const link = app.querySelector<HTMLAnchorElement>(`[data-entry-id="${entry.id}"] .nav-card-link`);
  link?.focus({ preventScroll: true });
  link?.scrollIntoView({ block: "center" });
});

function escape(value: string | number | null | undefined): string {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]!);
}

function notice(message: string, kind: "success" | "error" = "success") {
  const node = document.createElement("div");
  node.className = `notice ${kind}`;
  node.textContent = message;
  document.body.append(node);
  window.setTimeout(() => node.remove(), 3_500);
}

function beginMutation(target?: HTMLFormElement | HTMLButtonElement, label = "处理中…"): boolean {
  if (mutationPending) return false;
  mutationPending = true;
  if (!target) return true;

  target.dataset.mutationPending = "true";
  target.setAttribute("aria-busy", "true");
  const button = target instanceof HTMLFormElement ? target.querySelector<HTMLButtonElement>("button[type=\"submit\"]") : target;
  if (button) {
    button.dataset.idleLabel = button.textContent ?? "";
    button.disabled = true;
    button.textContent = label;
  }
  return true;
}

function endMutation(target?: HTMLFormElement | HTMLButtonElement) {
  mutationPending = false;
  if (!target) return;

  target.removeAttribute("aria-busy");
  delete target.dataset.mutationPending;
  const button = target instanceof HTMLFormElement ? target.querySelector<HTMLButtonElement>("button[type=\"submit\"]") : target;
  if (button) {
    button.disabled = false;
    if (button.dataset.idleLabel !== undefined) {
      button.textContent = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
    }
  }
}

function actionButton(label: string, action: string, id?: number, extra = "", className = "control-button"): string {
  return `<button class="${className}" type="button" data-action="${action}"${id ? ` data-id="${id}"` : ""} ${extra}>${label}</button>`;
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function navigationShell(content: string, admin = false): string {
  const adminTools = admin
    ? `<div class="header-actions">
         <a href="/" class="header-link" title="查看访客公开导航">${uiIcon("globe", 15)}<span>公开页</span></a>
         <a href="/admin/textdisk/" class="header-link">${uiIcon("fileText", 15)}<span>文本云盘</span></a>
         <a href="/admin/images/" class="header-link">${uiIcon("image", 15)}<span>个人图床</span></a>
         <a href="/admin/files/" class="header-link">${uiIcon("transfer", 15)}<span>文件传输</span></a>
         <span class="header-divider" aria-hidden="true"></span>
         <button class="header-action ${state.isManaging ? "is-active" : ""}" type="button" data-action="toggle-manage">${uiIcon("sliders", 15)}<span>${state.isManaging ? "完成管理" : "管理"}</span></button>
         <button class="header-reminder" type="button" data-action="open-reminder-hub" aria-busy="${reminderLoading}">${reminderLabel()}</button>
         <details class="header-more">
           <summary aria-label="更多管理操作">${uiIcon("more", 16)}<span>更多</span></summary>
           <div class="header-more-menu" role="menu">
             <button class="header-more-item" type="button" role="menuitem" data-action="open-feedback">${uiIcon("message", 15)}<span>访客留言</span></button>
             <button class="header-more-item" type="button" role="menuitem" data-action="open-transfer">${uiIcon("download", 15)}<span>导入与备份</span></button>
             <div class="header-more-sep" role="separator"></div>
             <button class="header-more-item is-danger" type="button" role="menuitem" data-action="logout">${uiIcon("logout", 15)}<span>退出登录</span></button>
           </div>
         </details>
       </div>`
    : `<a href="/#visitor-feedback" class="header-link header-feedback" data-open-feedback>${uiIcon("message", 15)}<span>留言建议</span></a>`;
  const preferences = `<div class="appearance-controls">${themeToggleMarkup()}${layoutToggleMarkup()}</div>`;
  return `<header class="site-header${admin ? " is-admin" : ""}"><a class="brand" href="${admin ? "/admin" : "/"}" aria-label="返回导航首页"><span class="brand-mark" aria-hidden="true">${uiIcon("brand", 18)}</span><span>个人导航</span>${admin ? '<span class="brand-badge">管理</span>' : ""}</a><nav aria-label="页面操作">${preferences}${adminTools}</nav></header>${content}`;
}

function selectedCategory(navigation: NavigationPayload): Category | undefined {
  const current = navigation.categories.find((category) => category.id === state.selectedCategory);
  if (current) return current;
  const fallback = navigation.categories[0];
  state.selectedCategory = fallback?.id ?? null;
  state.selectedSubcategory = subcategorySelections.has(fallback?.id ?? 0) ? subcategorySelections.get(fallback!.id)!
    : navigation.subcategories.find((subcategory) => subcategory.categoryId === fallback?.id)?.name ?? null;
  return fallback;
}

function cardIcon(entry: Entry): string {
  const customIcon = entry.icon.trim();
  const imageUrl = isImageIcon(customIcon) ? customIcon : customIcon ? "" : iconFromLink(entry.url);
  if (imageUrl) return `<span class="card-icon"><img src="${escape(imageUrl)}" data-fallback="${escape(fallbackIcons.get(entry.id) || "🔗")}" alt="" loading="lazy" referrerpolicy="no-referrer" /></span>`;
  return `<span class="card-icon" aria-hidden="true">${escape(decodeLegacyEmoji(customIcon) || fallbackIcons.get(entry.id) || "🔗")}</span>`;
}

function reminderIcon(entry: Entry): string {
  const customIcon = entry.icon.trim();
  const imageUrl = isImageIcon(customIcon) ? customIcon : customIcon ? "" : iconFromLink(entry.url);
  if (imageUrl) return `<img src="${escape(imageUrl)}" data-fallback="${escape(fallbackIcons.get(entry.id) || "🔗")}" alt="" loading="lazy" referrerpolicy="no-referrer" />`;
  return escape(decodeLegacyEmoji(customIcon) || fallbackIcons.get(entry.id) || "🔗");
}

function card(entry: Entry, managing: boolean, showPrivateNote: boolean): string {
  const privateNote = showPrivateNote ? entry.privateNote : null;
  const notes = privateNote ? `<span class="card-note-row"><span class="card-private-note">私密：${escape(privateNote)}</span></span>` : "";
  const host = hostLabel(entry.url);
  const controls = managing
    ? `<div class="card-controls" aria-label="${escape(entry.title)} 的管理操作">
         <div class="card-controls-meta"><span class="visibility ${entry.visibility}">${entry.visibility === "public" ? "公开" : "私密"}</span>
         <label class="entry-selection"><input type="checkbox" data-select-entry="${entry.id}" aria-label="选择 ${escape(entry.title)}" ${selectedEntries.has(entry.id) ? "checked" : ""} />选择</label></div>
         <div class="card-controls-actions">${actionButton("编辑", "edit-entry", entry.id)}
         ${moveButtons("entry", entry.id)}
         ${actionButton("删除", "delete-entry", entry.id, "", "danger-control")}</div>
       </div>`
    : "";
  return `<article data-entry-id="${entry.id}" class="nav-card ${managing ? "is-managing is-draggable" : ""}"${managing ? ` draggable="true" data-drag-kind="entry" data-drag-id="${entry.id}" data-drag-category-id="${entry.categoryId}"` : ""}>
    <a class="nav-card-link" href="${escape(entry.url)}" target="_blank" rel="noopener noreferrer" draggable="false">
      ${cardIcon(entry)}
      <span class="card-content"><span class="card-title-row"><strong class="card-title">${escape(entry.title)}</strong>${uiIcon("arrowUpRight", 14, "card-external")}</span>${host ? `<span class="card-host">${escape(host)}</span>` : ""}${entryTags(entry)}${notes}</span>
    </a>
    ${controls}
  </article>`;
}

function entryTags(entry: Entry): string {
  return entry.tags?.length ? `<span class="card-tags" aria-label="标签">${entry.tags.map((tag) => `<span class="entry-tag">${escape(tag)}</span>`).join("")}</span>` : "";
}

function internalSearchPanel(navigation: NavigationPayload, admin: boolean): string {
  const query = state.internalSearchQuery.trim();
  if (state.selectedEngine !== "internal" || !query) return "";
  const results = searchNavigation(navigation, admin, query);
  const resultItems = results.map(({ entry, categoryName }) => {
    const location = entry.subcategory ? `${categoryName} / ${entry.subcategory}` : categoryName;
    return `<div class="internal-search-row"><a class="internal-search-result" href="${escape(entry.url)}" target="_blank" rel="noopener noreferrer">
      ${cardIcon(entry)}
      <span class="internal-search-result-body">
        <strong class="internal-search-result-title">${escape(entry.title)}</strong>
        <span class="internal-search-result-details"><span class="internal-search-result-meta">${escape(location)} · ${escape(entry.url)}</span>${entryTags(entry)}</span>
      </span>
    </a><button type="button" class="control-button" data-search-result-locate="${entry.id}" aria-label="定位 ${escape(entry.title)}">定位</button>${admin && currentLayout() !== "compact" ? actionButton("编辑", "edit-entry", entry.id, `data-search-result-edit aria-label="编辑 ${escape(entry.title)}"`) : ""}</div>`;
  }).join("");
  return `<section class="internal-search-results" aria-live="polite" aria-label="站内搜索结果">
    <div class="internal-search-heading"><h2>站内搜索</h2><span>${results.length ? `找到 ${results.length} 个结果` : "没有找到匹配的导航站"}</span></div>
    ${results.length ? `<div class="internal-search-result-list">${resultItems}</div>` : `<p class="internal-search-empty">可以换个名称、网址或分类关键词试试。</p>`}
  </section>`;
}

function refreshInternalSearchPanel(navigation: NavigationPayload, admin: boolean) {
  const current = app.querySelector<HTMLElement>(".internal-search-results");
  const next = internalSearchPanel(navigation, admin);
  if (current) {
    if (next) current.outerHTML = next;
    else current.remove();
    return;
  }
  if (next) app.querySelector<HTMLFormElement>("#search-form")?.insertAdjacentHTML("afterend", next);
}

function focusSearchInput() {
  const input = app.querySelector<HTMLInputElement>("#search-query");
  if (!input) return;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

function searchPlaceholder(): string {
  return state.selectedEngine === "internal" ? "搜索名称、网址、分类…" : "搜索网页、知识或灵感…";
}

function categoryTools(category: Category | undefined, subcategory: Subcategory | undefined): string {
  if (!state.isManaging) return "";
  if (!category) return `<div class="manage-toolbar"><p>从分类开始整理你的导航。</p>${actionButton("新建分类", "new-category", undefined, "", "primary-button")}</div>`;
  return `<div class="manage-toolbar">
    <div><span class="toolbar-label">正在管理</span><strong>${escape(category.name)}</strong><span class="visibility ${category.visibility}">${category.visibility === "public" ? "公开" : "私密"}</span></div>
    <div class="toolbar-actions">
      ${actionButton("添加站点", "new-entry", undefined, "", "primary-button")}
      <div class="batch-toolbar">${actionButton(allVisibleSelected() ? "取消全选" : "全选", "toggle-select-visible", undefined, visibleEntries().length ? "" : "disabled")}<span id="selected-count" aria-live="polite">已选 ${selectedEntries.size} 项</span>${actionButton("批量整理", "open-batch", undefined, selectedEntries.size ? "" : "disabled", "primary-button")}</div>
      ${actionButton("新建分类", "new-category")}
      ${actionButton("新建子分类", "new-subcategory")}
      ${subcategory ? actionButton("编辑子分类", "edit-subcategory", subcategory.id) : ""}
      ${subcategory ? actionButton("删除子分类", "delete-subcategory", subcategory.id,
        state.navigation?.entries.some((entry) => entry.categoryId === subcategory.categoryId && entry.subcategory === subcategory.name) ? 'disabled title="请先移动或删除组内站点"' : "", "danger-control") : ""}
      ${actionButton("编辑分类", "edit-category", category.id)}
      ${actionButton("删除分类", "delete-category", category.id, "", "danger-control")}
    </div>
  </div>`;
}

function navigationPage(navigation: NavigationPayload, admin: boolean): string {
  if (fallbackSource !== navigation.entries) {
    fallbackSource = navigation.entries;
    fallbackIcons = assignFallbackIcons(navigation.entries.map((entry) => ({ id: entry.id, icon: decodeLegacyEmoji(entry.icon.trim()) })));
  }
  navigation = visibleNavigation(navigation, admin);
  const category = selectedCategory(navigation);
  const categoryEntries = category ? navigation.entries.filter((entry) => entry.categoryId === category.id) : [];
  const subcategories = category ? navigation.subcategories.filter((subcategory) => subcategory.categoryId === category.id) : [];
  const ungroupedCount = categoryEntries.filter((entry) => matchesSubcategory(entry, null)).length;
  if (((!admin || !ungroupedCount) && state.selectedSubcategory === null) || (state.selectedSubcategory !== null && !subcategories.some((subcategory) => subcategory.name === state.selectedSubcategory))) state.selectedSubcategory = subcategories[0]?.name ?? null;
  if (category) subcategorySelections.set(category.id, state.selectedSubcategory);
  const groupEntries = categoryEntries.filter((entry) => matchesSubcategory(entry, state.selectedSubcategory));
  const tags = new Map<string, string>();
  if (admin) for (const entry of groupEntries) for (const tag of entry.tags ?? []) if (!tags.has(tag.toLocaleLowerCase())) tags.set(tag.toLocaleLowerCase(), tag);
  if (!tags.has(selectedTag.toLocaleLowerCase())) selectedTag = "";
  const entries = groupEntries.filter((entry) => !admin || matchesEntryTag(entry.tags, selectedTag));
  if (admin) for (const id of selectedEntries) if (!entries.some((entry) => entry.id === id)) selectedEntries.delete(id);
  const tagFilter = admin && tags.size ? `<div class="tag-filter-row"><label for="entry-tag-filter">标签筛选（当前子分类）</label><select id="entry-tag-filter"><option value="">不限标签</option>${[...tags].map(([key, tag]) => `<option value="${escape(key)}" ${key === selectedTag.toLocaleLowerCase() ? "selected" : ""}>${escape(tag)}</option>`).join("")}</select><span role="status">显示 ${entries.length} / ${groupEntries.length} 个站点</span></div>` : "";
  const activeSubcategory = subcategories.find((subcategory) => subcategory.name === state.selectedSubcategory);
  const empty = category
    ? `<div class="empty-state"><h2>${activeSubcategory ? `${escape(activeSubcategory.name)} 子分类暂无站点` : state.selectedSubcategory === null && subcategories.length ? "暂无未分组站点" : `${escape(category.name)} 还没有站点`}</h2><p>${state.isManaging ? "添加站点或切换其他子分类。" : "管理员暂未在此分组添加可见内容。"}</p>${state.isManaging ? actionButton("添加站点", "new-entry", undefined, "", "primary-button") : ""}</div>`
    : `<div class="empty-state"><h2>${admin ? "开始整理你的导航" : "公开导航尚未添加内容"}</h2><p>${admin ? "新建分类后，就能在这里快速访问常用站点。" : "管理员可在后台将需要分享的站点设为公开。"}</p>${state.isManaging ? actionButton("新建分类", "new-category", undefined, "", "primary-button") : ""}</div>`;
  const categoryTabs = navigation.categories.length
    ? `<div class="tab-row"><div class="category-tabs" role="tablist" aria-label="导航分类">${navigation.categories.map((item) => `<button type="button" data-category="${item.id}" class="category-tab ${item.id === category?.id ? "active" : ""} ${state.isManaging ? "is-draggable" : ""}" role="tab" aria-controls="category-panel" id="category-${item.id}" aria-selected="${item.id === category?.id}"${state.isManaging ? ` draggable="true" data-drag-kind="category" data-drag-id="${item.id}"` : ""}>${escape(item.name)}<span>${navigation.entries.filter((entry) => entry.categoryId === item.id).length}</span></button>`).join("")}</div></div>`
    : "";
  const subcategoryTabs = category && (admin || subcategories.length)
    ? `<div class="tab-row subcategory-row"><div class="subcategory-tabs" role="tablist" aria-label="子分类">${subcategories.map((subcategory) => `<button type="button" data-subcategory="${escape(subcategory.name)}" class="subcategory-tab ${state.selectedSubcategory === subcategory.name ? "active" : ""} ${admin && state.isManaging ? "is-draggable" : ""}"${admin && state.isManaging ? ` draggable="true" data-drag-kind="subcategory" data-drag-id="${subcategory.id}" data-drag-category-id="${subcategory.categoryId}"` : ""} role="tab" aria-controls="subcategory-panel" id="subcategory-${subcategory.id}" aria-selected="${state.selectedSubcategory === subcategory.name}">${escape(subcategory.name)} (${categoryEntries.filter((entry) => entry.subcategory === subcategory.name).length})</button>`).join("")}${admin && ungroupedCount ? `<button type="button" data-subcategory-filter="ungrouped" class="subcategory-tab ${state.selectedSubcategory === null ? "active" : ""}" role="tab" aria-controls="subcategory-panel" id="subcategory-ungrouped" aria-selected="${state.selectedSubcategory === null}">未分组 (${ungroupedCount})</button>` : ""}</div></div>`
    : "";

  const content = admin || navigation.categories.length
    ? `<section class="content-section ${admin ? "admin-navigation" : ""}" aria-label="${admin ? "管理员导航" : "公开导航"}">
      ${categoryTabs}
      <div id="category-panel" ${category ? `role="tabpanel" aria-labelledby="category-${category.id}"` : 'aria-label="导航内容"'}>
      ${subcategoryTabs}
      ${tagFilter}
      ${admin ? categoryTools(category, activeSubcategory) : ""}
      ${admin || entries.length ? `<div class="navigation-grid" id="subcategory-panel" ${category ? `role="tabpanel" aria-labelledby="${activeSubcategory ? `subcategory-${activeSubcategory.id}` : state.selectedSubcategory === null && ungroupedCount ? "subcategory-ungrouped" : `category-${category.id}`}"` : 'aria-label="导航站点"'}>${entries.length ? entries.map((entry) => card(entry, state.isManaging, admin && currentLayout() !== "compact")).join("") : empty}</div>` : ""}
      </div>
    </section>`
    : "";

  return navigationShell(`<main>
    <section class="search-area" aria-label="站内与网页搜索">
      <form id="search-form" class="search-form">
        <label class="sr-only" for="search-engine">选择搜索引擎</label>
        <select id="search-engine" class="search-engine">${Object.entries(searchEngines).map(([engine, { label }]) => `<option value="${engine}"${engine === state.selectedEngine ? " selected" : ""}>${label}</option>`).join("")}</select>
        <div class="search-input-wrap">
          <label class="sr-only" for="search-query">搜索关键词</label>
          <input id="search-query" name="query" autocomplete="off" placeholder="${searchPlaceholder()}" value="${escape(state.internalSearchQuery)}" maxlength="200" />
          <kbd class="search-shortcut" aria-hidden="true"${state.internalSearchQuery ? " hidden" : ""}>/</kbd>
          <button type="button" class="search-clear" data-clear-search aria-label="清空搜索"${state.internalSearchQuery ? "" : " hidden"}>${uiIcon("close", 15)}</button>
        </div>
        <button class="primary-button search-submit" type="submit">搜索</button>
      </form>
      ${internalSearchPanel(navigation, admin)}
    </section>
    ${content}
  </main>
  ${admin ? modal() : feedbackOpen ? feedbackForm() : ""}
  `, admin);
}

function modalShell(title: string, content: string): string {
  return `<div class="modal-backdrop" role="presentation"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-heading"><div><h2 id="modal-title">${title}</h2></div>${actionButton(uiIcon("close", 18), "close-modal", undefined, "aria-label=\"关闭\"", "modal-close")}</div>${content}</section></div>`;
}

function categoryForm(): string {
  const category = state.editingCategory;
  return modalShell(category ? "编辑分类" : "新建分类", `<form id="category-form" class="stack-form">${category ? `<div class="form-actions group-order">${moveButtons("category", category.id)}</div>` : ""}<label>分类名称<input name="name" required maxlength="80" value="${escape(category?.name)}" autofocus /></label><label>访客可见性<select name="visibility"><option value="private" ${category?.visibility !== "public" ? "selected" : ""}>私密</option><option value="public" ${category?.visibility === "public" ? "selected" : ""}>公开</option></select></label><p class="form-hint">只有公开分类及其中的公开站点会出现在访客页。</p><div class="form-actions"><button class="primary-button" type="submit">${category ? "保存分类" : "创建分类"}</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div></form>`);
}

function subcategoryOptions(categoryId: number | undefined, selected: string | null | undefined): string {
  const subcategories = state.navigation?.subcategories.filter((subcategory) => subcategory.categoryId === categoryId) ?? [];
  return `<option value="" ${!selected ? "selected" : ""}>不选择子分类</option>${subcategories.map((subcategory) => `<option value="${escape(subcategory.name)}" ${subcategory.name === selected ? "selected" : ""}>${escape(subcategory.name)}</option>`).join("")}`;
}

const newEmojiOptions = emojiPool;
const emojiPageSize = 32;
const windows1252Bytes = new Map<string, number>([
  ["€", 0x80], ["‚", 0x82], ["ƒ", 0x83], ["„", 0x84], ["…", 0x85], ["†", 0x86], ["‡", 0x87], ["ˆ", 0x88], ["‰", 0x89], ["Š", 0x8a], ["‹", 0x8b], ["Œ", 0x8c], ["Ž", 0x8e], ["‘", 0x91], ["’", 0x92], ["“", 0x93], ["”", 0x94], ["•", 0x95], ["–", 0x96], ["—", 0x97], ["˜", 0x98], ["™", 0x99], ["š", 0x9a], ["›", 0x9b], ["œ", 0x9c], ["ž", 0x9e], ["Ÿ", 0x9f],
]);

function decodeLegacyEmoji(value: string): string {
  if (!/[ðÃâ]/.test(value)) return value;
  const bytes: number[] = [];
  for (const character of value) {
    const code = character.codePointAt(0)!;
    const mapped = windows1252Bytes.get(character);
    if (mapped !== undefined) bytes.push(mapped);
    else if (code <= 0xff) bytes.push(code);
    else return value;
  }
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
    return /\p{Extended_Pictographic}/u.test(decoded) ? decoded : value;
  } catch {
    return value;
  }
}

function existingEmojiOptions(): { other: string[]; common: string[] } {
  const navigation = state.navigation;
  if (!navigation) return { other: [], common: [] };
  const categoryOrder = new Map(navigation.categories.map((category, index) => [category.id, index]));
  const entries = [...navigation.entries].sort((left, right) => (
    (categoryOrder.get(left.categoryId) ?? Number.MAX_SAFE_INTEGER) - (categoryOrder.get(right.categoryId) ?? Number.MAX_SAFE_INTEGER)
    || left.sortOrder - right.sortOrder || left.id - right.id
  ));
  const commonCategory = navigation.categories.find((category) => category.name.trim() === "常用");
  const other: string[] = [];
  const common: string[] = [];
  for (const entry of entries) {
    const icon = decodeLegacyEmoji(entry.icon.trim());
    if (!icon || isImageIcon(icon)) continue;
    (entry.categoryId === commonCategory?.id ? common : other).push(icon);
  }
  return { other, common };
}

function emojiOptions(): string[] {
  const existing = existingEmojiOptions();
  const used = new Set([...existing.other, ...existing.common, ...fallbackIcons.values()]);
  return [...new Set([...newEmojiOptions.filter((icon) => !used.has(icon)), ...existing.other, ...existing.common, ...newEmojiOptions])];
}

function iconPreview(icon: string | null | undefined, allowProvider = false): string {
  const value = icon?.trim() ?? "";
  if (!value) return `<span class="icon-picker-empty">未选择图标</span>`;
  if (providerIconSite(value) && !allowProvider) return `<span class="icon-picker-empty">正在检查图标…</span>`;
  if (isImageIcon(value)) return `<img src="${escape(value)}" alt="当前图标" referrerpolicy="no-referrer" />`;
  return `<span class="icon-picker-emoji" aria-label="当前图标">${escape(value)}</span>`;
}

function iconPicker(icon: string | null | undefined): string {
  return `<div class="icon-picker"><input id="entry-icon" name="icon" type="hidden" value="${escape(icon)}" /><div id="entry-icon-preview" class="icon-picker-preview" aria-live="polite">${iconPreview(icon)}</div><div class="icon-picker-actions"><button class="icon-picker-button" type="button" data-icon-action="find" title="重新获取站点图标" aria-label="获取站点图标">${uiIcon("wand", 17)}</button><button class="icon-picker-button" type="button" data-icon-action="emoji" title="选择 Emoji 图标" aria-label="选择 Emoji 图标">${uiIcon("smile", 17)}</button><button class="icon-picker-button" type="button" data-icon-action="library" title="从图床选择图标" aria-label="从图床选择图标">${uiIcon("image", 17)}</button></div></div>`;
}

function entryForm(categories: Category[]): string {
  const entry = state.editingEntry;
  const categoryId = entry?.categoryId ?? state.selectedCategory ?? categories[0]?.id;
  const subcategory = entry ? entry.subcategory : state.selectedSubcategory;
  const reminderMode = entry?.reminderMode ?? "calendar";
  return modalShell(entry ? "编辑站点" : "添加站点", `<form id="entry-form" class="stack-form">
    <label class="sr-only" for="entry-category">分类</label><select id="entry-category" name="categoryId" required>${categories.map((category) => `<option value="${category.id}" ${category.id === categoryId ? "selected" : ""}>${escape(category.name)}</option>`).join("")}</select>
    <label>站点名称<input name="title" required maxlength="120" value="${escape(entry?.title)}" autofocus /></label>
    <div class="entry-icon-row">
      <div class="entry-icon-field"><span>图标</span>${iconPicker(entry?.icon)}</div>
      <label>访客可见性<select name="visibility"><option value="private" ${entry?.visibility !== "public" ? "selected" : ""}>私密</option><option value="public" ${entry?.visibility === "public" ? "selected" : ""}>公开</option></select></label>
    </div>
    <label>链接<input id="entry-url" name="url" required type="url" maxlength="2000" value="${escape(entry?.url)}" aria-describedby="duplicate-hint" /></label><div id="duplicate-hint" class="duplicate-hint" role="status"></div>
    <div class="form-two"><label>子分类<select id="entry-subcategory" name="subcategory">${subcategoryOptions(categoryId, subcategory)}</select></label><label class="reminder-interval-field">签到间隔<span class="reminder-interval-control"><input name="reminderIntervalDays" type="number" min="1" max="3660" value="${escape(entry?.reminderIntervalDays)}" /><select name="reminderMode"><option value="calendar" ${reminderMode === "calendar" ? "selected" : ""}>天</option><option value="elapsed" ${reminderMode === "elapsed" ? "selected" : ""}>小时</option></select><button class="reminder-help" type="button" aria-label="签到间隔说明" data-tooltip="选择“天”时按北京时间自然日计算，次日凌晨 0 点刷新；选择“小时”时，从完成签到起累计满小时后提醒。">?</button></span></label></div>
    <label>标签<input id="entry-tags" name="tags" maxlength="500" autocomplete="off" value="${entry?.tags?.length ? `${escape(entry.tags.join("；"))}；` : ""}" /></label>
    <label>私密备注<textarea name="privateNote" maxlength="500" rows="1">${escape(entry?.privateNote)}</textarea></label>
    <div class="form-actions"><button class="primary-button" type="submit">${entry ? "保存站点" : "添加站点"}</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div>
  </form>`);
}

function subcategoryForm(): string {
  const subcategory = state.editingSubcategory;
  return modalShell(subcategory ? "编辑子分类" : "新建子分类", `<form id="subcategory-form" class="stack-form"><label>子分类名称<input name="name" required maxlength="80" value="${escape(subcategory?.name)}" autofocus /></label>${subcategory ? "<p class=\"form-hint\">修改名称会同步更新该子分类下站点的归属。</p>" : ""}<div class="form-actions"><button class="primary-button" type="submit">${subcategory ? "保存子分类" : "创建子分类"}</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div></form>`);
}

function remindersModal(): string {
  const reminders = configuredReminders().sort((a, b) => (a.nextReminderAt ?? Infinity) - (b.nextReminderAt ?? Infinity));
  if (!reminders.length) {
    return modalShell("签到提醒", `<div class="reminder-empty"><span aria-hidden="true">${uiIcon("checkCircle", 22)}</span><h3>还没有设置签到提醒</h3><p>编辑站点时填写签到间隔即可开启提醒。</p></div>`);
  }
  const categories = new Map(state.navigation?.categories.map((category) => [category.id, category.name]));
  const now = Date.now();
  const items = reminders.map((entry) => {
    const next = entry.nextReminderAt;
    const interval = entry.reminderIntervalDays ? `每 ${entry.reminderIntervalDays} ${entry.reminderMode === "calendar" ? "天" : "小时"}` : "";
    const group = [categories.get(entry.categoryId), entry.subcategory].filter(Boolean).join(" / ");
    const schedule = next === null ? "暂无提醒时间" : new Date(next).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short", hour12: false,
    }) + "（北京时间）";
    const due = next !== null && next <= now;
    return `<article class="reminder-item">
      <span class="reminder-icon">${reminderIcon(entry)}</span>
      <div><strong>${escape(entry.title)}</strong>
        <p>${escape([group, interval].filter(Boolean).join(" · "))}</p>
        <p>提醒时间　${schedule}</p>
        ${next === null ? "" : `<p class="reminder-timing" data-check-in-time="${next}" data-check-in-mode="${entry.reminderMode}">${checkInTiming(next, now, entry.reminderMode)}</p>`}
        <a href="${escape(entry.url)}" target="_blank" rel="noopener noreferrer">打开站点 ↗</a>
      </div>
      ${actionButton("完成签到", "check-in", entry.id, due ? "" : "hidden", "primary-button compact")}
    </article>`;
  });
  return modalShell("签到提醒", `<div class="reminder-list">${items.join("")}</div>`);
}

function reminderEmailField(recipient: ReminderRecipient = { email: "", types: ALL_REMINDER_EMAIL_TYPES }, autofocus = false): string {
  return `<div class="reminder-email-row">
    <label>收件邮箱<input name="adminEmails" type="email" required maxlength="254" autocomplete="email" value="${escape(recipient.email)}" ${autofocus ? "autofocus" : ""} /></label>
    <fieldset class="reminder-email-types"><legend>接收提醒</legend>${ALL_REMINDER_EMAIL_TYPES.map((type) =>
      `<label><input name="reminderTypes" type="checkbox" value="${type}" ${recipient.types.includes(type) ? "checked" : ""} />${REMINDER_EMAIL_TYPES[type]}</label>`).join("")}</fieldset>
    <div class="form-actions"><button class="secondary-button compact" type="button" data-test-email>发送测试邮件</button><button class="secondary-button compact" type="button" data-remove-email>移除</button></div>
  </div>`;
}

function reminderSettingsModal(): string {
  const settings = state.reminderSettings;
  const recipients = settings.recipients.length ? settings.recipients : [undefined];
  const status = !settings.storageReady
    ? `<p class="reminder-settings-status is-warning">需要先应用待执行的数据库迁移，之后才能保存邮箱。</p>`
    : settings.deliveryConfigured
      ? `<p class="reminder-settings-status is-ready">Resend 发件配置已完成。</p>`
      : `<p class="reminder-settings-status is-warning">收件邮箱可以先保存；配置 Resend API Key 和发件域名后，邮件才会正式发送。</p>`;
  return modalShell("提醒邮箱", `<form id="reminder-settings-form" class="stack-form">
    <p class="reminder-settings-copy">保存邮箱后，可单独向该地址发送测试邮件。</p>
    <div class="stack-form" data-email-fields>${recipients.map((recipient, index) => reminderEmailField(recipient, index === 0)).join("")}</div>
    <div class="form-actions"><button class="secondary-button" type="button" data-add-email>添加邮箱</button><p class="reminder-settings-copy" role="status" data-email-limit hidden>已达到 ${MAX_REMINDER_EMAILS} 个收件邮箱的上限。</p></div>
    ${status}<div class="form-actions"><button class="primary-button" type="submit" ${settings.storageReady ? "" : "disabled"}>保存邮箱</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div>
  </form>`);
}

function reminderHubModal(): string {
  const settings = state.reminderSettings;
  const subscriptionSummary = !state.subscriptionStorageReady
    ? "订阅表尚未初始化"
    : state.subscriptions.length
      ? `${state.subscriptions.filter((item) => subscriptionTiming(item).due).length} 个到期提醒 · 共 ${state.subscriptions.length} 个订阅`
      : "还没有添加订阅";
  const total = configuredReminders().length;
  const checkInSummary = total ? `${dueCheckInCount()} 个待签到 · 共 ${total} 个站点` : "还没有设置签到提醒";
  const emailSummary = !settings.storageReady
    ? "邮箱设置表尚未初始化"
    : settings.adminEmails.length
      ? settings.adminEmails.join("、")
      : "还没有设置收件邮箱";
  return modalShell("提醒中心", `<div class="reminder-hub-list">
    <article class="reminder-hub-item">
      <span class="reminder-icon" aria-hidden="true">${uiIcon("calendar", 19)}</span>
      <div class="reminder-hub-copy"><strong>订阅提醒</strong><p>${escape(subscriptionSummary)}</p></div>
      ${actionButton("管理订阅", "open-subscriptions", undefined, "", "primary-button compact")}
    </article>
    <article class="reminder-hub-item">
      <span class="reminder-icon" aria-hidden="true">${uiIcon("checkCircle", 19)}</span>
      <div class="reminder-hub-copy"><strong>签到提醒</strong><p>${escape(checkInSummary)}</p></div>
      ${actionButton("查看签到", "open-reminders", undefined, "", "primary-button compact")}
    </article>
    <article class="reminder-hub-item">
      <span class="reminder-icon" aria-hidden="true">${uiIcon("server", 19)}</span>
      <div class="reminder-hub-copy"><strong>VPS 监控</strong><p>套餐补货和涨价邮件提醒</p></div>
      ${actionButton("管理监控", "open-vps-stock", undefined, "", "primary-button compact")}
    </article>
    <article class="reminder-hub-item">
      <span class="reminder-icon" aria-hidden="true">${uiIcon("mail", 19)}</span>
      <div class="reminder-hub-copy"><strong>提醒邮箱</strong><p>${escape(emailSummary)}</p></div>
      ${actionButton("设置邮箱", "open-reminder-settings", undefined, "", "primary-button compact")}
    </article>
  </div>`);
}

function configuredReminders(): Entry[] {
  return state.navigation?.entries.filter((entry) => entry.reminderIntervalDays !== null || entry.nextReminderAt !== null) ?? [];
}

function dueCheckInCount(): number {
  const now = Date.now();
  return configuredReminders().filter((entry) => entry.nextReminderAt !== null && entry.nextReminderAt <= now).length;
}

function reminderCount(): number {
  if (reminderLoadError) return 0;
  return dueCheckInCount() + state.subscriptions.filter((subscription) => subscriptionTiming(subscription).due).length;
}

function reminderLabel(): string {
  return reminderLoading ? `${uiIcon("bell", 15)}<span>提醒…</span>` : `${uiIcon("bell", 15)}<span>提醒</span>${reminderCount() ? `<span class="reminder-badge">${reminderCount()}</span>` : ""}`;
}

function refreshReminderButton() {
  const button = app.querySelector<HTMLElement>('[data-action="open-reminder-hub"]');
  if (button) { button.innerHTML = reminderLabel(); button.setAttribute("aria-busy", String(reminderLoading)); }
}


function subscriptionStatus(subscription: Subscription): string {
  const timing = subscriptionTiming(subscription);
  return `<span class="subscription-status is-${timing.tone}" data-subscription-status="${subscription.id}">${timing.label}</span>${subscription.isActive && subscription.lastNotifiedExpiryOn === subscription.expiresOn ? '<span class="subscription-status is-notified">本轮邮件已提醒</span>' : ""}`;
}

function subscriptionsModal(): string {
  const storageStatus = state.subscriptionStorageReady
    ? ""
    : `<p class="reminder-settings-status is-warning">需要先执行数据库迁移 0008_subscriptions.sql，之后才能保存订阅。</p>`;
  const list = state.subscriptionStorageReady
    ? state.subscriptions.length
      ? `<div class="subscription-list">${state.subscriptions.map((subscription) => `<article class="subscription-item ${subscription.isActive ? "" : "is-inactive"}">
          <div class="subscription-item-main">
            <div class="subscription-item-heading"><strong>${escape(subscription.name)}</strong>${subscriptionStatus(subscription)}</div>
            <p>到期 ${escape(subscription.expiresOn)} · 提前 ${escape(subscription.remindBeforeDays)} 天</p>
            ${subscription.note ? `<p>${escape(subscription.note)}</p>` : ""}
            ${subscription.url ? `<a href="${escape(subscription.url)}" target="_blank" rel="noopener noreferrer">打开管理链接 ↗</a>` : ""}
          </div>
          <div class="subscription-item-actions">
            ${actionButton("续期", "renew-subscription", subscription.id)}
            ${actionButton("编辑", "edit-subscription", subscription.id)}
            ${actionButton(subscription.isActive ? "停用" : "启用", "toggle-subscription", subscription.id)}
            ${actionButton("删除", "delete-subscription", subscription.id, "", "danger-control")}
          </div>
        </article>`).join("")}</div>`
      : `<div class="subscription-empty"><span aria-hidden="true">${uiIcon("calendar", 22)}</span><h3>还没有订阅</h3><p>添加会员、域名或服务的到期日期，Cron 会按时提醒你。</p></div>`
    : "";
  return modalShell("订阅提醒", `<div class="subscription-toolbar"><p>每天北京时间 20:00 检查，到期前按设定天数邮件提醒。</p>${actionButton("添加订阅", "new-subscription", undefined, state.subscriptionStorageReady ? "" : "disabled", "primary-button")}</div>${storageStatus}${list}`);
}

function subscriptionForm(): string {
  const subscription = state.editingSubscription;
  const isActive = subscription?.isActive ?? true;
  return modalShell(subscription ? "编辑订阅" : "添加订阅", `<form id="subscription-form" class="stack-form">
    <label>订阅名称<input name="name" required maxlength="120" value="${escape(subscription?.name)}" autofocus /></label>
    <div class="form-two">
      <label>到期日期<input name="expiresOn" required type="date" value="${escape(subscription?.expiresOn)}" /></label>
      <label>提前提醒天数<span class="subscription-reminder-control"><input name="remindBeforeDays" required type="number" min="0" max="3660" value="${escape(subscription?.remindBeforeDays ?? 7)}" /><button class="reminder-help" type="button" aria-label="提前提醒天数说明" data-tooltip="0 表示到期当天提醒。">?</button></span></label>
    </div>
    ${subscription ? `<div class="renewal-tools"><span>续期日期：</span>${actionButton("+1 个月", "renew-date", undefined, 'data-months="1"')}${actionButton("+1 年", "renew-date", undefined, 'data-months="12"')}<p class="form-hint">从所选到期日和今天中较晚的一天起算，月底自动取目标月最后一天；保存后生效，不进行支付或自动续费。</p></div>` : ""}
    <label>管理链接<input name="url" type="url" maxlength="2000" value="${escape(subscription?.url)}" /></label>
    <label>备注<textarea name="note" maxlength="500" rows="2">${escape(subscription?.note)}</textarea></label>
    <label>状态<select name="isActive"><option value="1" ${isActive ? "selected" : ""}>启用</option><option value="0" ${isActive ? "" : "selected"}>停用</option></select></label>
    <div class="form-actions"><button class="primary-button" type="submit">${subscription ? "保存订阅" : "添加订阅"}</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div>
  </form>`);
}

function modal(): string {
  if (reminderLoading && ["reminders", "reminder-settings", "reminder-hub", "subscriptions", "subscription"].includes(state.modal ?? "")) {
    return modalShell("正在加载提醒", '<p role="status">正在读取提醒设置及订阅，请稍候…</p>');
  }
  if (reminderLoadError && ["reminders", "reminder-settings", "reminder-hub", "subscriptions", "subscription"].includes(state.modal ?? "")) {
    return modalShell("提醒暂时无法加载", `<p role="alert">${escape(reminderLoadError)}</p><p>导航管理仍可正常使用。</p><button type="button" class="primary-button" data-action="retry-reminders">重新加载提醒</button>`);
  }
  if (state.modal === "transfer") return modalShell("导入与备份", transferUi!.transferMarkup());
  if (state.modal === "feedback") return feedbackInboxModal();
  if (state.modal === "feedback-approve") return feedbackApprovalForm();
  if (state.modal === "batch") return batchForm();
  if (state.modal === "category") return categoryForm();
  if (state.modal === "entry") return entryForm(state.navigation?.categories ?? []);
  if (state.modal === "subcategory") return subcategoryForm();
  if (state.modal === "reminders") return remindersModal();
  if (state.modal === "reminder-settings") return reminderSettingsModal();
  if (state.modal === "reminder-hub") return reminderHubModal();
  if (state.modal === "vps-stock") return modalShell("VPS 监控", '<div id="vps-stock-panel"></div>');
  if (state.modal === "subscriptions") return subscriptionsModal();
  if (state.modal === "subscription") return subscriptionForm();
  return "";
}

function renderPublicView() {
  if (!state.publicNavigation) return;
  state.isManaging = false;
  app.innerHTML = navigationPage(state.publicNavigation, false);
  bindNavigationEvents(false);
}

async function renderPublic() {
  try {
    state.publicNavigation = await api<NavigationPayload>("/api/public/navigation", { headers: {} });
    renderPublicView();
  } catch (caught) {
    renderFailure(caught);
  }
}

function renderAdminView() {
  stopDragScrolling();
  releaseEntryPreview();
  if (!state.navigation) {
    void renderAdmin();
    return;
  }
  const previousModal = renderedModal;
  if (state.modal && !previousModal) {
    const trigger = document.activeElement as HTMLElement | null;
    modalReturnFocus = trigger?.dataset.action ? { action: trigger.dataset.action, id: trigger.dataset.id } : null;
  }
  app.innerHTML = navigationPage(state.navigation, true);
  const subcategoryTabs = app.querySelector<HTMLElement>(".subcategory-tabs");
  if (subcategoryTabs && state.selectedCategory !== null) subcategoryTabs.scrollLeft = subcategoryScrollPositions.get(state.selectedCategory) ?? 0;
  bindNavigationEvents(true);
  bindAdminEvents();
  assistant?.setBlocked(!!state.modal);
  renderedModal = state.modal;
  modalFormSnapshot = formSnapshot();
  if (state.modal) {
    for (const element of app.children) {
      if (element instanceof HTMLElement && !element.classList.contains("modal-backdrop")) element.inert = true;
    }
    const dialog = app.querySelector<HTMLElement>(".modal-card")!;
    (dialog.querySelector<HTMLElement>("[autofocus]") ?? focusableElements(dialog)[0])?.focus();
  } else if (previousModal) {
    const trigger = [...app.querySelectorAll<HTMLButtonElement>("[data-action]")].find((button) => !button.disabled && button.dataset.action === modalReturnFocus?.action && button.dataset.id === modalReturnFocus?.id);
    (trigger ?? app.querySelector<HTMLButtonElement>('[data-action="toggle-manage"]'))?.focus();
    modalReturnFocus = null;
  }
}

async function loadReminderData(generation = adminLoadGeneration) {
  reminderLoading = true;
  refreshReminderButton();
  if (state.modal && ["reminders", "reminder-settings", "reminder-hub", "subscriptions", "subscription"].includes(state.modal)) renderAdminView();
  const [settingsResult, subscriptionResult] = await Promise.allSettled([
    api<ReminderSettings>("/api/admin/reminder-settings", { headers: {} }),
    api<SubscriptionListPayload>("/api/admin/subscriptions", { headers: {} }),
  ]);
  if (generation !== adminLoadGeneration) return;
  reminderLoading = false;
  const failures = [settingsResult, subscriptionResult].filter((result) => result.status === "rejected");
  reminderLoadError = failures.map((result) => messageOf((result as PromiseRejectedResult).reason)).join("；");
  if (settingsResult.status === "fulfilled") state.reminderSettings = settingsResult.value;
  if (subscriptionResult.status === "fulfilled") {
    state.subscriptions = subscriptionResult.value.subscriptions;
    state.subscriptionStorageReady = subscriptionResult.value.storageReady;
  }
  // Background reads must not replace an open editor or discard unsaved input.
  if (state.modal && ["reminders", "reminder-settings", "reminder-hub", "subscriptions", "subscription"].includes(state.modal)) renderAdminView();
  else refreshReminderButton();
  if (reminderLoadError) notice("提醒暂时无法加载，导航管理仍可使用。请在提醒中心重试。", "error");
}

async function renderAdmin() {
  const generation = ++adminLoadGeneration;
  try {
    const auth = await api<{ authenticated: boolean; assistantEnabled?: boolean }>("/api/auth/me", { headers: {} });
    if (generation !== adminLoadGeneration) return;
    if (!auth.authenticated) return renderLogin();
    const navigation = await api<NavigationPayload>("/api/admin/navigation", { headers: {} });
    if (generation !== adminLoadGeneration) return;
    state.navigation = navigation;
    for (const id of selectedEntries) if (!navigation.entries.some((entry) => entry.id === id)) selectedEntries.delete(id);
    reminderLoading = true;
    renderAdminView();
    if (auth.assistantEnabled === true) void showAssistant(generation);
    else removeAssistant();
    void loadReminderData(generation);
  } catch (caught) {
    if (generation === adminLoadGeneration) renderFailure(caught);
  }
}

async function showAssistant(generation: number) {
  if (assistant) return;
  try {
    const { mountAssistant } = await import("./assistant-client");
    if (generation !== adminLoadGeneration || assistant) return;
    assistant = mountAssistant(renderLogin);
    assistant.setBlocked(!!state.modal);
  } catch {
    if (generation === adminLoadGeneration) notice("AI 助手面板加载失败，请刷新后重试。", "error");
  }
}

function removeAssistant() {
  assistant?.destroy();
  assistant = undefined;
}

function renderFailure(caught: unknown) {
  removeAssistant();
  const message = caught instanceof Error ? caught.message : "页面暂时不可用。";
  app.innerHTML = navigationShell(`<section class="empty-state page-state"><span class="empty-state-icon" aria-hidden="true">${uiIcon("alertCircle", 24)}</span><h1>暂时无法加载</h1><p>${escape(message)}</p><button class="primary-button" type="button" id="retry">${uiIcon("refresh", 15)}<span>重试</span></button></section>`);
  document.querySelector("#retry")?.addEventListener("click", () => {
    if (location.pathname === "/admin") void renderAdmin();
    else void renderPublic();
  });
}

function renderLogin() {
  adminLoadGeneration++;
  removeAssistant();
  reminderLoading = false;
  state.navigation = null;
  state.subscriptions = [];
  state.reminderSettings = { adminEmail: null, adminEmails: [], recipients: [], deliveryConfigured: false, storageReady: true };
  state.isManaging = false;
  app.innerHTML = navigationShell(`<section class="auth-shell"><form id="login-form" class="auth-card"><div class="auth-card-head"><span class="auth-card-icon" aria-hidden="true">${uiIcon("lock", 22)}</span><p class="eyebrow">ADMIN ONLY</p><h1>管理员登录</h1><p class="auth-card-desc">输入管理员密码以管理导航、提醒与私有文件。</p></div><label for="admin-password">管理员密码<div class="password-field"><input id="admin-password" name="password" required type="password" autocomplete="current-password" placeholder="请输入密码" autofocus /><button type="button" class="password-toggle" data-toggle-password aria-label="显示密码" aria-pressed="false" title="显示密码">${uiIcon("eye", 17)}</button></div></label><button class="primary-button" type="submit">登录</button><a class="quiet-link" href="/">返回公开导航</a></form></section>`);
  const passwordInput = app.querySelector<HTMLInputElement>("#admin-password");
  const passwordToggle = app.querySelector<HTMLButtonElement>("[data-toggle-password]");
  passwordToggle?.addEventListener("click", () => {
    if (!passwordInput) return;
    const show = passwordInput.type === "password";
    passwordInput.type = show ? "text" : "password";
    passwordToggle.setAttribute("aria-pressed", String(show));
    const label = show ? "隐藏密码" : "显示密码";
    passwordToggle.setAttribute("aria-label", label);
    passwordToggle.title = label;
    passwordToggle.innerHTML = uiIcon(show ? "eyeOff" : "eye", 17);
  });
  const loginForm = app.querySelector<HTMLFormElement>("#login-form");
  loginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const currentForm = event.currentTarget as HTMLFormElement;
    const form = new FormData(currentForm);
    const submitButton = currentForm.querySelector<HTMLButtonElement>("button[type=\"submit\"]");
    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = "登录中…";
    }
    try {
      await api("/api/auth/login", { method: "POST", body: JSON.stringify({ password: form.get("password") }) });
      const next = new URLSearchParams(location.search).get("next");
      window.location.replace(next && ["/admin/textdisk/", "/admin/images/", "/admin/files/"].includes(next) ? next : "/admin");
    } catch (caught) {
      notice(messageOf(caught), "error");
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = "登录";
      }
    }
  });
}

function bindNavigationEvents(admin: boolean) {
  if (!admin) bindGuestFeedback();
  app.querySelector<HTMLFormElement>("#search-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget as HTMLFormElement);
    const query = String(form.get("query") ?? "").trim();
    if (state.selectedEngine === "internal") {
      state.internalSearchQuery = query;
      if (admin) renderAdminView();
      else renderPublicView();
      focusSearchInput();
      return;
    }
    if (query) window.open(`${searchEngines[state.selectedEngine].url}${encodeURIComponent(query)}`, "_blank", "noopener,noreferrer");
  });
  const searchInput = app.querySelector<HTMLInputElement>("#search-query");
  const updateSearchResults = async () => {
    const navigation = admin ? state.navigation : state.publicNavigation;
    if (!navigation) return;
    refreshInternalSearchPanel(navigation, admin);
    const query = state.internalSearchQuery;
    if (state.selectedEngine === "internal" && /[a-z]/i.test(query)) {
      try {
        await loadPinyinSearch();
        const latest = admin ? state.navigation : state.publicNavigation;
        if (latest && state.selectedEngine === "internal" && state.internalSearchQuery === query && !state.modal) refreshInternalSearchPanel(latest, admin);
      } catch { if (state.selectedEngine === "internal" && state.internalSearchQuery === query) notice("拼音搜索暂时无法加载，仍可使用中文和网址搜索。", "error"); }
    }
  };
  const clearSearch = app.querySelector<HTMLButtonElement>("[data-clear-search]");
  const shortcutBadge = app.querySelector<HTMLElement>(".search-shortcut");
  const syncSearchAffordance = () => {
    const hasValue = Boolean(searchInput?.value);
    if (clearSearch) clearSearch.hidden = !hasValue;
    if (shortcutBadge) shortcutBadge.hidden = hasValue;
  };
  searchInput?.addEventListener("input", () => {
    state.internalSearchQuery = searchInput.value;
    syncSearchAffordance();
    if (state.selectedEngine === "internal") void updateSearchResults();
  });
  clearSearch?.addEventListener("click", () => {
    if (!searchInput) return;
    state.internalSearchQuery = "";
    searchInput.value = "";
    syncSearchAffordance();
    if (state.selectedEngine === "internal") void updateSearchResults();
    searchInput.focus();
  });
  app.querySelector<HTMLSelectElement>("#search-engine")?.addEventListener("change", (event) => {
    state.selectedEngine = (event.currentTarget as HTMLSelectElement).value as SearchEngine;
    if (searchInput) searchInput.placeholder = searchPlaceholder();
    void updateSearchResults();
  });
  app.querySelectorAll<HTMLButtonElement>("[data-category]").forEach((node) => node.addEventListener("click", () => {
    selectedEntries.clear();
    selectedTag = "";
    state.selectedCategory = Number(node.dataset.category);
    const navigation = admin ? state.navigation : state.publicNavigation;
    state.selectedSubcategory = subcategorySelections.has(state.selectedCategory)
      ? subcategorySelections.get(state.selectedCategory)!
      : navigation?.subcategories.find((subcategory) => subcategory.categoryId === state.selectedCategory)?.name ?? null;
    if (admin) renderAdminView();
    else renderPublicView();
  }));
  app.querySelectorAll<HTMLButtonElement>("[data-subcategory], [data-subcategory-filter]").forEach((node) => node.addEventListener("click", () => {
    selectedEntries.clear();
    selectedTag = "";
    state.selectedSubcategory = node.dataset.subcategory ?? null;
    if (admin) renderAdminView();
    else renderPublicView();
  }));
  app.querySelector<HTMLSelectElement>("#entry-tag-filter")?.addEventListener("change", (event) => {
    selectedTag = (event.currentTarget as HTMLSelectElement).value;
    selectedEntries.clear();
    renderAdminView();
  });
  if (admin && state.isManaging) bindDragSorting();
  if (admin && state.selectedCategory !== null) {
    const categoryId = state.selectedCategory;
    app.querySelector(".subcategory-tabs")?.addEventListener("scroll", (event) => {
      subcategoryScrollPositions.set(categoryId, (event.currentTarget as HTMLElement).scrollLeft);
    });
  }
  const backdrop = app.querySelector<HTMLDivElement>(".modal-backdrop");
  if (backdrop) {
    let startedOnBackdrop = false;
    backdrop.addEventListener("pointerdown", (event) => {
      startedOnBackdrop = event.target === backdrop;
    });
    backdrop.addEventListener("pointercancel", () => {
      startedOnBackdrop = false;
    });
    backdrop.addEventListener("click", (event) => {
      if (startedOnBackdrop && event.target === backdrop) {
        closeModal();
      }
      startedOnBackdrop = false;
    });
  }
}

type DraggedItem = { kind: "category" | "subcategory" | "entry"; id: number; categoryId?: number; element: HTMLElement };

function moveButtons(kind: "category" | "entry", id: number): string {
  const items = kind === "category" ? state.navigation?.categories ?? []
    : visibleEntries();
  const index = items.findIndex((item) => item.id === id);
  const title = kind === "category" ? "分类" : "站点";
  return actionButton(kind === "entry" ? "前移" : `${title}前移`, `move-${kind}`, id, `data-direction="previous" aria-label="前移${title}" ${index <= 0 ? "disabled" : ""}`)
    + actionButton(kind === "entry" ? "后移" : `${title}后移`, `move-${kind}`, id, `data-direction="next" aria-label="后移${title}" ${index < 0 || index >= items.length - 1 ? "disabled" : ""}`);
}

async function moveItem(button: HTMLButtonElement, kind: "category" | "entry", id: number) {
  if (mutationPending) return;
  const element = app.querySelector<HTMLElement>(`[data-drag-kind="${kind}"][data-drag-id="${id}"]`);
  if (!element?.parentElement) return;
  const previous = button.dataset.direction === "previous";
  const adjacent = previous ? element.previousElementSibling : element.nextElementSibling;
  if (!adjacent) return;
  element.parentElement.insertBefore(element, previous ? adjacent : adjacent.nextElementSibling);
  await saveDraggedOrder({ kind, id, categoryId: kind === "entry" ? Number(element.dataset.dragCategoryId) : undefined, element });
  const buttons = [...app.querySelectorAll<HTMLButtonElement>(`[data-action="move-${kind}"][data-id="${id}"]:not(:disabled)`)];
  (buttons.find((candidate) => candidate.dataset.direction === button.dataset.direction) ?? buttons[0])?.focus();
}

async function moveGroup(button: HTMLButtonElement, id: number) {
  const navigation = state.navigation;
  if (!navigation) return;
  const items = navigation.categories;
  const ids = items.map((item) => item.id);
  const index = ids.indexOf(id);
  const target = index + (button.dataset.direction === "previous" ? -1 : 1);
  if (index < 0 || target < 0 || target >= ids.length || !beginMutation(button)) return;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  try {
    await api("/api/admin/categories/reorder", { method: "POST", body: JSON.stringify({ ids }) });
    const positions = new Map(ids.map((itemId, order) => [itemId, order + 1]));
    for (const item of items) item.sortOrder = positions.get(item.id)!;
    navigation.categories.sort((a, b) => a.sortOrder - b.sortOrder);
    // Update only the order controls so unsaved form fields and their dirty state survive.
    const controls = app.querySelector(".group-order");
    if (controls) {
      controls.innerHTML = moveButtons("category", id);
      controls.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((node) => node.addEventListener("click", () => void handleAdminAction(node)));
    }
    notice("排序已保存。");
    const nextFocus = controls?.querySelector<HTMLButtonElement>(`[data-direction="${button.dataset.direction}"]:not(:disabled)`)
      ?? controls?.querySelector<HTMLButtonElement>("button:not(:disabled)");
    nextFocus?.focus();
  } catch (caught) { notice(messageOf(caught), "error"); }
  finally { endMutation(button); }
}

function sameOrder(left: number[], right: number[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function moveDuringDrag(dragged: DraggedItem, target: HTMLElement, event: DragEvent) {
  if (dragged.element === target || !target.parentElement) return;
  const parent = target.parentElement;
  const beforeRects = new Map([...parent.children].map((node) => [node, node.getBoundingClientRect()]));
  const rect = target.getBoundingClientRect();
  const targetCenterY = rect.top + rect.height / 2;
  const isDifferentRow = Math.abs(event.clientY - targetCenterY) > rect.height / 4;
  const placeBefore = dragged.kind !== "entry"
    ? event.clientX < rect.left + rect.width / 2
    : isDifferentRow ? event.clientY < targetCenterY : event.clientX < rect.left + rect.width / 2;
  parent.insertBefore(dragged.element, placeBefore ? target : target.nextElementSibling);
  [...parent.children].forEach((node) => {
    const before = beforeRects.get(node);
    if (!before) return;
    const after = node.getBoundingClientRect();
    const x = before.left - after.left;
    const y = before.top - after.top;
    if (!x && !y) return;
    node.getAnimations().forEach((animation) => animation.cancel());
    node.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "translate(0, 0)" }], { duration: 170, easing: "cubic-bezier(.2,.75,.25,1)" });
  });
}

function orderedIdsFromDom(dragged: DraggedItem): number[] {
  const navigation = state.navigation;
  const container = dragged.element.parentElement;
  if (!navigation || !container) return [];
  const visible = [...container.children]
    .filter((node): node is HTMLElement => node instanceof HTMLElement && node.dataset.dragKind === dragged.kind)
    .filter((node) => dragged.kind !== "entry" || Number(node.dataset.dragCategoryId) === dragged.categoryId)
    .map((node) => Number(node.dataset.dragId));
  if (dragged.kind !== "entry") return visible;
  return mergeVisibleOrder(navigation.entries.filter((entry) => entry.categoryId === dragged.categoryId).map((entry) => entry.id), visible);
}

function bindDragSorting() {
  let dragged: DraggedItem | null = null;
  let scrollFrame = 0;
  let scrollPointer: { container: HTMLElement; x: number; y: number } | null = null;
  stopDragScrolling = () => {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    scrollPointer = null;
  };
  const scrollAtEdge = () => {
    scrollFrame = 0;
    if (!dragged || mutationPending || !scrollPointer?.container.isConnected) return;
    const { container, x, y } = scrollPointer;
    const rect = container.getBoundingClientRect();
    const edge = Math.min(48, rect.width / 4);
    const speed = x < rect.left + edge ? -Math.ceil(12 * Math.min(1, (rect.left + edge - x) / edge))
      : x > rect.right - edge ? Math.ceil(12 * Math.min(1, (x - rect.right + edge) / edge)) : 0;
    if (!speed || y < rect.top || y > rect.bottom || x < rect.left || x > rect.right) return;
    const previous = container.scrollLeft;
    container.scrollLeft += speed;
    if (previous === container.scrollLeft) return;
    if (dragged.categoryId !== undefined) subcategoryScrollPositions.set(dragged.categoryId, container.scrollLeft);
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drag-kind="subcategory"]');
    if (target?.parentElement === container) moveDuringDrag(dragged, target, { clientX: x, clientY: y } as DragEvent);
    scrollFrame = requestAnimationFrame(scrollAtEdge);
  };
  const clearDragState = () => app.querySelectorAll<HTMLElement>(".is-dragging, .is-drag-target").forEach((node) => node.classList.remove("is-dragging", "is-drag-target"));
  const dragImage = new Image();
  dragImage.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  dragImage.alt = "";
  dragImage.style.cssText = "position:fixed;top:-10px;left:-10px;width:1px;height:1px;opacity:0;pointer-events:none";

  const bindContainer = (selector: string, kind: DraggedItem["kind"]) => {
    app.querySelectorAll<HTMLElement>(selector).forEach((container) => {
      container.addEventListener("dragenter", (event) => {
        if (!dragged || dragged.kind !== kind) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      });
      container.addEventListener("dragover", (event) => {
        if (!dragged || dragged.kind !== kind) return;
        event.preventDefault();
        if (kind === "subcategory") {
          scrollPointer = { container, x: event.clientX, y: event.clientY };
          if (!scrollFrame) scrollFrame = requestAnimationFrame(scrollAtEdge);
        }
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      });
      container.addEventListener("dragleave", (event) => {
        if (scrollPointer?.container === container && !(event.relatedTarget instanceof Node && container.contains(event.relatedTarget))) stopDragScrolling();
      });
      container.addEventListener("drop", (event) => {
        if (!dragged || dragged.kind !== kind) return;
        event.preventDefault();
        void saveDraggedOrder(dragged);
      });
    });
  };

  bindContainer(".category-tabs", "category");
  bindContainer(".subcategory-tabs", "subcategory");
  bindContainer(".navigation-grid", "entry");

  app.querySelectorAll<HTMLElement>("[data-drag-kind]").forEach((node) => {
    node.addEventListener("dragstart", (event) => {
      const kind = node.dataset.dragKind;
      if (mutationPending || (kind !== "category" && kind !== "subcategory" && kind !== "entry") || (kind === "entry" && event.target instanceof Element && event.target.closest("button"))) {
        event.preventDefault();
        return;
      }
      dragged = { kind, id: Number(node.dataset.dragId), categoryId: node.dataset.dragCategoryId ? Number(node.dataset.dragCategoryId) : undefined, element: node };
      node.classList.add("is-dragging");
      if (event.dataTransfer) {
        if (!dragImage.isConnected) document.body.append(dragImage);
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", String(dragged.id));
        event.dataTransfer.setDragImage(dragImage, 0, 0);
      }
    });
    node.addEventListener("dragend", () => {
      stopDragScrolling();
      const cancelled = !!dragged && !mutationPending;
      dragImage.remove();
      dragged = null;
      clearDragState();
      if (cancelled) renderAdminView();
    });
    node.addEventListener("dragover", (event) => {
      if (!dragged || dragged.element === node || dragged.kind !== node.dataset.dragKind || (dragged.kind === "entry" && dragged.categoryId !== Number(node.dataset.dragCategoryId))) return;
      event.preventDefault();
      node.classList.add("is-drag-target");
      moveDuringDrag(dragged, node, event);
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    });
    node.addEventListener("dragleave", () => node.classList.remove("is-drag-target"));
  });
}

async function saveDraggedOrder(dragged: DraggedItem) {
  stopDragScrolling();
  if (dragged.kind === "subcategory" && dragged.categoryId !== undefined) subcategoryScrollPositions.set(dragged.categoryId, dragged.element.parentElement?.scrollLeft ?? 0);
  const navigation = state.navigation;
  if (!navigation) return;
  const previous = dragged.kind === "category"
    ? navigation.categories.map((category) => category.id)
    : dragged.kind === "subcategory" ? navigation.subcategories.filter((subcategory) => subcategory.categoryId === dragged.categoryId).map((subcategory) => subcategory.id)
    : navigation.entries.filter((entry) => entry.categoryId === dragged.categoryId).map((entry) => entry.id);
  const ordered = orderedIdsFromDom(dragged);
  if (!ordered.length || sameOrder(ordered, previous)) return;
  if (!beginMutation()) return;
  try {
    if (dragged.kind === "category") {
      await api("/api/admin/categories/reorder", { method: "POST", body: JSON.stringify({ ids: ordered }) });
    } else {
      await api(`/api/admin/${dragged.kind === "subcategory" ? "subcategories" : "entries"}/reorder`, { method: "POST", body: JSON.stringify({ categoryId: dragged.categoryId, ids: ordered }) });
    }
    notice("排序已保存。");
    state.navigation = applyNavigationOrder(navigation, dragged.kind, ordered);
    renderAdminView();
  } catch (caught) {
    notice(messageOf(caught), "error");
    renderAdminView();
  } finally {
    endMutation();
  }
}

function formValue(form: HTMLFormElement): Record<string, unknown> {
  const result: Record<string, unknown> = Object.fromEntries(new FormData(form));
  if (typeof result.tags === "string") {
    const tags = parseTagInput(result.tags);
    if (!tags) throw new Error("标签最多 10 个，每个最多 24 个字符。");
    result.tags = tags;
  }
  for (const key of ["subcategory", "note", "privateNote", "reminderIntervalDays"]) if (result[key] === "") result[key] = null;
  return result;
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : "操作失败，请稍后重试。";
}

function closeModal() {
  if (mutationPending || (modalIsDirty() && !confirm("有未保存的修改，确定放弃并关闭？"))) return;
  document.querySelector(".emoji-picker-backdrop")?.remove();
  state.modal = null;
  state.editingCategory = null;
  state.editingSubcategory = null;
  state.editingEntry = null;
  state.editingSubscription = null;
  reviewingFeedback = null;
  renderAdminView();
}

function normalizeSiteUrl(value: string): string | null {
  try {
    const raw = value.trim();
    if (!raw) return null;
    const knownHosts: Record<string, string> = {
      deepseek: "www.deepseek.com", chatgpt: "chatgpt.com", openai: "openai.com", github: "github.com", google: "www.google.com", baidu: "www.baidu.com", bing: "www.bing.com", bilibili: "www.bilibili.com", zhihu: "www.zhihu.com", weibo: "weibo.com", douyin: "www.douyin.com", taobao: "www.taobao.com", jd: "www.jd.com", xiaohongshu: "www.xiaohongshu.com", cloudflare: "www.cloudflare.com", vercel: "vercel.com", netlify: "www.netlify.com",
    };
    const key = raw.toLowerCase().replace(/^@/, "");
    const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(raw)
      ? raw
      : !raw.includes(".") && !raw.includes("/")
        ? `https://${knownHosts[key] ?? `www.${key}.com`}`
        : `https://${raw}`;
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function releaseEntryPreview() {
  if (entryPreviewUrl) URL.revokeObjectURL(entryPreviewUrl);
  entryPreviewUrl=undefined;
}

function setEntryIcon(icon: string) {
  const input = app.querySelector<HTMLInputElement>("#entry-icon");
  const preview = app.querySelector<HTMLDivElement>("#entry-icon-preview");
  if (!input || !preview) return;
  releaseEntryPreview();
  input.value = icon;
  preview.innerHTML = iconPreview(icon);
}

function openEmojiPicker() {
  if (document.querySelector(".emoji-picker-backdrop")) return;
  const backdrop = document.createElement("div");
  backdrop.className = "emoji-picker-backdrop";
  const trigger = document.activeElement as HTMLElement | null;
  const close = () => { backdrop.remove(); trigger?.focus(); };
  let page = 0;
  const choices = emojiOptions();
  const pageCount = Math.ceil(choices.length / emojiPageSize);
  const renderPage = () => {
    const start = page * emojiPageSize;
    const pageChoices = choices.slice(start, start + emojiPageSize);
    backdrop.innerHTML = `<section class="emoji-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="emoji-picker-title"><div class="emoji-picker-heading"><h2 id="emoji-picker-title">选择 Emoji 图标</h2><button type="button" class="emoji-picker-close" aria-label="关闭 Emoji 选择">${uiIcon("close", 17)}</button></div><div class="emoji-picker-grid">${pageChoices.map((emoji) => `<button type="button" data-emoji="${escape(emoji)}" aria-label="选择 ${escape(emoji)}">${escape(emoji)}</button>`).join("")}</div><div class="emoji-picker-pagination"><button type="button" data-emoji-page="previous" ${page === 0 ? "disabled" : ""}>上一页</button><span>${page + 1} / ${pageCount}</span><button type="button" data-emoji-page="next" ${page === pageCount - 1 ? "disabled" : ""}>下一页</button></div></section>`;
    backdrop.querySelector<HTMLButtonElement>(".emoji-picker-close")?.addEventListener("click", close);
    backdrop.querySelectorAll<HTMLButtonElement>("[data-emoji]").forEach((button) => button.addEventListener("click", () => {
      setEntryIcon(button.dataset.emoji ?? "");
      close();
    }));
    backdrop.querySelectorAll<HTMLButtonElement>("[data-emoji-page]").forEach((button) => button.addEventListener("click", () => {
      page += button.dataset.emojiPage === "next" ? 1 : -1;
      renderPage();
    }));
    backdrop.querySelector<HTMLButtonElement>(".emoji-picker-close")?.focus();
  };
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
  });
  document.body.append(backdrop);
  renderPage();
}

function bindIconPicker() {
  const previewInput=app.querySelector<HTMLInputElement>("#entry-icon"),preview=app.querySelector<HTMLElement>("#entry-icon-preview");
  const original=previewInput?.value??"",site=providerIconSite(original);
  if (site && previewInput && preview) {
    const initialContent=preview.firstChild;
    const unchanged=()=>previewInput.isConnected && preview.isConnected && previewInput.value===original && preview.firstChild===initialContent;
    void siteIconPreview(site).then(blob=>{
      if (!unchanged()) return;
      releaseEntryPreview();entryPreviewUrl=URL.createObjectURL(blob);
      preview.innerHTML=`<img src="${escape(entryPreviewUrl)}" alt="当前图标" />`;
    }).catch(async caught=>{
      if (!unchanged()) return;
      try {
        const source=await browserSourceIcon(site,caught);
        if (unchanged()) preview.innerHTML=iconPreview(source,true);
      } catch {
        if (unchanged()) preview.innerHTML=`<span class="icon-picker-empty">${caught instanceof ApiError && caught.code==="ICON_NOT_FOUND"?"未找到站点图标":"图标暂无法验证"}</span>`;
      }
    });
  }
  app.querySelector<HTMLButtonElement>("[data-icon-action='library']")?.addEventListener("click", async event => {
    const button=event.currentTarget as HTMLButtonElement;button.disabled=true;
    try { const {openImagePicker}=await import("./image-picker");openImagePicker(setEntryIcon,button); }
    catch(caught){notice(messageOf(caught),"error");}finally{button.disabled=false;}
  });
  app.querySelector<HTMLButtonElement>("[data-icon-action='emoji']")?.addEventListener("click", () => {
    openEmojiPicker();
  });
  app.querySelector<HTMLButtonElement>("[data-icon-action='find']")?.addEventListener("click", async (buttonEvent) => {
    const button = buttonEvent.currentTarget as HTMLButtonElement;
    const siteInput = app.querySelector<HTMLInputElement>("#entry-url");
    if (!siteInput?.value.trim()) {
      notice("请先填写链接 URL。", "error");
      return;
    }
    const normalized = normalizeSiteUrl(siteInput.value);
    if (!normalized) {
      notice("链接 URL 无效，无法获取图标。", "error");
      return;
    }
    button.disabled = true;
    button.textContent = "…";
    const iconInput = app.querySelector<HTMLInputElement>("#entry-icon")!;
    const originalUrl = siteInput.value, originalIcon = iconInput.value;
    const unchanged = () => siteInput.isConnected && iconInput.isConnected && siteInput.value === originalUrl && iconInput.value === originalIcon;
    try {
      const result = await requestSiteIcon(normalized);
      if (!unchanged()) return;
      siteInput.value = normalized;
      setEntryIcon(result.iconUrl);
      if (!result.hosted) app.querySelector<HTMLElement>("#entry-icon-preview")!.innerHTML=iconPreview(result.iconUrl,true);
      if (result.hosted) notice("图标已保存到图床，保存站点后生效。");
      else notice(`未保存到图床；当前仅使用第三方外链，未验证占位图。原因：${result.sourceError}`,"error");
    } catch (caught) {
      if (unchanged()) {
        if (caught instanceof ApiError && caught.code==="ICON_NOT_FOUND" && (!originalIcon || providerIconSite(originalIcon)===providerIconSite(iconFromLink(normalized)))) {
          setEntryIcon("");
          app.querySelector<HTMLElement>("#entry-icon-preview")!.innerHTML='<span class="icon-picker-empty">未找到站点图标</span>';
        }
        notice(messageOf(caught),"error");
      }
    } finally {
      button.disabled = false;
      button.textContent = "🪄";
    }
  });
}

function refreshDuplicateHint() {
  const panel = app.querySelector<HTMLElement>("#duplicate-hint");
  const input = app.querySelector<HTMLInputElement>("#entry-url");
  if (!panel || !input) return;
  const matches = matchingEntries(input.value, state.navigation?.entries ?? [], state.editingEntry?.id);
  panel.innerHTML = matches.length ? `<strong>已有相似网址（仍可保存）</strong><ul>${matches.slice(0, 8).map(({ entry, kind }) => {
    const category = state.navigation?.categories.find((item) => item.id === entry.categoryId);
    return `<li>${kind === "page" ? "可能是同一页面" : "同站点，不同页面"}：<a href="${escape(entry.url)}" target="_blank" rel="noopener noreferrer">${escape(entry.title)}</a> · ${escape(category?.name)} / ${escape(entry.subcategory ?? "未分组")}</li>`;
  }).join("")}</ul>${matches.length > 8 ? `<p>另有 ${matches.length - 8} 项相似网址。</p>` : ""}` : "";
}

function batchForm(): string {
  const entries = state.navigation?.entries.filter((entry) => selectedEntries.has(entry.id)) ?? [];
  return modalShell("批量整理", `<form id="batch-form" class="stack-form"><p>将修改以下 ${entries.length} 个站点，其他内容保持不变。</p><ul class="batch-preview">${entries.map((entry) => `<li>${escape(entry.title)} · ${entry.visibility === "public" ? "公开" : "私密"}</li>`).join("")}</ul>
    <label>操作<select name="action" id="batch-action"><option value="move">移动分类 / 子分类</option><option value="visibility">修改可见性</option></select></label>
    <div id="batch-move-fields" class="stack-form"><label>目标分类<select name="categoryId" id="batch-category">${state.navigation?.categories.map((category) => `<option value="${category.id}" ${category.id === state.selectedCategory ? "selected" : ""}>${escape(category.name)}（${category.visibility === "public" ? "公开" : "私密"}）</option>`).join("")}</select></label><label>目标子分类<select name="subcategory" id="batch-subcategory">${subcategoryOptions(state.selectedCategory ?? undefined, null)}</select></label><p class="form-hint">移入“未分组”的站点不会向访客显示；已标记公开的站点移入公开分类的子分类后会对访客可见。</p></div>
    <label id="batch-visibility-field" hidden>设为<select name="visibility" disabled><option value="private">私密</option><option value="public">公开</option></select><span class="form-hint">公开站点仍须位于公开分类且已分组，访客才能查看。</span></label>
    <div class="form-actions"><button type="submit" class="primary-button">确认批量修改</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div></form>`);
}

function visibleEntries(): Entry[] {
  return state.navigation?.entries.filter((entry) => entry.categoryId === state.selectedCategory && matchesSubcategory(entry, state.selectedSubcategory) && matchesEntryTag(entry.tags, selectedTag)) ?? [];
}

function allVisibleSelected(): boolean {
  const entries = visibleEntries();
  return entries.length > 0 && entries.every((entry) => selectedEntries.has(entry.id));
}

function bindBatchEvents() {
  app.querySelectorAll<HTMLInputElement>("[data-select-entry]").forEach((input) => input.addEventListener("change", () => {
    const id = Number(input.dataset.selectEntry);
    if (input.checked && selectedEntries.size >= 50) { input.checked = false; notice("每次最多选择 50 项。", "error"); return; }
    if (input.checked) selectedEntries.add(id); else selectedEntries.delete(id);
    const toggle = app.querySelector<HTMLButtonElement>('[data-action="toggle-select-visible"]');
    if (toggle) toggle.textContent = allVisibleSelected() ? "取消全选" : "全选";
    const counter = app.querySelector("#selected-count");
    if (counter) counter.textContent = `已选 ${selectedEntries.size} 项`;
    const button = app.querySelector<HTMLButtonElement>('[data-action="open-batch"]');
    if (button) button.disabled = !selectedEntries.size;
  }));
  app.querySelector<HTMLSelectElement>("#batch-action")?.addEventListener("change", (event) => {
    const move = (event.currentTarget as HTMLSelectElement).value === "move";
    const moveFields = app.querySelector<HTMLElement>("#batch-move-fields")!;
    const visibilityField = app.querySelector<HTMLElement>("#batch-visibility-field")!;
    moveFields.hidden = !move;
    visibilityField.hidden = move;
    moveFields.querySelectorAll("select").forEach((select) => select.disabled = !move);
    visibilityField.querySelector("select")!.disabled = move;
  });
  app.querySelector<HTMLSelectElement>("#batch-category")?.addEventListener("change", (event) => {
    app.querySelector("#batch-subcategory")!.innerHTML = subcategoryOptions(Number((event.currentTarget as HTMLSelectElement).value), null);
  });
  app.querySelector<HTMLFormElement>("#batch-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!beginMutation(form)) return;
    try {
      const changes = await api<EntryChanges>("/api/admin/entries/batch", { method: "POST", body: JSON.stringify({ ...formValue(form), ids: [...selectedEntries] }) });
      state.navigation = mergeEntryChanges(state.navigation!, changes);
      selectedEntries.clear();
      state.modal = null;
      notice("批量整理已保存。");
      renderAdminView();
    } catch (caught) { notice(messageOf(caught), "error"); }
    finally { endMutation(form); }
  });
}

function feedbackForm(): string {
  return modalShell("留言建议", `<form id="feedback-form" class="stack-form"><label>留言<textarea name="message" maxlength="2000" rows="4">${escape(feedbackDraft.message)}</textarea></label><label>站点名称<input name="siteTitle" maxlength="120" value="${escape(feedbackDraft.siteTitle)}" /></label><label>站点链接<input name="siteUrl" type="url" maxlength="2000" value="${escape(feedbackDraft.siteUrl)}" /></label><label class="feedback-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off" value="" /></label><div class="form-actions"><button class="primary-button" type="submit">提交</button></div><p class="feedback-success" role="status">${escape(feedbackSuccess)}</p></form>`);
}

function bindGuestFeedback() {
  app.querySelector("[data-open-feedback]")?.addEventListener("click", (event) => {
    event.preventDefault(); feedbackOpen = true; renderPublicView();
  });
  const form = app.querySelector<HTMLFormElement>("#feedback-form");
  if (!form) return;
  app.querySelector('[data-action="close-modal"]')?.addEventListener("click", () => {
    if (mutationPending) return;
    feedbackOpen = false; renderPublicView();
    app.querySelector<HTMLElement>("[data-open-feedback]")?.focus();
  });
  for (const element of app.children) {
    if (element instanceof HTMLElement && !element.classList.contains("modal-backdrop")) element.inert = true;
  }
  form.querySelector("textarea")?.focus();
  form.addEventListener("input", () => {
    const values = new FormData(form);
    for (const key of Object.keys(feedbackDraft) as Array<keyof typeof feedbackDraft>) feedbackDraft[key] = String(values.get(key) ?? "");
    feedbackSuccess = "";
    form.querySelector("[role='status']")!.textContent = "";
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!beginMutation(form, "提交中…")) return;
    try {
      await api("/api/public/feedback", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      Object.keys(feedbackDraft).forEach((key) => feedbackDraft[key as keyof typeof feedbackDraft] = "");
      feedbackSuccess = "已提交。";
      form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach((input) => { input.value = ""; });
      form.querySelector("[role='status']")!.textContent = feedbackSuccess;
    } catch (caught) { notice(messageOf(caught), "error"); }
    finally { endMutation(form); }
  });
}

function feedbackInboxModal(): string {
  return modalShell("访客留言", `<div class="feedback-inbox"><p>待处理 ${inbox.total} 条${inbox.total > inbox.items.length ? `，当前展示最早 ${inbox.items.length} 条` : ""}。留言内容不会自动公开。</p>${actionButton("刷新列表", "open-feedback")}${inbox.items.length ? inbox.items.map((item) => `<article class="feedback-item"><time>${escape(new Date(item.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }))}（北京时间）</time><p class="feedback-message">${escape(item.message)}</p>${item.siteTitle ? `<p><strong>${escape(item.siteTitle)}</strong></p>` : ""}${item.siteUrl ? `<a href="${escape(item.siteUrl)}" target="_blank" rel="noopener noreferrer">${escape(item.siteUrl)}</a>` : ""}<div class="form-actions">${item.siteUrl || item.siteTitle ? actionButton("审核并加入", "approve-feedback", item.id, "", "primary-button") : actionButton("标记已读", "read-feedback", item.id, "", "primary-button")}${actionButton("忽略", "ignore-feedback", item.id)}</div></article>`).join("") : `<p class="form-hint">${inbox.total ? "当前这批已处理，请刷新列表加载其余留言。" : "暂无待处理留言。"}</p>`}</div>`);
}

function feedbackApprovalForm(): string {
  const item = reviewingFeedback;
  if (!item) return feedbackInboxModal();
  const categories = state.navigation?.categories ?? [];
  return modalShell("审核并加入站点", `<form id="feedback-approval-form" class="stack-form"><p class="feedback-message">访客留言：${escape(item.message)}</p><p class="form-hint">留言不会展示在导航中。请确认站点信息和可见性后再加入。</p><label>站点名称<input name="title" maxlength="120" required value="${escape(item.siteTitle)}" autofocus /></label><label>链接 URL<input id="entry-url" name="url" type="url" maxlength="2000" required value="${escape(item.siteUrl)}" aria-describedby="duplicate-hint" /></label><div id="duplicate-hint" class="duplicate-hint" role="status"></div><label>目标分类<select id="feedback-category" name="categoryId" required>${categories.map((category) => `<option value="${category.id}">${escape(category.name)}（${category.visibility === "public" ? "公开" : "私密"}）</option>`).join("")}</select></label><label>子分类<select id="feedback-subcategory" name="subcategory">${subcategoryOptions(categories[0]?.id, null)}</select></label><label>访客可见性<select name="visibility"><option value="private">私密</option><option value="public">公开</option></select></label><p class="form-hint">只有公开分类下、已分组的公开站点会展示给访客。${categories.length ? "" : "请先关闭弹窗，在管理模式中新建分类。"}</p><div class="form-actions"><button class="primary-button" type="submit" ${categories.length ? "" : "disabled"}>批准并加入导航</button><button type="button" class="secondary-button" data-action="close-modal">取消</button></div></form>`);
}

function removeReviewedFeedback(id: number) {
  inbox.items = inbox.items.filter((item) => item.id !== id);
  inbox.total = Math.max(0, inbox.total - 1);
}

async function handleFeedbackAction(node: HTMLButtonElement, action: string, id: number) {
  if (action === "approve-feedback") {
    reviewingFeedback = inbox.items.find((item) => item.id === id) ?? null;
    if (!reviewingFeedback || (!reviewingFeedback.siteUrl && !reviewingFeedback.siteTitle)) return;
    state.editingEntry = null;
    state.modal = "feedback-approve";
    renderAdminView();
    return;
  }
  if (!beginMutation(node)) return;
  try {
    if (action === "open-feedback") inbox = await api<FeedbackInbox>("/api/admin/feedback");
    else {
      await api(`/api/admin/feedback/${id}`, { method: "POST", body: JSON.stringify({ action: action === "ignore-feedback" ? "ignore" : "read" }) });
      removeReviewedFeedback(id);
      notice(action === "ignore-feedback" ? "已忽略此留言。" : "已标记为已读。");
    }
    state.modal = "feedback";
    renderAdminView();
  } catch (caught) { notice(messageOf(caught), "error"); }
  finally { endMutation(node); }
}

function bindFeedbackApproval() {
  app.querySelector<HTMLSelectElement>("#feedback-category")?.addEventListener("change", (event) => {
    app.querySelector("#feedback-subcategory")!.innerHTML = subcategoryOptions(Number((event.currentTarget as HTMLSelectElement).value), null);
  });
  app.querySelector<HTMLFormElement>("#feedback-approval-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!reviewingFeedback || !beginMutation(form, "加入中…")) return;
    try {
      const id = reviewingFeedback.id;
      await api(`/api/admin/feedback/${id}`, { method: "POST", body: JSON.stringify({ ...formValue(form), action: "approve" }) });
      removeReviewedFeedback(id);
      reviewingFeedback = null;
      state.modal = "feedback";
      notice("已批准并加入导航。");
      await renderAdmin();
    } catch (caught) { notice(messageOf(caught), "error"); }
    finally { endMutation(form); }
  });
}

function bindReminderSettings() {
  const form = app.querySelector<HTMLFormElement>("#reminder-settings-form");
  if (!form) return;
  const fields = form.querySelector<HTMLElement>("[data-email-fields]")!;
  const add = form.querySelector<HTMLButtonElement>("[data-add-email]")!;
  const limit = form.querySelector<HTMLElement>("[data-email-limit]")!;
  const rows = () => fields.querySelectorAll<HTMLElement>(".reminder-email-row");
  const emailInput = (row: Element) => row.querySelector<HTMLInputElement>('input[type="email"]')!;
  const refreshControls = () => {
    const count = fields.childElementCount;
    add.disabled = count >= MAX_REMINDER_EMAILS;
    limit.hidden = !add.disabled;
    for (const row of rows()) {
      const email = emailInput(row).value.toLowerCase();
      const test = row.querySelector<HTMLButtonElement>("[data-test-email]")!;
      test.disabled = test.dataset.mutationPending === "true" || !state.reminderSettings.deliveryConfigured
        || !state.reminderSettings.recipients.some((recipient) => recipient.email.toLowerCase() === email);
      row.querySelector<HTMLButtonElement>("[data-remove-email]")!.hidden = count === 1;
    }
  };
  refreshControls();
  fields.addEventListener("input", refreshControls);
  add.addEventListener("click", () => {
    if (mutationPending || fields.childElementCount >= MAX_REMINDER_EMAILS) return;
    fields.insertAdjacentHTML("beforeend", reminderEmailField());
    refreshControls();
    fields.lastElementChild?.querySelector("input")?.focus();
  });
  fields.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-test-email], [data-remove-email]");
    const row = button?.closest(".reminder-email-row");
    if (!button || !row || mutationPending) return;
    if (button.hasAttribute("data-remove-email")) {
      if (fields.childElementCount <= 1) return;
      row.remove();
      refreshControls();
      add.focus();
      return;
    }
    if (button.disabled || !beginMutation(button, "发送中…")) return;
    const email = emailInput(row).value;
    try {
      await api("/api/admin/reminder-settings/test", { method: "POST", body: JSON.stringify({ email }) });
      notice(`测试邮件已提交发送至 ${email}。`);
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(button);
      refreshControls();
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!beginMutation(form, "保存中…")) return;
    try {
      const recipients = [...rows()].map((row) => ({
        email: emailInput(row).value,
        types: [...row.querySelectorAll<HTMLInputElement>('input[name="reminderTypes"]:checked')].map((input) => input.value),
      }));
      state.reminderSettings = await api<ReminderSettings>("/api/admin/reminder-settings", { method: "PUT", body: JSON.stringify({ recipients }) });
      state.modal = null;
      notice("管理员邮箱已保存。");
      renderAdminView();
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(form);
    }
  });
}

function bindAdminEvents() {
  const moreMenu = app.querySelector<HTMLDetailsElement>(".header-more");
  if (moreMenu) {
    moreMenu.addEventListener("click", (event) => {
      if ((event.target as Element).closest("[data-action]")) moreMenu.open = false;
    });
  }
  transferUi?.bindTransfer(api, async () => { state.modal = null; selectedEntries.clear(); await renderAdmin(); notice("导航数据已导入。"); });
  const stockPanel = app.querySelector<HTMLElement>("#vps-stock-panel");
  if (stockPanel) vpsStockUi?.mountVpsStock(stockPanel);
  bindFeedbackApproval();
  bindBatchEvents();
  app.querySelector<HTMLInputElement>("#entry-url")?.addEventListener("input", refreshDuplicateHint);
  refreshDuplicateHint();
  bindReminderSettings();
  app.querySelector<HTMLFormElement>("#subscription-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!beginMutation(form, "保存中…")) return;
    try {
      const editing = state.editingSubscription;
      await api(editing ? `/api/admin/subscriptions/${editing.id}` : "/api/admin/subscriptions", { method: editing ? "PUT" : "POST", body: JSON.stringify(formValue(form)) });
      state.editingSubscription = null;
      state.modal = "subscriptions";
      notice(editing ? "订阅已保存。" : "订阅已添加。");
      await renderAdmin();
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(form);
    }
  });
  app.querySelector<HTMLFormElement>("#category-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!beginMutation(form, "保存中…")) return;
    try {
      const editing = state.editingCategory;
      await api(editing ? `/api/admin/categories/${editing.id}` : "/api/admin/categories", { method: editing ? "PUT" : "POST", body: JSON.stringify(formValue(form)) });
      state.modal = null;
      state.editingCategory = null;
      notice("分类已保存。");
      await renderAdmin();
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(form);
    }
  });
  app.querySelector<HTMLFormElement>("#entry-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!beginMutation(form, "保存中…")) return;
    try {
      const editing = state.editingEntry;
      const changes = await api<EntryChanges>(editing ? `/api/admin/entries/${editing.id}` : "/api/admin/entries", { method: editing ? "PUT" : "POST", body: JSON.stringify(formValue(form)) });
      state.navigation = mergeEntryChanges(state.navigation!, changes);
      state.modal = null;
      state.editingEntry = null;
      notice("站点已保存。");
      renderAdminView();
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(form);
    }
  });
  app.querySelector<HTMLSelectElement>("#entry-category")?.addEventListener("change", (event) => {
    const subcategory = app.querySelector<HTMLSelectElement>("#entry-subcategory");
    if (subcategory) subcategory.innerHTML = subcategoryOptions(Number((event.currentTarget as HTMLSelectElement).value), null);
  });
  const tagsInput = app.querySelector<HTMLInputElement>("#entry-tags");
  tagsInput?.addEventListener("blur", () => {
    const tags = tagsInput.value.trimEnd();
    if (tags && !/[;；]$/.test(tags)) tagsInput.value = `${tags}；`;
  });
  bindIconPicker();
  app.querySelector<HTMLFormElement>("#subcategory-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (!beginMutation(form, "保存中…")) return;
    try {
      const editing = state.editingSubcategory;
      const categoryId = editing?.categoryId ?? state.selectedCategory;
      if (!categoryId) return;
      const values = formValue(form);
      await api(editing ? `/api/admin/subcategories/${editing.id}` : "/api/admin/subcategories", { method: editing ? "PUT" : "POST", body: JSON.stringify({ ...values, categoryId }) });
      state.selectedSubcategory = String(values.name);
      state.modal = null;
      state.editingSubcategory = null;
      notice(editing ? "子分类已保存。" : "子分类已创建。");
      await renderAdmin();
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(form);
    }
  });
  app.querySelectorAll<HTMLButtonElement>("[data-action]:not([data-search-result-edit])").forEach((node) => node.addEventListener("click", () => void handleAdminAction(node)));
}

async function handleAdminAction(node: HTMLButtonElement) {
  const action = node.dataset.action ?? "";
  if (action === "open-vps-stock") {
    if (!beginMutation(node, "加载中…")) return;
    try { vpsStockUi ??= await import("./vps-stock-client"); state.modal = "vps-stock"; renderAdminView(); }
    catch (caught) { notice(messageOf(caught), "error"); }
    finally { endMutation(node); }
    return;
  }
  if (action === "retry-reminders") {
    if (!beginMutation(node, "加载中…")) return;
    try { await loadReminderData(); } finally { endMutation(node); }
    return;
  }
  if (action === "open-transfer") {
    if (!beginMutation(node, "加载中…")) return;
    try { transferUi ??= await import("./bookmark-ui"); state.modal = "transfer"; renderAdminView(); }
    catch (caught) { notice(messageOf(caught), "error"); }
    finally { endMutation(node); }
    return;
  }
  const id = Number(node.dataset.id);
  if (["open-feedback", "approve-feedback", "ignore-feedback", "read-feedback"].includes(action)) {
    await handleFeedbackAction(node, action, id);
    return;
  }
  if (["toggle-select-visible", "open-batch"].includes(action)) {
    if (action === "open-batch") { if (selectedEntries.size) { state.modal = "batch"; renderAdminView(); } return; }
    const entries = visibleEntries();
    if (allVisibleSelected()) entries.forEach((entry) => selectedEntries.delete(entry.id));
    else {
      const ids = new Set([...selectedEntries, ...entries.map((entry) => entry.id)]);
      if (ids.size > 50) { notice("每次最多选择 50 项，请逐项选择。", "error"); return; }
      entries.forEach((entry) => selectedEntries.add(entry.id));
    }
    renderAdminView();
    app.querySelector<HTMLButtonElement>('[data-action="toggle-select-visible"]')?.focus();
    return;
  }
  if (action === "move-category") {
    await moveGroup(node, id);
    return;
  }
  if (action === "move-entry") {
    await moveItem(node, "entry", id);
    return;
  }
  if (action === "logout") {
    if (!beginMutation(node, "退出中…")) return;
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
      notice("已退出。");
      renderLogin();
    } catch (caught) {
      notice(messageOf(caught), "error");
    } finally {
      endMutation(node);
    }
    return;
  }
  if (action === "toggle-manage") {
    if (!state.isManaging && currentLayout() === "compact") setAppearance(appearance.theme, "cards");
    selectedEntries.clear();
    state.isManaging = !state.isManaging;
    state.modal = null;
    state.editingCategory = null;
    state.editingSubcategory = null;
    state.editingEntry = null;
    state.editingSubscription = null;
    renderAdminView();
    return;
  }
  if (action === "open-subscriptions") {
    state.editingSubscription = null;
    state.modal = "subscriptions";
    renderAdminView();
    return;
  }
  if (action === "open-reminder-hub") {
    state.editingSubscription = null;
    state.modal = "reminder-hub";
    renderAdminView();
    return;
  }
  if (action === "open-reminders") {
    state.modal = "reminders";
    renderAdminView();
    return;
  }
  if (action === "open-reminder-settings") {
    state.modal = "reminder-settings";
    renderAdminView();
    return;
  }
  if (action === "close-modal") {
    closeModal();
    return;
  }
  if (action === "new-category") {
    state.editingCategory = null;
    state.modal = "category";
    renderAdminView();
    return;
  }
  if (action === "edit-category") {
    state.editingCategory = state.navigation?.categories.find((item) => item.id === id) ?? null;
    state.modal = "category";
    renderAdminView();
    return;
  }
  if (action === "new-entry") {
    state.editingEntry = null;
    state.modal = "entry";
    renderAdminView();
    return;
  }
  if (action === "new-subscription") {
    state.editingSubscription = null;
    state.modal = "subscription";
    renderAdminView();
    return;
  }
  if (action === "edit-subscription" || action === "renew-subscription") {
    state.editingSubscription = state.subscriptions.find((item) => item.id === id) ?? null;
    if (!state.editingSubscription) return;
    state.modal = "subscription";
    renderAdminView();
    if (action === "renew-subscription") app.querySelector<HTMLInputElement>('input[name="expiresOn"]')?.focus();
    return;
  }
  if (action === "renew-date") {
    const input = app.querySelector<HTMLInputElement>('input[name="expiresOn"]');
    if (input) {
      if (!input.value || !input.validity.valid) { notice("请先填写有效的到期日期。", "error"); return; }
      input.value = renewalDate(input.value, Number(node.dataset.months));
      input.focus();
    }
    return;
  }
  if (action === "new-subcategory") {
    state.editingSubcategory = null;
    state.modal = "subcategory";
    renderAdminView();
    return;
  }
  if (action === "edit-subcategory") {
    state.editingSubcategory = state.navigation?.subcategories.find((item) => item.id === id) ?? null;
    if (!state.editingSubcategory) return;
    state.modal = "subcategory";
    renderAdminView();
    return;
  }
  if (action === "edit-entry") {
    state.editingEntry = state.navigation?.entries.find((item) => item.id === id) ?? null;
    state.modal = "entry";
    renderAdminView();
    return;
  }
  if (action === "delete-category" && !confirm("删除空分类？分类中的站点必须先移动或删除。")) return;
  if (action === "delete-subcategory" && !confirm("删除此空子分类？")) return;
  if (action === "delete-entry" && !confirm("删除此站点？")) return;
  if (action === "delete-subscription" && !confirm("删除此订阅？")) return;
  if (!["delete-category", "delete-subcategory", "delete-entry", "check-in", "delete-subscription", "toggle-subscription"].includes(action)) return;
  if (!beginMutation(node, "处理中…")) return;
  try {
    if (action === "delete-subcategory") {
      await api(`/api/admin/subcategories/${id}`, { method: "DELETE", body: "{}" });
      state.navigation!.subcategories = state.navigation!.subcategories.filter((subcategory) => subcategory.id !== id);
      state.selectedSubcategory = state.navigation!.subcategories.find((subcategory) => subcategory.categoryId === state.selectedCategory)?.name ?? null;
      renderAdminView();
      notice("空子分类已删除。");
      return;
    } else if (action === "delete-category") {
      await api(`/api/admin/categories/${id}`, { method: "DELETE", body: "{}" });
      state.navigation = { ...state.navigation!, categories: state.navigation!.categories.filter((category) => category.id !== id), subcategories: state.navigation!.subcategories.filter((subcategory) => subcategory.categoryId !== id) };
      subcategorySelections.delete(id);
    } else if (action === "delete-entry") {
      await api(`/api/admin/entries/${id}`, { method: "DELETE", body: "{}" });
      state.navigation = { ...state.navigation!, entries: state.navigation!.entries.filter((entry) => entry.id !== id) };
      selectedEntries.delete(id);
    } else if (action === "check-in") {
      const changes = await api<EntryChanges>(`/api/admin/entries/${id}/check-in`, { method: "POST", body: "{}" });
      state.navigation = mergeEntryChanges(state.navigation!, changes);
    } else {
      const subscription = state.subscriptions.find((item) => item.id === id);
      if (!subscription) return;
      if (action === "delete-subscription") {
        await api(`/api/admin/subscriptions/${id}`, { method: "DELETE", body: "{}" });
      } else {
        await api(`/api/admin/subscriptions/${id}`, {
          method: "PUT",
          body: JSON.stringify({
            name: subscription.name,
            expiresOn: subscription.expiresOn,
            remindBeforeDays: subscription.remindBeforeDays,
            url: subscription.url,
            note: subscription.note,
            isActive: !subscription.isActive,
          }),
        });
      }
    }
    notice(action === "check-in" ? "已记录本次签到。" : action === "delete-subscription" ? "订阅已删除。" : action === "toggle-subscription" ? "订阅状态已更新。" : "已更新。");
    if (["delete-category", "delete-entry", "check-in"].includes(action)) renderAdminView();
    else await renderAdmin();
  } catch (caught) {
    notice(messageOf(caught), "error");
  } finally {
    endMutation(node);
  }
}

document.addEventListener("navigation-layout-change", () => {
  if (location.pathname !== "/admin" || !state.navigation) return;
  if (currentLayout() === "compact") { state.isManaging = false; selectedEntries.clear(); }
  renderAdminView();
});

function boot() {
  if (location.pathname === "/admin") void renderAdmin();
  else void renderPublic();
}

window.setInterval(() => {
  app.querySelectorAll<HTMLElement>("[data-subscription-status]").forEach((element) => {
    const subscription = state.subscriptions.find((item) => item.id === Number(element.dataset.subscriptionStatus));
    if (!subscription) return;
    const status = subscriptionTiming(subscription);
    element.textContent = status.label;
    element.className = `subscription-status is-${status.tone}`;
  });
  app.querySelectorAll<HTMLElement>("[data-check-in-time]").forEach((element) => {
    const next = Number(element.dataset.checkInTime);
    const now = Date.now();
    const button = element.closest(".reminder-item")?.querySelector<HTMLButtonElement>('[data-action="check-in"]');
    if (button) button.hidden = next > now;
    element.textContent = checkInTiming(next, now, element.dataset.checkInMode === "calendar" ? "calendar" : "elapsed");
  });
  refreshReminderButton();
}, 60_000);

boot();
