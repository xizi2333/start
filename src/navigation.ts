import type { Entry, EntryChanges, NavigationPayload, Subcategory } from "./shared";

// null = ungrouped, string = a named subcategory.
export type SubcategoryFilter = string | null;

export function mergeEntryChanges(navigation: NavigationPayload, changes: EntryChanges): NavigationPayload {
  const entries = new Map(navigation.entries.map((entry) => [entry.id, entry]));
  const subcategories = new Map(navigation.subcategories.map((subcategory) => [subcategory.id, subcategory]));
  for (const entry of changes.entries) entries.set(entry.id, entry);
  for (const subcategory of changes.subcategories) subcategories.set(subcategory.id, subcategory);
  const byOrder = (left: Entry | Subcategory, right: Entry | Subcategory) => left.categoryId - right.categoryId || left.sortOrder - right.sortOrder || left.id - right.id;
  return { ...navigation, entries: [...entries.values()].sort(byOrder), subcategories: [...subcategories.values()].sort(byOrder) };
}

export function applyNavigationOrder(navigation: NavigationPayload, kind: "category" | "subcategory" | "entry", ids: number[]): NavigationPayload {
  const positions = new Map(ids.map((id, index) => [id, index + 1]));
  if (kind === "category") return { ...navigation, categories: navigation.categories
    .map((category) => ({ ...category, sortOrder: positions.get(category.id) ?? category.sortOrder }))
    .sort((left, right) => left.sortOrder - right.sortOrder || left.id - right.id) };
  if (kind === "subcategory") return { ...navigation, subcategories: navigation.subcategories
    .map((subcategory) => positions.has(subcategory.id) ? { ...subcategory, sortOrder: positions.get(subcategory.id)! } : subcategory)
    .sort((left, right) => left.categoryId - right.categoryId || left.sortOrder - right.sortOrder || left.id - right.id) };
  return mergeEntryChanges(navigation, { subcategories: [], entries: navigation.entries.filter((entry) => positions.has(entry.id))
    .map((entry) => ({ ...entry, sortOrder: positions.get(entry.id)! })) });
}

export function visibleNavigation(navigation: NavigationPayload, admin: boolean): NavigationPayload {
  if (admin) return navigation;
  const categories = navigation.categories.filter((category) => category.visibility === "public");
  const categoryIds = new Set(categories.map((category) => category.id));
  const entries = navigation.entries.filter((entry) => categoryIds.has(entry.categoryId)
    && entry.visibility === "public" && !!entry.subcategory?.trim());
  return {
    categories,
    entries: entries.map(({ privateNote: _privateNote, ...entry }) => ({ ...entry, note: null })),
    subcategories: navigation.subcategories.filter((subcategory) => categoryIds.has(subcategory.categoryId)
      && entries.some((entry) => entry.categoryId === subcategory.categoryId && entry.subcategory === subcategory.name)),
  };
}

export function matchesSubcategory(entry: Entry, filter: SubcategoryFilter): boolean {
  return filter === null ? !entry.subcategory?.trim() : entry.subcategory === filter;
}

// Replace only visible slots, preserving the order of entries in other groups.
export function mergeVisibleOrder(previous: number[], visible: number[]): number[] {
  const selected = new Set(visible);
  let index = 0;
  return previous.map((id) => selected.has(id) ? visible[index++] : id);
}
