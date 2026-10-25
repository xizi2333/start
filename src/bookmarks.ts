import type { Category, Entry, NavigationPayload, Subcategory } from "./shared";
import { normalizeNavigationUrl } from "./url-matching";
import { visibleNavigation } from "./navigation";
import { normalizeTags } from "./tags";

export const TRANSFER_LIMIT = 5 * 1024 * 1024;
export const backup = (navigation: NavigationPayload) => ({ format: "personal-navigation", version: 1, exportedAt: new Date().toISOString(), navigation });
const fail = (): never => { throw new Error("备份格式、字段或分类关系无效，请使用本站导出的 JSON 文件。"); };
const record = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : fail();
const str = (v: unknown, max: number, empty = false): string => typeof v === "string" && v.length <= max && (empty || !!v.trim()) ? v : fail();
const num = (v: unknown, min = 0): number => typeof v === "number" && Number.isSafeInteger(v) && v >= min ? v : fail();
const nullableText = (v: unknown, max: number) => v === null ? null : str(v, max, true);
const visibility = (v: unknown) => v === "public" || v === "private" ? v : fail();
const fold = (v: string) => v.replace(/[A-Z]/g, (c) => c.toLowerCase()); // SQLite NOCASE semantics.

export function validateBackup(value: unknown): NavigationPayload {
  const root = record(value);
  if (root.format !== "personal-navigation" || root.version !== 1) fail();
  const data = record(root.navigation);
  const list = (key: string, max: number) => {
    const items = data[key];
    return Array.isArray(items) && items.length <= max ? items.map(record) : fail();
  };
  const categories: Category[] = list("categories", 1000).map((c) => ({ id: num(c.id, 1), name: str(c.name, 80), sortOrder: num(c.sortOrder), visibility: visibility(c.visibility) }));
  const subcategories: Subcategory[] = list("subcategories", 5000).map((s) => ({ id: num(s.id, 1), categoryId: num(s.categoryId, 1), name: str(s.name, 80), sortOrder: num(s.sortOrder) }));
  const entries: Entry[] = list("entries", 5000).map((e) => {
    const url = str(e.url, 2000);
    if (!normalizeNavigationUrl(url)) fail();
    const interval = e.reminderIntervalDays === null ? null : num(e.reminderIntervalDays, 1);
    if (interval !== null && interval > 3660) fail();
    if (e.reminderMode !== "calendar" && e.reminderMode !== "elapsed") fail();
    const tags = e.tags === undefined ? undefined : normalizeTags(e.tags);
    if (tags === null) fail();
    return { id: num(e.id, 1), categoryId: num(e.categoryId, 1), subcategory: nullableText(e.subcategory, 80), title: str(e.title, 120), url,
      icon: str(e.icon, 2000, true), note: nullableText(e.note, 500), privateNote: nullableText(e.privateNote ?? null, 500),
      ...(tags ? { tags } : {}),
      visibility: visibility(e.visibility), sortOrder: num(e.sortOrder), reminderIntervalDays: interval, reminderMode: e.reminderMode as Entry["reminderMode"],
      nextReminderAt: e.nextReminderAt === null ? null : num(e.nextReminderAt), lastCheckedAt: e.lastCheckedAt === null ? null : num(e.lastCheckedAt) };
  });
  for (const items of [categories, subcategories, entries]) if (new Set(items.map((i) => i.id)).size !== items.length) fail();
  if (new Set(categories.map((c) => fold(c.name))).size !== categories.length) fail();
  if (new Set(subcategories.map((s) => `${s.categoryId}:${fold(s.name)}`)).size !== subcategories.length) fail();
  const ids = new Set(categories.map((c) => c.id));
  const groups = new Set(subcategories.map((s) => `${s.categoryId}:${s.name}`));
  if (subcategories.some((s) => !ids.has(s.categoryId)) || entries.some((e) => !ids.has(e.categoryId)
    || (e.subcategory !== null && !groups.has(`${e.categoryId}:${e.subcategory}`)))) fail();
  return { categories, subcategories, entries };
}

