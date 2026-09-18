import { describe, expect, it } from "vitest";
import { matchingEntries, normalizeNavigationUrl } from "../src/url-matching";
import type { Entry } from "../src/shared";

describe("网址相似性", () => {
  it("统一协议、www、默认端口、末尾斜线、跟踪参数和参数顺序", () => {
    expect(normalizeNavigationUrl("HTTP://WWW.Example.com:80/docs/?utm_source=test&b=2&a=1#chapter")?.page)
      .toBe(normalizeNavigationUrl("https://example.com/docs?a=1&b=2")?.page);
    expect(normalizeNavigationUrl("https://example.com/%7Euser")?.page).toBe("example.com/~user");
  });
  it("保留业务参数、非默认端口、路径大小写、子域名和 hash 路由", () => {
    for (const value of ["https://example.com/docs?id=2", "https://example.com:8443/docs", "https://example.com/Docs", "https://app.example.com/docs", "https://example.com/docs#/other"]) {
      expect(normalizeNavigationUrl(value)?.page).not.toBe(normalizeNavigationUrl("https://example.com/docs")?.page);
    }
    expect(normalizeNavigationUrl("https://example.com/?ref=123")?.page).toContain("ref=123");
    expect(normalizeNavigationUrl("javascript:alert(1)")).toBeNull();
  });
  it("同页面与同站点分别提示，编辑时排除自己", () => {
    const entries = [{ id: 1, url: "https://example.com/docs" }, { id: 2, url: "https://example.com/blog" }] as Entry[];
    expect(matchingEntries("http://www.example.com/docs/", entries).map((match) => match.kind)).toEqual(["page", "site"]);
    expect(matchingEntries("https://example.com/docs", entries, 1).map((match) => match.entry.id)).toEqual([2]);
  });
});
