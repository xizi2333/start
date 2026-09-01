import { describe, expect, it } from "vitest";
// @ts-ignore Hono JSX test entry is bundled by Vite.
import { createConverterApp } from "../src/sublink/app/createApp.jsx";

const app = createConverterApp({ basePath: "/sublink" });

describe("无状态订阅转换", () => {
  it("提供转换页面和 subconverter 接口", async () => {
    const page = await app.fetch(new Request("https://nav.example/sublink"));
    expect(page.status).toBe(200);
    const pageHtml = await page.text();
    expect(pageHtml).toContain("订阅转换");
    expect(pageHtml).toContain("自定义规则");
    expect(pageHtml).toContain("Docs");
    expect(pageHtml).not.toContain("GitHub");
    expect(pageHtml).not.toContain("toggleDarkMode");
    expect(pageHtml).not.toContain("All rights reserved");
    expect(pageHtml).not.toContain("保存配置");
    expect(pageHtml).not.toContain("生成短链接");
    const scripts: string[] = pageHtml.split("<script>").slice(1);
    const clientScript = scripts
      .map((script: string) => script.split("</script>")[0])
      .find((script: string) => script.includes("window.formData"));
    expect(clientScript).toBeTruthy();
    expect(() => new Function(clientScript!)).not.toThrow();

    const subconverter = await app.fetch(new Request("https://nav.example/sublink/subconverter?selectedRules=minimal"));
    expect(subconverter.status).toBe(200);
    expect(await subconverter.text()).toContain("[custom]");
  });

  it("不再暴露保存配置和短链接接口", async () => {
    const config = await app.fetch(new Request("https://nav.example/sublink/config", { method: "POST" }));
    const shortLink = await app.fetch(new Request("https://nav.example/sublink/shorten-v2"));
    expect(config.status).toBe(404);
    expect(shortLink.status).toBe(404);
  });

  it("可直接将分享链接转换为 Sing-Box 配置", async () => {
    const config = "vless://12345678-1234-1234-1234-123456789abc@example.com:443?security=tls&sni=example.com#Test";
    const response = await app.fetch(new Request(`https://nav.example/sublink/singbox?config=${encodeURIComponent(config)}&selectedRules=minimal`));
    expect(response.status).toBe(200);
    const payload = await response.json() as { outbounds: unknown[] };
    expect(payload.outbounds).toEqual(expect.any(Array));
    expect(JSON.stringify(payload)).toContain("Test");
  });

  it("四种转换格式都能通过无状态路由输出", async () => {
    const config = "vless://12345678-1234-1234-1234-123456789abc@example.com:443?security=tls&sni=example.com#Test";
    for (const format of ["clash", "surge", "xray"]) {
      const response = await app.fetch(new Request(`https://nav.example/sublink/${format}?config=${encodeURIComponent(config)}&selectedRules=minimal`));
      expect(response.status, format).toBe(200);
      expect((await response.text()).length, format).toBeGreaterThan(0);
    }
  });
});