export function planMerge(current: NavigationPayload, incoming: NavigationPayload, keepDuplicates: boolean) {
  const result: NavigationPayload = structuredClone(current);
  const added: NavigationPayload = { categories: [], subcategories: [], entries: [] };
  const nextId = (items: { id: number }[]) => Math.max(0, ...items.map((i) => i.id)) + 1;
  let categoryId = nextId(result.categories), subId = nextId(result.subcategories), entryId = nextId(result.entries);
  let categoryOrder = Math.max(0, ...result.categories.map((c) => c.sortOrder));
  const categoryNames = new Map(result.categories.map((c) => [fold(c.name), c]));
  const subNames = new Map(result.subcategories.map((s) => [`${s.categoryId}:${fold(s.name)}`, s]));
  const sourceCategories = new Map(incoming.categories.map((c) => [c.id, c]));
  const subOrders = new Map<number, number>(), entryOrders = new Map<number, number>();
  for (const s of result.subcategories) subOrders.set(s.categoryId, Math.max(subOrders.get(s.categoryId) ?? 0, s.sortOrder));
  for (const e of result.entries) entryOrders.set(e.categoryId, Math.max(entryOrders.get(e.categoryId) ?? 0, e.sortOrder));
  const nextOrder = (orders: Map<number, number>, id: number) => { const next = (orders.get(id) ?? 0) + 1; orders.set(id, next); return next; };
  const mapping = new Map<number, Category>();
  for (const source of [...incoming.categories].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)) {
    let target = categoryNames.get(fold(source.name));
    if (!target) {
      target = { ...source, id: categoryId++, sortOrder: ++categoryOrder };
      result.categories.push(target); added.categories.push(target);
      categoryNames.set(fold(target.name), target);
    }
    mapping.set(source.id, target);
  }
  const subMapping = new Map<string, string>();
  for (const source of [...incoming.subcategories].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)) {
    const id = mapping.get(source.categoryId)!.id;
    let target = subNames.get(`${id}:${fold(source.name)}`);
    if (!target) {
      target = { ...source, id: subId++, categoryId: id, sortOrder: nextOrder(subOrders, id) };
      result.subcategories.push(target); added.subcategories.push(target);
      subNames.set(`${id}:${fold(target.name)}`, target);
    }
    subMapping.set(`${source.categoryId}:${source.name}`, target.name);
  }
  const pages = new Set(result.entries.map((e) => normalizeNavigationUrl(e.url)!.page));
  const sites = new Set(result.entries.map((e) => normalizeNavigationUrl(e.url)!.site));
  let duplicates = 0, sameSite = 0;
  for (const source of [...incoming.entries].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)) {
    const key = normalizeNavigationUrl(source.url)!;
    if (pages.has(key.page)) { duplicates++; if (!keepDuplicates) continue; }
    else if (sites.has(key.site)) sameSite++;
    const category = mapping.get(source.categoryId)!;
    const sourceCategory = sourceCategories.get(source.categoryId)!;
    const entry: Entry = { ...source, id: entryId++, categoryId: category.id,
      subcategory: source.subcategory === null ? null : subMapping.get(`${source.categoryId}:${source.subcategory}`)!,
      visibility: sourceCategory.visibility === "private" ? "private" : source.visibility,
      sortOrder: nextOrder(entryOrders, category.id) };
    result.entries.push(entry); added.entries.push(entry); pages.add(key.page); sites.add(key.site);
  }
  return { added, result, duplicates, sameSite };
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function exportHtml(data: NavigationPayload, includePrivate = false): string {
  const nav = includePrivate ? data : visibleNavigation(data, false);
  const order = <T extends { sortOrder: number; id: number }>(items: T[]) => [...items].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const links = (entries: Entry[]) => order(entries).map((e) => `<DT><A HREF="${escapeHtml(e.url)}">${escapeHtml(e.title)}</A>`).join("\n");
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n' + order(nav.categories).map((c) => {
    const entries = nav.entries.filter((e) => e.categoryId === c.id);
    return `<DT><H3>${escapeHtml(c.name)}</H3>\n<DL><p>\n${links(entries.filter((e) => !e.subcategory))}\n` + order(nav.subcategories.filter((s) => s.categoryId === c.id)).map((s) => `<DT><H3>${escapeHtml(s.name)}</H3>\n<DL><p>\n${links(entries.filter((e) => e.subcategory === s.name))}\n</DL><p>`).join("\n") + "\n</DL><p>";
  }).join("\n") + "\n</DL><p>";
}

// Walk only bookmark elements in an inert document; never attach imported markup to the page.
export function importHtml(html: string): { navigation: NavigationPayload; invalid: number; flattened: number } {
  const template = document.createElement("template");
  template.innerHTML = html;
  if (!template.content.querySelector("dl")) throw new Error("请选择浏览器导出的书签 HTML 文件。");
  const navigation: NavigationPayload = { categories: [], subcategories: [], entries: [] };
  let invalid = 0, flattened = 0;
  const paths: string[] = [];
  const levels: boolean[] = [];
  let pending: string | null = null;
  const walk = (element: Element) => {
    const tag = element.tagName;
    if (tag === "H3") { pending = element.textContent?.trim() || "未命名"; return; }
    if (tag === "DL") { const nested = pending !== null; levels.push(nested); if (nested) paths.push(pending!); pending = null; }
    if (tag === "A") {
      const url = element.getAttribute("href") ?? "";
      const name = paths[0] ?? "导入书签";
      const sub = paths.length > 1 ? paths.slice(1).join(" / ") : null;
      const title = element.textContent?.trim() || url;
      if (!normalizeNavigationUrl(url) || url.length > 2000 || title.length > 120 || name.length > 80 || (sub && sub.length > 80)) invalid++;
      else {
        let category = navigation.categories.find((c) => fold(c.name) === fold(name));
        if (!category) { category = { id: navigation.categories.length + 1, name, visibility: "private", sortOrder: navigation.categories.length + 1 }; navigation.categories.push(category); }
        let subcategory = sub === null ? null : navigation.subcategories.find((s) => s.categoryId === category.id && fold(s.name) === fold(sub));
        if (sub && !subcategory) { subcategory = { id: navigation.subcategories.length + 1, categoryId: category.id, name: sub, sortOrder: navigation.subcategories.length + 1 }; navigation.subcategories.push(subcategory); }
        if (paths.length > 2) flattened++;
        navigation.entries.push({ id: navigation.entries.length + 1, categoryId: category.id, subcategory: subcategory?.name ?? null, title, url, icon: "", note: null, privateNote: null, visibility: "private", sortOrder: navigation.entries.length + 1, reminderIntervalDays: null, reminderMode: "calendar", nextReminderAt: null, lastCheckedAt: null });
      }
      return;
    }
    if (!["SCRIPT", "STYLE", "IFRAME", "OBJECT", "TEMPLATE"].includes(tag)) for (const child of element.children) walk(child);
    if (tag === "DL" && levels.pop()) paths.pop();
  };
  for (const child of template.content.children) walk(child);
  if (!navigation.entries.length) throw new Error("文件中没有可导入的 HTTP/HTTPS 书签。");
  validateBackup(backup(navigation));
  return { navigation, invalid, flattened };
}
