import { describe, expect, it } from "vitest";
import { textdiskAdmin, textdiskShare, type TextdiskEnv } from "../src/textdisk";

function envFor(content: string | null): TextdiskEnv {
  const db = {
    prepare(query: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...next: unknown[]) {
          values = next;
          return statement;
        },
        async first<T>() {
          if (content !== null && query.includes("SELECT content") && values[0] === "notes/today.txt" && values[1] === "share-token") {
            return { content } as T;
          }
          return null;
        },
      };
      return statement;
    },
  } as unknown as D1Database;
  return { DB: db, ASSETS: {} as Fetcher, ADMIN_PASSWORD: "test", SESSION_TOKEN_PEPPER: "test" };
}

describe("文本云盘", () => {
  it("只允许匹配 Token 的公开文本分享读取", async () => {
    const response = await textdiskShare(new Request("https://nav.example/textdisk/share-token/notes/today.txt"), envFor("hello"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("hello");

    const invalid = await textdiskShare(new Request("https://nav.example/textdisk/wrong-token/notes/today.txt"), envFor(null));
    expect(invalid.status).toBe(403);
  });

  it("管理页面没有 Session 时跳回导航管理页", async () => {
    const response = await textdiskAdmin(new Request("https://nav.example/admin/textdisk/"), envFor(null));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://nav.example/admin?next=%2Fadmin%2Ftextdisk%2F");
  });
});
