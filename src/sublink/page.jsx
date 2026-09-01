/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { APP_NAME, APP_SUBTITLE } from "./constants.js";

const styles = `
  :root { color-scheme: light; font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f4f7fb; color: #23324d; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; background: linear-gradient(135deg, #f4f7fb, #eef3ff); }
  a { color: #2e67d1; text-decoration: none; }
  .shell { width: min(900px, calc(100% - 32px)); margin: 0 auto; padding: 48px 0 64px; }
  .topbar { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 28px; }
  .brand { font-size: 20px; font-weight: 750; color: #20304c; }
  .back { padding: 9px 14px; border: 1px solid #cbd8ee; border-radius: 10px; background: #fff; }
  .hero { margin-bottom: 22px; }
  h1 { margin: 0 0 8px; font-size: clamp(28px, 5vw, 42px); letter-spacing: -0.03em; }
  .subtitle { margin: 0; color: #667895; }
  .card { padding: 24px; border: 1px solid #d9e3f2; border-radius: 18px; background: rgba(255,255,255,.92); box-shadow: 0 16px 36px rgba(52, 79, 125, .10); }
  label { display: block; margin-bottom: 8px; font-weight: 650; }
  textarea, select, input { width: 100%; border: 1px solid #cbd8ee; border-radius: 10px; background: #fff; color: #23324d; font: inherit; }
  textarea { min-height: 160px; padding: 13px 14px; resize: vertical; }
  select, input { padding: 11px 12px; }
  textarea:focus, select:focus, input:focus { outline: 3px solid rgba(65, 116, 225, .18); border-color: #3d74dc; }
  .options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-top: 18px; }
  .check { display: flex; align-items: center; gap: 8px; padding: 11px 12px; border: 1px solid #d9e3f2; border-radius: 10px; color: #526887; font-weight: 500; }
  .check input { width: auto; }
  button { border: 0; border-radius: 10px; font: inherit; font-weight: 700; cursor: pointer; }
  .primary { width: 100%; margin-top: 20px; padding: 13px 16px; background: #3671dc; color: #fff; box-shadow: 0 8px 18px rgba(54, 113, 220, .25); }
  .primary:hover { background: #2d61c1; }
  .hint { margin: 12px 0 0; color: #7b8da9; font-size: 13px; }
  .results { margin-top: 22px; }
  .results[hidden] { display: none; }
  .result { display: grid; grid-template-columns: 92px 1fr auto; gap: 10px; align-items: center; margin-top: 10px; }
  .result strong { color: #425575; }
  .result input { min-width: 0; font-size: 13px; color: #536987; }
  .copy { padding: 11px 13px; border: 1px solid #cbd8ee; background: #f7faff; color: #2e67d1; }
  .copy:hover { background: #eaf1ff; }
  @media (max-width: 680px) {
    .shell { width: min(100% - 22px, 900px); padding-top: 28px; }
    .card { padding: 17px; }
    .options { grid-template-columns: 1fr; }
    .result { grid-template-columns: 1fr auto; }
    .result strong { grid-column: 1 / -1; }
  }
`;

function clientScript(basePath) {
  return `
    const basePath = ${JSON.stringify(basePath)};
    const form = document.querySelector("#converter-form");
    const input = document.querySelector("#source-input");
    const results = document.querySelector("#results");
    const resultList = document.querySelector("#result-list");
    const formats = [
      ["Sing-Box", "singbox"],
      ["Clash", "clash"],
      ["Xray/V2Ray", "xray"],
      ["Surge", "surge"]
    ];

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const source = input.value.trim();
      if (!source) return;

      const params = new URLSearchParams({
        config: source,
        selectedRules: document.querySelector("#rule-preset").value
      });
      if (document.querySelector("#group-by-country").checked) params.set("group_by_country", "true");
      if (!document.querySelector("#include-auto-select").checked) params.set("include_auto_select", "false");

      resultList.replaceChildren();
      for (const [label, format] of formats) {
        const row = document.createElement("div");
        row.className = "result";
        const title = document.createElement("strong");
        title.textContent = label;
        const url = document.createElement("input");
        url.readOnly = true;
        url.value = window.location.origin + basePath + "/" + format + "?" + params.toString();
        const copy = document.createElement("button");
        copy.type = "button";
        copy.className = "copy";
        copy.textContent = "复制";
        copy.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(url.value);
            copy.textContent = "已复制";
            setTimeout(() => copy.textContent = "复制", 1400);
          } catch {
            url.select();
            document.execCommand("copy");
          }
        });
        row.append(title, url, copy);
        resultList.append(row);
      }
      results.hidden = false;
      results.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  `;
}

export function ConverterPage({ basePath }) {
  return (
    <html lang="zh-CN">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>{APP_NAME}</title>
        <meta name="description" content={APP_SUBTITLE} />
        <style dangerouslySetInnerHTML={{ __html: styles }} />
      </head>
      <body>
        <main class="shell">
          <div class="topbar">
            <a class="brand" href={basePath}>{APP_NAME}</a>
            <a class="back" href="/">返回导航</a>
          </div>
          <section class="hero">
            <h1>{APP_NAME}</h1>
            <p class="subtitle">{APP_SUBTITLE}，不保存输入内容，不生成短链接。</p>
          </section>
          <section class="card">
            <form id="converter-form">
              <label for="source-input">输入订阅或分享链接</label>
              <textarea id="source-input" required placeholder="每行一个链接，也支持 Base64、Clash YAML、Sing-Box JSON 或 Surge 配置。" />
              <div class="options">
                <label>
                  规则预设
                  <select id="rule-preset">
                    <option value="minimal">精简</option>
                    <option value="balanced" selected="selected">均衡</option>
                    <option value="comprehensive">完整</option>
                  </select>
                </label>
                <label class="check"><input id="group-by-country" type="checkbox" /> 按国家分组</label>
                <label class="check"><input id="include-auto-select" type="checkbox" checked="checked" /> 包含自动选择</label>
              </div>
              <button class="primary" type="submit">生成转换链接</button>
              <p class="hint">转换链接包含输入内容，请仅分享给可信对象。</p>
            </form>
          </section>
          <section id="results" class="card results" hidden="hidden">
            <h2>转换链接</h2>
            <div id="result-list" />
          </section>
        </main>
        <script dangerouslySetInnerHTML={{ __html: clientScript(basePath) }} />
      </body>
    </html>
  );
}
