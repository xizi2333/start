import { describe, expect, it } from "vitest";
import { applyNavigationOrder, matchesSubcategory, mergeEntryChanges, mergeVisibleOrder, visibleNavigation } from "../src/navigation";
import type { Entry, NavigationPayload } from "../src/shared";

const entry = (id: number, categoryId: number, visibility: "public" | "private", subcategory: string | null): Entry => ({
  id, categoryId, visibility, subcategory, title: `站点 ${id}`, url: "https://example.com", icon: "", note: null,
  sortOrder: id, reminderIntervalDays: null, reminderMode: "calendar", nextReminderAt: null, lastCheckedAt: null,
});
const navigation: NavigationPayload = {
  categories: [{ id: 1, name: "公开分类", visibility: "public", sortOrder: 1 }, { id: 2, name: "私密分类", visibility: "private", sortOrder: 2 }],
  subcategories: [{ id: 1, categoryId: 1, name: "工具", sortOrder: 1 }, { id: 2, categoryId: 2, name: "私人", sortOrder: 1 }],
  entries: [entry(1, 1, "public", "工具"), entry(2, 1, "private", "工具"), entry(3, 1, "public", null), entry(4, 2, "public", "私人"), entry(5, 1, "public", " ")],
};

describe("导航筛选与排序", () => {
  it("访客导航和搜索的数据排除私密分类、私密站点和未分组站点", () => {
    const visible = visibleNavigation(navigation, false);
    expect(visible.entries.map((item) => item.id)).toEqual([1]);
    expect(visible.categories.map((item) => item.id)).toEqual([1]);
    expect(visible.subcategories.map((item) => item.id)).toEqual([1]);
    expect(visible.entries.filter((item) => matchesSubcategory(item, "工具"))).toHaveLength(1);
    expect(visible.entries.filter((item) => matchesSubcategory(item, null))).toHaveLength(0);
  });

  it("管理员可按子分类查看私密站点，并独立筛选未分组站点", () => {
    const visible = visibleNavigation(navigation, true);
    expect(visible.entries).toHaveLength(5);
    expect(visible.entries.filter((item) => matchesSubcategory(item, null)).map((item) => item.id)).toEqual([3, 5]);
    expect(visible.entries.filter((item) => matchesSubcategory(item, "工具")).map((item) => item.id)).toEqual([1, 2]);
  });

  it("分组内排序保留其他组的位置", () => {
    expect(mergeVisibleOrder([1, 2, 3, 4, 5], [4, 2])).toEqual([1, 4, 3, 2, 5]);
  });

  it("保存后的站点排序保留其他分类位置和站点属性，不修改旧快照", () => {
    const updated = applyNavigationOrder(navigation, "entry", [5, 3, 2, 1]);
    expect(updated.entries.map((entry) => entry.id)).toEqual([5, 3, 2, 1, 4]);
    expect(updated.entries.find((entry) => entry.id === 1)).toEqual({ ...navigation.entries[0], sortOrder: 4 });
    expect(updated.entries.find((entry) => entry.id === 4)).toBe(navigation.entries[3]);
    expect(navigation.entries[0].sortOrder).toBe(1);
  });

  it("分类排序完成后本地顺序和排序值同步更新", () => {
    const updated = applyNavigationOrder(navigation, "category", [2, 1]);
    expect(updated.categories.map(({ id, sortOrder }) => [id, sortOrder])).toEqual([[2, 1], [1, 2]]);
    expect(updated.entries).toBe(navigation.entries);
    expect(navigation.categories[0].sortOrder).toBe(1);
  });

  it("子分类排序只更新当前分类顺序，保留站点归属和其他分类，不修改旧快照", () => {
    const snapshot = { ...navigation, subcategories: [navigation.subcategories[0],
      { id: 3, categoryId: 1, name: "脚本", sortOrder: 2 }, navigation.subcategories[1]] };
    const updated = applyNavigationOrder(snapshot, "subcategory", [3, 1]);
    expect(updated.subcategories.map(({ id, sortOrder }) => [id, sortOrder])).toEqual([[3, 1], [1, 2], [2, 1]]);
    expect(updated.subcategories[2]).toBe(snapshot.subcategories[2]);
    expect(updated.entries).toBe(snapshot.entries);
    expect(updated.categories).toBe(snapshot.categories);
    expect(snapshot.subcategories.map(({ id, sortOrder }) => [id, sortOrder])).toEqual([[1, 1], [3, 2], [2, 1]]);
  });

  it("合并新增站点及新子分类，不丢失其他站点或修改原快照", () => {
    const added = { ...entry(6, 1, "private", "新组"), privateNote: "私密备注", nextReminderAt: 100 };
    const updated = mergeEntryChanges(navigation, { entries: [added], subcategories: [{ id: 3, categoryId: 1, name: "新组", sortOrder: 2 }] });
    expect(updated.entries.map((item) => item.id)).toEqual([1, 2, 3, 5, 6, 4]);
    expect(updated.entries.find((item) => item.id === 6)).toEqual(added);
    expect(updated.subcategories.map((item) => item.id)).toEqual([1, 3, 2]);
    expect(updated.categories).toBe(navigation.categories);
    expect(navigation.entries).toHaveLength(5);
    expect(navigation.subcategories).toHaveLength(2);
  });

  it("移动后替换原站点并按服务器排序放到目标组末尾，不重复添加", () => {
    const moved = { ...entry(1, 2, "public", "私人"), sortOrder: 10 };
    const updated = mergeEntryChanges(navigation, { entries: [moved], subcategories: [navigation.subcategories[1]] });
    expect(updated.entries.map((item) => item.id)).toEqual([2, 3, 5, 4, 1]);
    expect(updated.entries.filter((item) => item.id === 1)).toEqual([moved]);
    expect(updated.subcategories).toHaveLength(2);
    expect(updated.entries.filter((item) => item.categoryId === 1)).toHaveLength(3);
  });

  it("批量更新可见性及未分组归属，保留其他组和站点顺序", () => {
    const changes = [entry(1, 1, "private", null), entry(2, 1, "public", null)];
    const updated = mergeEntryChanges(navigation, { entries: changes, subcategories: [] });
    expect(updated.entries.filter((item) => item.categoryId === 1).map((item) => item.id)).toEqual([1, 2, 3, 5]);
    expect(updated.entries.find((item) => item.id === 1)).toEqual(changes[0]);
    expect(updated.entries.find((item) => item.id === 2)).toEqual(changes[1]);
    expect(updated.entries.find((item) => item.id === 4)).toBe(navigation.entries[3]);
  });
});
