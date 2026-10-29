import { beforeAll, describe, expect, it } from "vitest";
import { loadPinyinSearch, searchNavigation } from "../src/search";
import type { Entry, NavigationPayload } from "../src/shared";

const entry = (id: number, title: string, categoryId = 1, subcategory: string | null = "视频", visibility: "public" | "private" = "public"): Entry => ({ id, title, categoryId, subcategory, visibility, url: `https://example.com/${id}`, icon: "", note: "学习资料", sortOrder: id, reminderIntervalDays: null, reminderMode: "calendar", nextReminderAt: null, lastCheckedAt: null });
const navigation: NavigationPayload = {
  categories: [{ id: 1, name: "常用", visibility: "public", sortOrder: 1 }, { id: 2, name: "私密分类", visibility: "private", sortOrder: 2 }],
  subcategories: [{ id: 1, categoryId: 1, name: "视频", sortOrder: 1 }],
  entries: [entry(1, "哔哩哔哩"), entry(2, "GitHub 开发"), entry(3, "重庆银行"), entry(4, "吕布"), entry(5, "私密哔哩", 1, "视频", "private"), entry(6, "隐藏哔哩", 2), entry(7, "未分组哔哩", 1, null)],
};

beforeAll(loadPinyinSearch);
describe("站内拼音搜索", () => {
  it("支持全拼、首字母、空格和大小写", () => {
    for (const query of ["bilibili", "BLBL", "bi li bi li", "哔哩"])
      expect(searchNavigation(navigation, false, query).map(({ entry }) => entry.id)).toEqual([1]);
  });
  it("支持多音字、v 输入及中英文混合名称", () => {
    expect(searchNavigation(navigation, false, "chongqing").map(({ entry }) => entry.id)).toEqual([3]);
    expect(searchNavigation(navigation, false, "lvbu").map(({ entry }) => entry.id)).toEqual([4]);
    expect(searchNavigation(navigation, false, "github kaifa").map(({ entry }) => entry.id)).toEqual([2]);
  });
  it("名称之外也可按分类、子分类和网址搜索，旧公开备注不再参与搜索", () => {
    for (const query of ["changyong", "shipin", "example.com"])
      expect(searchNavigation(navigation, false, query)).toHaveLength(4);
    for (const admin of [true, false]) expect(searchNavigation(navigation, admin, "xuexiziliao")).toEqual([]);
    expect(searchNavigation(navigation, false, " ")).toEqual([]);
    expect(searchNavigation(navigation, false, "no-match-xyz")).toEqual([]);
  });
  it("拼音搜索继续遵守公开及未分组限制，管理员可查找全部站点", () => {
    expect(searchNavigation(navigation, false, "bili").map(({ entry }) => entry.id)).toEqual([1]);
    expect(searchNavigation(navigation, true, "bili").map(({ entry }) => entry.id)).toEqual([1, 5, 6, 7]);
  });
  it("管理员和访客都可搜索公开标签及其拼音", () => {
    const data = { ...navigation, entries: [{ ...navigation.entries[0], tags: ["Docker", "每日续期"] }] };
    for (const query of ["docker", "meirixuqi", "mrxq"]) {
      expect(searchNavigation(data, true, query).map(({ entry }) => entry.id)).toEqual([1]);
      expect(searchNavigation(data, false, query).map(({ entry }) => entry.id)).toEqual([1]);
    }
  });
});
