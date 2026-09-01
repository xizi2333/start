/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { APP_NAME, APP_SUBTITLE } from "./constants.js";
import { PREDEFINED_RULE_SETS, UNIFIED_RULES } from "./config/index.js";
import { translations } from "./i18n/index.js";

const ruleLabels = translations["zh-CN"].outboundNames;
const customFields = [
  ["name", "出站名称*", "例如：我的规则"],
  ["domain_suffix", "域名后缀", "用逗号分隔，例如：example.com"],
  ["domain_keyword", "域名关键词", "用逗号分隔"],
  ["src_ip_cidr", "来源 IP CIDR", "用逗号分隔，例如：192.168.1.0/24"],
  ["ip_cidr", "IP CIDR", "用逗号分隔"],
  ["protocol", "协议类型", "用逗号分隔，例如：http,ssh,dns"],
  ["site", "Geo-Site 规则集", "例如：google,anthropic"],
  ["ip", "Geo-IP 规则集", "例如：private,cn"]
];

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
  .primary { width: 100%; margin-top: 0; padding: 13px 16px; background: #3671dc; color: #fff; box-shadow: 0 8px 18px rgba(54, 113, 220, .25); }
  .primary:hover { background: #2d61c1; }
  .hint { margin: 12px 0 0; color: #7b8da9; font-size: 13px; }
  .results { margin-top: 22px; }
  .results[hidden] { display: none; }
  .result { display: grid; grid-template-columns: 92px 1fr auto; gap: 10px; align-items: center; margin-top: 10px; }
  .result strong { color: #425575; }
  .result input { min-width: 0; font-size: 13px; color: #536987; }
  .copy { padding: 11px 13px; border: 1px solid #cbd8ee; background: #f7faff; color: #2e67d1; }
  .copy:hover { background: #eaf1ff; }
  .stack { display: grid; gap: 16px; }
  .section-heading, .input-heading, .rule-card-head { display: flex; justify-content: space-between; align-items: center; gap: 14px; }
  .section-heading { margin-bottom: 16px; }
  .section-heading h2 { flex-shrink: 0; white-space: nowrap; }
  .section-heading select { width: auto; flex: 1; min-width: 0; }
  .input-heading { margin-bottom: 8px; }
  .inline-actions, .button-row, .mode-switch { display: flex; flex-wrap: wrap; gap: 8px; }
  .small-button, .secondary, .mode-button { padding: 8px 11px; border: 1px solid #cbd8ee; border-radius: 9px; background: #f7faff; color: #2e67d1; font-weight: 650; }
  .small-button:hover, .secondary:hover, .mode-button:hover { background: #eaf1ff; }
  .card.advanced { width: 100%; padding: 0; overflow: hidden; }
  .advanced-summary { display: flex; justify-content: space-between; align-items: center; padding: 18px 22px; list-style: none; cursor: pointer; font-size: 18px; font-weight: 750; }
  .advanced-summary::-webkit-details-marker { display: none; }
  .advanced-summary::after { content: "⌄"; color: #6e80a0; font-size: 22px; transition: transform .2s ease; }
  .advanced[open] .advanced-summary::after { transform: rotate(180deg); }
  .advanced-body { display: grid; gap: 16px; }
  .rule-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .rule-option, .toggle-row { display: flex; align-items: center; gap: 9px; min-height: 46px; padding: 10px 12px; border: 1px solid #d9e3f2; border-radius: 10px; color: #425575; }
  .rule-option:hover, .toggle-row:hover { border-color: #a8c2f2; background: #f7faff; }
  .rule-option input, .toggle-row input { width: 17px; height: 17px; accent-color: #3671dc; }
  .rule-option span { font-size: 14px; }
  .helper { margin: -5px 0 0; color: #7b8da9; font-size: 13px; }
  .mode-switch { padding: 4px; border-radius: 10px; background: #f0f4fb; }
  .mode-button { border-color: transparent; background: transparent; color: #6b7c99; }
  .mode-button.is-active { background: #fff; color: #2e67d1; box-shadow: 0 2px 8px rgba(52, 79, 125, .12); }
  .custom-list { display: grid; gap: 12px; }
  .custom-rules-section .section-heading { margin-bottom: 8px; }
  .custom-rules-section .helper { margin-top: 0; transform: translateY(-6px); }
  .custom-rule { padding: 16px; border: 1px solid #d9e3f2; border-radius: 14px; background: #f9fbff; }
  .rule-card-head { padding-bottom: 12px; margin-bottom: 14px; border-bottom: 1px solid #e1e8f4; }
  .rule-card-head strong { color: #304463; }
  .danger-button { padding: 7px 10px; border: 1px solid #f3c6cf; border-radius: 8px; background: #fff5f6; color: #d64254; font-weight: 650; }
  .custom-field-grid, .two-column, .toggle-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .field.full { grid-column: 1 / -1; }
  .field label, .field > span { display: block; margin-bottom: 6px; font-size: 13px; color: #526887; font-weight: 650; }
  .empty { padding: 22px; border: 1px dashed #cbd8ee; border-radius: 12px; text-align: center; color: #7b8da9; }
  .json-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 10px; }
  .status { font-size: 13px; color: #2e8b68; }
  .status.error, .form-error { color: #c43d52; }
  .toggle-row { justify-content: space-between; }
  .toggle-copy { display: grid; gap: 3px; }
  .toggle-copy small { color: #7b8da9; font-weight: 400; }
  .subconverter-line { display: grid; grid-template-columns: 1fr auto; gap: 10px; align-items: center; }
  .subconverter-line input { min-width: 0; font-size: 13px; color: #536987; }
  .actions-gap, .gap-top { margin-top: 12px; }
  .form-error { margin: 0; font-size: 13px; }
  .stack > .card { width: 100%; }
  .action-row { display: grid; gap: 16px; margin-top: 20px; }
  [hidden] { display: none !important; }
  .code-area { min-height: 220px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
  @media (max-width: 680px) {
    .shell { width: min(100% - 22px, 900px); padding-top: 28px; }
    .card { padding: 17px; }
    .options, .rule-grid, .custom-field-grid, .two-column, .toggle-grid { grid-template-columns: 1fr; }
    .field.full { grid-column: auto; }
    .section-heading, .input-heading { align-items: flex-start; flex-direction: column; }
    .section-heading select { width: 100%; }
    .subconverter-line { grid-template-columns: 1fr; }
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
    const presetRules = ${JSON.stringify(PREDEFINED_RULE_SETS)};
    const customFields = ${JSON.stringify(customFields)};
    const customState = { rules: [], mode: "form", selectedRules: [...presetRules.balanced] };
    const $ = (selector) => document.querySelector(selector);

    function normalizeRule(rule = {}) {
      return Object.fromEntries(customFields.map(([key]) => [
        key,
        key === "name" && rule.name == null && rule.outbound != null
          ? String(rule.outbound)
          : Array.isArray(rule[key]) ? rule[key].join(",") : rule[key] == null ? "" : String(rule[key])
      ]));
    }

    function saveSettings() {
      const settings = {
        source: input.value,
        preset: $("#rule-preset").value,
        selectedRules: Array.from(document.querySelectorAll("input[data-rule]:checked")).map((item) => item.value),
        customRules: customState.rules,
        groupByCountry: $("#group-by-country").checked,
        includeAutoSelect: $("#include-auto-select").checked,
        enableClashUI: $("#enable-clash-ui").checked,
        externalController: $("#external-controller").value,
        externalUiDownloadUrl: $("#external-ui-download-url").value,
        userAgent: $("#user-agent").value,
        advancedOpen: $("#advanced-options").open
      };
      try { localStorage.setItem("sublink-stateless-settings", JSON.stringify(settings)); } catch {}
    }

    function renderRuleChecks() {
      document.querySelectorAll("input[data-rule]").forEach((checkbox) => {
        checkbox.checked = customState.selectedRules.includes(checkbox.value);
      });
    }

    function syncCustomJson() {
      if (customState.mode === "form") $("#custom-rules-json").value = JSON.stringify(customState.rules, null, 2);
    }

    function renderCustomRules() {
      const list = $("#custom-rule-list");
      list.replaceChildren();
      if (customState.rules.length === 0) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "暂无自定义规则，点击下方按钮添加。";
        list.append(empty);
      }
      customState.rules.forEach((rule, index) => {
        const card = document.createElement("div");
        card.className = "custom-rule";
        const head = document.createElement("div");
        head.className = "rule-card-head";
        const title = document.createElement("strong");
        title.textContent = "自定义规则 " + (index + 1);
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "danger-button";
        remove.textContent = "删除";
        remove.addEventListener("click", () => {
          customState.rules.splice(index, 1);
          renderCustomRules();
          saveSettings();
          updateSubconverterUrl();
        });
        head.append(title, remove);
        const grid = document.createElement("div");
        grid.className = "custom-field-grid";
        customFields.forEach(([key, labelText, placeholder]) => {
          const wrapper = document.createElement("label");
          wrapper.className = key === "name" ? "field full" : "field";
          const label = document.createElement("span");
          label.textContent = labelText;
          const field = document.createElement("input");
          field.type = "text";
          field.value = rule[key] || "";
          field.placeholder = placeholder;
          field.addEventListener("input", () => {
            rule[key] = field.value;
            syncCustomJson();
            saveSettings();
            updateSubconverterUrl();
          });
          wrapper.append(label, field);
          grid.append(wrapper);
        });
        card.append(head, grid);
        list.append(card);
      });
      $("#clear-custom-rules").hidden = customState.rules.length === 0;
      syncCustomJson();
    }

    function setCustomMode(mode) {
      customState.mode = mode;
      $("#custom-form-view").hidden = mode !== "form";
      $("#custom-json-view").hidden = mode !== "json";
      document.querySelectorAll("[data-custom-mode]").forEach((button) => button.classList.toggle("is-active", button.dataset.customMode === mode));
      if (mode === "json") syncCustomJson();
    }

    function parseCustomJson() {
      const parsed = JSON.parse($("#custom-rules-json").value.trim() || "[]");
      if (!Array.isArray(parsed)) throw new Error("自定义规则必须是数组格式");
      if (parsed.some((rule) => !rule || typeof rule !== "object" || Array.isArray(rule))) throw new Error("每条自定义规则必须是对象");
      customState.rules = parsed.map(normalizeRule);
      renderCustomRules();
      $("#json-status").className = "status";
      $("#json-status").textContent = "JSON 有效";
      saveSettings();
    }

    function getCustomRules() {
      if (customState.mode === "json") parseCustomJson();
      const rules = customState.rules.filter((rule) => Object.values(rule).some((value) => String(value || "").trim()));
      if (rules.some((rule) => !rule.name.trim())) throw new Error("自定义规则的出站名称不能为空");
      return rules;
    }

    function buildRuleParams(customRules) {
      const params = new URLSearchParams();
      const selected = $("#rule-preset").value;
      params.set("selectedRules", selected === "custom" ? JSON.stringify(Array.from(document.querySelectorAll("input[data-rule]:checked")).map((item) => item.value)) : selected);
      if (customRules.length) params.set("customRules", JSON.stringify(customRules));
      if ($("#group-by-country").checked) params.set("group_by_country", "true");
      if (!$("#include-auto-select").checked) params.set("include_auto_select", "false");
      return params;
    }

    function updateSubconverterUrl() {
      let customRules = customState.rules;
      try { customRules = getCustomRules(); } catch {}
      $("#subconverter-url").value = window.location.origin + basePath + "/subconverter?" + buildRuleParams(customRules).toString();
    }

    function buildConversionParams(customRules) {
      const params = buildRuleParams(customRules);
      params.set("config", input.value.trim());
      const userAgent = $("#user-agent").value.trim();
      const controller = $("#external-controller").value.trim();
      const uiUrl = $("#external-ui-download-url").value.trim();
      if (userAgent) params.set("ua", userAgent);
      if ($("#enable-clash-ui").checked) params.set("enable_clash_ui", "true");
      if (controller) params.set("external_controller", controller);
      if (uiUrl) params.set("external_ui_download_url", uiUrl);
      return params;
    }

    async function copyText(value, button) {
      try { await navigator.clipboard.writeText(value); } catch {
        const helper = document.createElement("textarea");
        helper.value = value;
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.append(helper);
        helper.select();
        document.execCommand("copy");
        helper.remove();
      }
      const original = button.textContent;
      button.textContent = "已复制";
      setTimeout(() => button.textContent = original, 1400);
    }

    function restoreSettings() {
      try {
        const saved = JSON.parse(localStorage.getItem("sublink-stateless-settings") || "null");
        if (saved && typeof saved === "object") {
          if (typeof saved.source === "string") input.value = saved.source;
          if (presetRules[saved.preset] || saved.preset === "custom") $("#rule-preset").value = saved.preset;
          if (Array.isArray(saved.selectedRules)) customState.selectedRules = saved.selectedRules;
          if (Array.isArray(saved.customRules)) customState.rules = saved.customRules.map(normalizeRule);
          $("#group-by-country").checked = saved.groupByCountry === true;
          $("#include-auto-select").checked = saved.includeAutoSelect !== false;
          $("#enable-clash-ui").checked = saved.enableClashUI === true;
          $("#external-controller").value = saved.externalController || "";
          $("#external-ui-download-url").value = saved.externalUiDownloadUrl || "";
          $("#user-agent").value = saved.userAgent || "";
          $("#advanced-options").open = saved.advancedOpen !== false;
        }
      } catch {}

      const params = new URLSearchParams(window.location.search);
      if (params.has("config")) input.value = params.get("config") || "";
      const selectedRules = params.get("selectedRules");
      if (selectedRules) {
        if (presetRules[selectedRules]) {
          $("#rule-preset").value = selectedRules;
          customState.selectedRules = [...presetRules[selectedRules]];
        } else {
          try {
            const parsed = JSON.parse(selectedRules);
            if (Array.isArray(parsed)) {
              $("#rule-preset").value = "custom";
              customState.selectedRules = parsed.filter((item) => typeof item === "string");
            }
          } catch {}
        }
      }
      const rawCustomRules = params.get("customRules");
      if (rawCustomRules) {
        try {
          const parsed = JSON.parse(rawCustomRules);
          if (Array.isArray(parsed)) customState.rules = parsed.map(normalizeRule);
        } catch {}
      }
      if (params.has("group_by_country")) $("#group-by-country").checked = params.get("group_by_country") === "true";
      if (params.has("include_auto_select")) $("#include-auto-select").checked = params.get("include_auto_select") !== "false";
      if (params.has("enable_clash_ui")) $("#enable-clash-ui").checked = params.get("enable_clash_ui") === "true";
      if (params.has("external_controller")) $("#external-controller").value = params.get("external_controller") || "";
      if (params.has("external_ui_download_url")) $("#external-ui-download-url").value = params.get("external_ui_download_url") || "";
      if (params.has("ua")) $("#user-agent").value = params.get("ua") || "";
    }

    function refreshClashApiFields() {
      $("#clash-api-fields").hidden = !$("#enable-clash-ui").checked;
    }

    restoreSettings();
    renderRuleChecks();
    renderCustomRules();
    refreshClashApiFields();
    updateSubconverterUrl();

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const source = input.value.trim();
      if (!source) return;

      const selectedPreset = $("#rule-preset").value;
      customState.selectedRules = Array.from(document.querySelectorAll("input[data-rule]:checked")).map((item) => item.value);
      let customRules;
      try {
        customRules = getCustomRules();
      } catch (error) {
        $("#form-error").textContent = error.message || "自定义规则格式错误";
        $("#form-error").hidden = false;
        return;
      }

      const params = new URLSearchParams({
        config: source,
        selectedRules: selectedPreset === "custom" ? JSON.stringify(customState.selectedRules) : selectedPreset
      });
      if (customRules.length) params.set("customRules", JSON.stringify(customRules));
      if ($("#group-by-country").checked) params.set("group_by_country", "true");
      if (!$("#include-auto-select").checked) params.set("include_auto_select", "false");
      if ($("#enable-clash-ui").checked) params.set("enable_clash_ui", "true");
      if ($("#external-controller").value.trim()) params.set("external_controller", $("#external-controller").value.trim());
      if ($("#external-ui-download-url").value.trim()) params.set("external_ui_download_url", $("#external-ui-download-url").value.trim());
      if ($("#user-agent").value.trim()) params.set("ua", $("#user-agent").value.trim());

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
      saveSettings();
    });

    $("#rule-preset").addEventListener("change", () => {
      const value = $("#rule-preset").value;
      customState.selectedRules = value === "custom" ? Array.from(document.querySelectorAll("input[data-rule]:checked")).map((item) => item.value) : [...presetRules[value]];
      renderRuleChecks();
      saveSettings();
      updateSubconverterUrl();
    });
    document.querySelectorAll("input[data-rule]").forEach((checkbox) => checkbox.addEventListener("change", () => {
      $("#rule-preset").value = "custom";
      customState.selectedRules = Array.from(document.querySelectorAll("input[data-rule]:checked")).map((item) => item.value);
      saveSettings();
      updateSubconverterUrl();
    }));
    $("#advanced-options").addEventListener("toggle", saveSettings);
    $("#group-by-country").addEventListener("change", () => { saveSettings(); updateSubconverterUrl(); });
    $("#include-auto-select").addEventListener("change", () => { saveSettings(); updateSubconverterUrl(); });
    $("#enable-clash-ui").addEventListener("change", () => { refreshClashApiFields(); saveSettings(); });
    $("#external-controller").addEventListener("input", saveSettings);
    $("#external-ui-download-url").addEventListener("input", saveSettings);
    $("#user-agent").addEventListener("input", saveSettings);
    document.querySelectorAll("[data-custom-mode]").forEach((button) => button.addEventListener("click", () => setCustomMode(button.dataset.customMode)));
    $("#add-custom-rule").addEventListener("click", () => {
      customState.rules.push(Object.fromEntries(customFields.map(([key]) => [key, ""])));
      setCustomMode("form");
      renderCustomRules();
      saveSettings();
    });
    $("#clear-custom-rules").addEventListener("click", () => {
      if (!confirm("确定要清空所有自定义规则吗？")) return;
      customState.rules = [];
      renderCustomRules();
      saveSettings();
      updateSubconverterUrl();
    });
    $("#validate-json").addEventListener("click", () => {
      try { parseCustomJson(); } catch (error) {
        $("#json-status").className = "status error";
        $("#json-status").textContent = error.message || "JSON 格式错误";
      }
    });
    $("#paste-source").addEventListener("click", async () => {
      try { input.value = await navigator.clipboard.readText(); saveSettings(); } catch {}
    });
    $("#clear-source").addEventListener("click", () => { input.value = ""; saveSettings(); });
    $("#copy-subconverter").addEventListener("click", () => copyText($("#subconverter-url").value, $("#copy-subconverter")));
    $("#clear-all").addEventListener("click", () => {
      if (!confirm("确定要清除当前输入和生成结果吗？")) return;
      input.value = "";
      results.hidden = true;
      resultList.replaceChildren();
      $("#form-error").hidden = true;
      saveSettings();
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
            <p class="subtitle">{APP_SUBTITLE}，不保存到服务器。</p>
          </section>
          <form id="converter-form" class="stack">
            <section class="card">
              <div class="input-heading">
                <label for="source-input">输入订阅或分享链接</label>
                <div class="inline-actions">
                  <button id="paste-source" class="small-button" type="button">粘贴</button>
                  <button id="clear-source" class="small-button" type="button">清除</button>
                </div>
              </div>
              <textarea id="source-input" required placeholder="每行一个链接，也支持 Base64、Clash YAML、Sing-Box JSON 或 Surge 配置。" />
            </section>
              <details id="advanced-options" class="card advanced" open="open">
                <summary class="advanced-summary">高级选项</summary>
                <div class="advanced-body">
                  <section class="card">
                    <div class="section-heading">
                      <h2>规则选择</h2>
                      <select id="rule-preset" aria-label="规则预设">
                        <option value="custom">自定义</option>
                        <option value="minimal">最小化</option>
                        <option value="balanced" selected="selected">均衡</option>
                        <option value="comprehensive">全面</option>
                      </select>
                    </div>
                    <div class="rule-grid">
                      {UNIFIED_RULES.map((rule) => (
                        <label class="rule-option">
                          <input type="checkbox" value={rule.name} data-rule="true" />
                          <span>{ruleLabels[rule.name] || rule.name}</span>
                        </label>
                      ))}
                    </div>
                    <p class="helper">选择预设会自动勾选规则；修改单项后将切换为“自定义”。</p>
                  </section>

                  <section class="card custom-rules-section">
                    <div class="section-heading">
                      <h2>自定义规则</h2>
                      <div class="mode-switch">
                        <button class="mode-button is-active" type="button" data-custom-mode="form">表单视图</button>
                        <button class="mode-button" type="button" data-custom-mode="json">JSON 视图</button>
                      </div>
                    </div>
                    <p class="helper">创建自定义路由规则来控制特定流量的路由行为，不会保存到服务器。</p>
                    <div id="custom-form-view">
                      <div id="custom-rule-list" class="custom-list" />
                      <div class="button-row actions-gap">
                        <button id="add-custom-rule" class="secondary" type="button">＋ 添加自定义规则</button>
                        <button id="clear-custom-rules" class="danger-button" type="button" hidden="hidden">清空所有</button>
                      </div>
                    </div>
                    <div id="custom-json-view" hidden="hidden">
                      <textarea id="custom-rules-json" class="code-area" spellcheck="false" placeholder='[{"name":"我的规则","domain_suffix":"example.com"}]' />
                      <div class="json-actions">
                        <button id="validate-json" class="secondary" type="button">验证 JSON</button>
                        <span id="json-status" class="status" role="status" />
                      </div>
                    </div>
                  </section>

                  <section class="card">
                    <div class="section-heading"><h2>通用设置</h2></div>
                    <div class="toggle-grid">
                      <label class="toggle-row">
                        <span class="toggle-copy"><span>按国家分组</span><small>仅 Clash、Surge、Sing-Box 生效</small></span>
                        <input id="group-by-country" type="checkbox" />
                      </label>
                      <label class="toggle-row">
                        <span class="toggle-copy"><span>包含自动选择分组</span><small>取消后只保留手动选择</small></span>
                        <input id="include-auto-select" type="checkbox" checked="checked" />
                      </label>
                      <label class="toggle-row">
                        <span class="toggle-copy"><span>启用 Clash API</span><small>在 Sing-Box/Clash 配置中加入 Dashboard API</small></span>
                        <input id="enable-clash-ui" type="checkbox" />
                      </label>
                    </div>
                    <div id="clash-api-fields" class="two-column gap-top" hidden="hidden">
                      <label class="field"><span>外部控制端口</span><input id="external-controller" type="text" placeholder="默认 0.0.0.0:9090" /></label>
                      <label class="field"><span>Clash UI 下载地址</span><input id="external-ui-download-url" type="text" placeholder="默认使用 zashboard 地址" /></label>
                    </div>
                  </section>

                  <section class="card">
                    <div class="section-heading"><h2>Subconverter 外部配置</h2></div>
                    <p class="helper">根据规则和通用设置生成配置地址，可用于 Subconverter 的 config 参数。</p>
                    <div class="subconverter-line gap-top">
                      <input id="subconverter-url" type="text" readonly="readonly" />
                      <button id="copy-subconverter" class="copy" type="button">复制地址</button>
                    </div>
                  </section>

                  <section class="card">
                    <div class="section-heading"><h2>自定义 User Agent</h2></div>
                    <input id="user-agent" type="text" placeholder="留空则使用请求客户端或 curl/7.74.0" />
                  </section>
                </div>
              </details>
              <div class="action-row">
                <button class="primary" type="submit">生成转换链接</button>
                <button id="clear-all" class="secondary" type="button">清除</button>
              </div>
              <p id="form-error" class="form-error" role="alert" hidden="hidden" />
              <p class="hint">转换链接包含输入内容，请仅分享给可信对象。</p>
          </form>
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
