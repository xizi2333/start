import { visibleNavigation } from "./navigation";
import type { Entry, NavigationPayload } from "./shared";

let pinyinMatch: typeof import("pinyin-pro").match | undefined;
let loading: Promise<void> | undefined;

export function loadPinyinSearch(): Promise<void> {
  return loading ??= import("pinyin-pro").then((module) => { pinyinMatch = module.match; }).catch((error) => {
    loading = undefined;
    throw error;
  });
}

export function searchNavigation(navigation: NavigationPayload, admin: boolean, query: string): Array<{ entry: Entry; categoryName: string }> {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  const visible = visibleNavigation(navigation, admin);
  const categories = new Map(visible.categories.map((category) => [category.id, category.name]));
  const matches = (value: string) => value.toLocaleLowerCase().includes(normalized)
    || (!!pinyinMatch && /[a-z]/i.test(normalized) && /\p{Script=Han}/u.test(value)
      && pinyinMatch(value.toLocaleLowerCase(), normalized, { continuous: true, v: true }) !== null);
  return visible.entries.filter((entry) => categories.has(entry.categoryId)
    && [entry.title, entry.url, entry.note ?? "", categories.get(entry.categoryId)!, entry.subcategory ?? "", ...(admin ? entry.tags ?? [] : [])].some(matches))
    .map((entry) => ({ entry, categoryName: categories.get(entry.categoryId)! }));
}
