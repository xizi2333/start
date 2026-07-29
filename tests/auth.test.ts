import { describe, expect, it } from "vitest";
import { constantTimeEqual, isSessionActive } from "../src/auth";

describe("管理员认证基础", () => {
  it("恒定时间比较仅接受相同的管理员密码", () => {
    expect(constantTimeEqual("a-long-random-secret", "a-long-random-secret")).toBe(true);
    expect(constantTimeEqual("a-long-random-secret", "a-long-random-secrex")).toBe(false);
  });

  it("过期会话不可用", () => {
    expect(isSessionActive(10_001, 10_000)).toBe(true);
    expect(isSessionActive(10_000, 10_000)).toBe(false);
  });
});
