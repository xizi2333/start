import { describe, expect, it } from "vitest";
import { matchesSubcategory, mergeVisibleOrder, visibleNavigation } from "../src/navigation";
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
});
