import { describe, expect, it } from "vitest";
import { backup, exportHtml, planMerge, validateBackup } from "../src/bookmarks";
import type { NavigationPayload } from "../src/shared";

export function fixture(): NavigationPayload {
  return { categories: [{ id: 1, name: "工具", sortOrder: 1, visibility: "public" }], subcategories: [{ id: 1, categoryId: 1, name: "开发", sortOrder: 1 }], entries: [{
    id: 1, categoryId: 1, subcategory: "开发", title: "示例 <&>", url: "https://example.com/docs?a=1&b=2", icon: "⭐", note: "公开备注", privateNote: "secret", visibility: "public", sortOrder: 1,
    reminderIntervalDays: 3, reminderMode: "elapsed", nextReminderAt: 1800000000000, lastCheckedAt: 1700000000000,
  }] };
}

describe("导航备份与书签", () => {
  it("JSON 往返保留私密备注、提醒、排序和空分类", () => {
    const data = fixture(); data.categories.push({ id: 2, name: "空分类", sortOrder: 5, visibility: "private" });
    expect(validateBackup(JSON.parse(JSON.stringify(backup(data))))).toEqual(data);
  });
  it("JSON 保留私密标签，旧版无标签备份仍可读，HTML 不输出标签", () => {
    const data = fixture(); data.entries[0].tags = ["仅自己知道", "Docker"];
    expect(validateBackup(backup(data))).toEqual(data);
    expect(validateBackup(backup(fixture())).entries[0]).not.toHaveProperty("tags");
    for (const includePrivate of [true, false]) expect(exportHtml(data, includePrivate)).not.toContain("仅自己知道");
    data.entries[0].tags = Array.from({ length: 11 }, (_, i) => `标签${i}`);
    expect(() => validateBackup(backup(data))).toThrow();
  });
  it("拒绝错误版本、非法 URL、重复 ID 和悬空分类关系", () => {
    expect(() => validateBackup({ ...backup(fixture()), version: 2 })).toThrow();
    for (const mutate of [
      (n: NavigationPayload) => { n.entries[0].url = "javascript:alert(1)"; },
      (n: NavigationPayload) => { n.entries.push(n.entries[0]); },
      (n: NavigationPayload) => { n.entries[0].categoryId = 9; },
      (n: NavigationPayload) => { n.entries[0].subcategory = "不存在"; },
      (n: NavigationPayload) => { n.entries[0].visibility = "invalid" as never; },
      (n: NavigationPayload) => { n.entries[0].reminderIntervalDays = 5000; },
    ]) { const data = fixture(); mutate(data); expect(() => validateBackup(backup(data))).toThrow(); }
  });
  it("HTML 默认只导出访客可见内容且不包含备注，转义文本", () => {
    const data = fixture();
    data.entries.push({ ...data.entries[0], id: 2, title: "hidden-entry", visibility: "private" }, { ...data.entries[0], id: 3, title: "ungrouped-entry", subcategory: null });
    data.categories.push({ id: 2, name: "hidden-category", visibility: "private", sortOrder: 2 });
    data.entries.push({ ...data.entries[0], id: 4, categoryId: 2, title: "private-parent" });
    const html = exportHtml(data);
    for (const word of ["hidden-entry", "ungrouped-entry", "hidden-category", "private-parent", "secret", "公开备注"]) expect(html).not.toContain(word);
    expect(html).toContain("&lt;&amp;&gt;"); expect(html).toContain("&amp;b=2");
    expect(exportHtml(data, true)).toContain("hidden-entry");
  });
  it("合并去重忽略协议与跟踪参数，保留同站点不同路径", () => {
    const current = fixture(), incoming = fixture();
    incoming.entries[0].url = "http://www.example.com/docs/?b=2&a=1&utm_source=test";
    incoming.entries.push({ ...incoming.entries[0], id: 2, url: "https://example.com/blog" });
    const plan = planMerge(current, incoming, false);
    expect(plan.duplicates).toBe(1); expect(plan.sameSite).toBe(1); expect(plan.added.entries).toHaveLength(1);
    expect(planMerge(current, incoming, true).added.entries).toHaveLength(2);
    expect(current).toEqual(fixture());
  });
  it("私密分类合并到同名公开分类时仍保持导入站点私密", () => {
    const incoming = fixture(); incoming.categories[0].visibility = "private";
    const plan = planMerge(fixture(), incoming, true);
    expect(plan.added.entries[0].visibility).toBe("private");
    expect(plan.result.categories[0].visibility).toBe("public");
    expect(plan.result.entries[0].visibility).toBe("public");
    expect(plan.added.entries[0].privateNote).toBe("secret");
  });
});
