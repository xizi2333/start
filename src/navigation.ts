import type { Entry, NavigationPayload } from "./shared";

// undefined = all, null = ungrouped, string = a named subcategory.
export type SubcategoryFilter = string | null | undefined;

export function visibleNavigation(navigation: NavigationPayload, admin: boolean): NavigationPayload {
  if (admin) return navigation;
  const categories = navigation.categories.filter((category) => category.visibility === "public");
  const categoryIds = new Set(categories.map((category) => category.id));
  const entries = navigation.entries.filter((entry) => categoryIds.has(entry.categoryId)
    && entry.visibility === "public" && !!entry.subcategory?.trim());
  return {
    categories,
    entries,
    subcategories: navigation.subcategories.filter((subcategory) => categoryIds.has(subcategory.categoryId)
      && entries.some((entry) => entry.categoryId === subcategory.categoryId && entry.subcategory === subcategory.name)),
  };
}

export function matchesSubcategory(entry: Entry, filter: SubcategoryFilter): boolean {
  return filter === undefined || (filter === null ? !entry.subcategory?.trim() : entry.subcategory === filter);
}

// Replace only visible slots, preserving the order of entries in other groups.
export function mergeVisibleOrder(previous: number[], visible: number[]): number[] {
  const selected = new Set(visible);
  let index = 0;
  return previous.map((id) => selected.has(id) ? visible[index++] : id);
}
