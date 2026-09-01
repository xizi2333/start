/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { ClashConfigBuilder } from "../builders/ClashConfigBuilder.js";
import { SingboxConfigBuilder } from "../builders/SingboxConfigBuilder.js";
import { SurgeConfigBuilder } from "../builders/SurgeConfigBuilder.js";
import { generateSubconverterConfig, PREDEFINED_RULE_SETS, SING_BOX_CONFIG } from "../config/index.js";
import { createTranslator, resolveLanguage } from "../i18n/index.js";
import { encodeBase64, tryDecodeSubscriptionLines } from "../utils.js";
import { ServiceError } from "../services/errors.js";
import { ConverterPage } from "../page.jsx";

const DEFAULT_USER_AGENT = "curl/7.74.0";
// ponytail: cap URL input to limit public Worker work; raise after measuring real subscription sizes.
const MAX_CONFIG_LENGTH = 32_000;

export function createConverterApp({ basePath = "/sublink" } = {}) {
  const normalizedBasePath = basePath === "/" ? "" : `/${basePath.replace(/^\/+|\/+$/g, "")}`;
  const path = (suffix = "") => `${normalizedBasePath}${suffix}` || "/";
  const app = new Hono();

  app.use("*", async (c, next) => {
    const header = getRequestHeader(c.req, "Accept-Language");
    const lang = c.req.query("lang") || header?.split(",")[0] || "zh-CN";
    c.set("lang", lang);
    c.set("t", createTranslator(lang));
    await next();
  });

  const page = (c) => c.html(<ConverterPage basePath={normalizedBasePath || "/"} />);
  app.get(normalizedBasePath || "/", page);
  if (normalizedBasePath) app.get(`${normalizedBasePath}/`, page);

  app.get(path("/singbox"), async (c) => {
    try {
      const config = configParam(c);
      if (config instanceof Response) return config;
      const selectedRules = parseSelectedRules(c.req.query("selectedRules"));
      const customRules = parseJsonArray(c.req.query("customRules"));
      const userAgent = c.req.query("ua") || getRequestHeader(c.req, "User-Agent") || DEFAULT_USER_AGENT;
      const groupByCountry = parseBooleanFlag(c.req.query("group_by_country"));
      const includeAutoSelect = c.req.query("include_auto_select") !== "false";
      const enableClashUI = parseBooleanFlag(c.req.query("enable_clash_ui"));
      const externalController = c.req.query("external_controller");
      const externalUiDownloadUrl = c.req.query("external_ui_download_url");
      const requestedVersion = c.req.query("singbox_version") || c.req.query("sb_version") || c.req.query("sb_ver");
      const version = resolveSingboxConfigVersion(requestedVersion, getRequestHeader(c.req, "User-Agent"));
      const baseConfig = version === "1.11" ? SING_BOX_CONFIG : undefined;
      const builder = new SingboxConfigBuilder(
        config,
        selectedRules,
        customRules,
        baseConfig,
        c.get("lang"),
        userAgent,
        groupByCountry,
        enableClashUI,
        externalController,
        externalUiDownloadUrl,
        version,
        includeAutoSelect
      );
      await builder.build();
      const userinfo = builder.getSubscriptionUserinfo();
      if (userinfo) c.header("subscription-userinfo", userinfo);
      return c.json(builder.config);
    } catch (error) {
      return handleError(c, error);
    }
  });

  app.get(path("/clash"), async (c) => {
    try {
      const config = configParam(c);
      if (config instanceof Response) return config;
      const selectedRules = parseSelectedRules(c.req.query("selectedRules"));
      const customRules = parseJsonArray(c.req.query("customRules"));
      const userAgent = c.req.query("ua") || getRequestHeader(c.req, "User-Agent") || DEFAULT_USER_AGENT;
      const groupByCountry = parseBooleanFlag(c.req.query("group_by_country"));
      const includeAutoSelect = c.req.query("include_auto_select") !== "false";
      const enableClashUI = parseBooleanFlag(c.req.query("enable_clash_ui"));
      const externalController = c.req.query("external_controller");
      const externalUiDownloadUrl = c.req.query("external_ui_download_url");
      const builder = new ClashConfigBuilder(
        config,
        selectedRules,
        customRules,
        undefined,
        c.get("lang"),
        userAgent,
        groupByCountry,
        enableClashUI,
        externalController,
        externalUiDownloadUrl,
        includeAutoSelect
      );
      await builder.build();
      const userinfo = builder.getSubscriptionUserinfo();
      const headers = { "Content-Type": "text/yaml; charset=utf-8" };
      if (userinfo) headers["subscription-userinfo"] = userinfo;
      return c.text(builder.formatConfig(), 200, headers);
    } catch (error) {
      return handleError(c, error);
    }
  });

  app.get(path("/surge"), async (c) => {
    try {
      const config = configParam(c);
      if (config instanceof Response) return config;
      const selectedRules = parseSelectedRules(c.req.query("selectedRules"));
      const customRules = parseJsonArray(c.req.query("customRules"));
      const userAgent = c.req.query("ua") || getRequestHeader(c.req, "User-Agent") || DEFAULT_USER_AGENT;
      const groupByCountry = parseBooleanFlag(c.req.query("group_by_country"));
      const includeAutoSelect = c.req.query("include_auto_select") !== "false";
      const builder = new SurgeConfigBuilder(
        config,
        selectedRules,
        customRules,
        undefined,
        c.get("lang"),
        userAgent,
        groupByCountry,
        includeAutoSelect
      );
      builder.setSubscriptionUrl(c.req.url);
      await builder.build();
      const userinfo = builder.getSubscriptionUserinfo();
      if (userinfo) c.header("subscription-userinfo", userinfo);
      return c.text(builder.formatConfig());
    } catch (error) {
      return handleError(c, error);
    }
  });

  app.get(path("/subconverter"), (c) => {
    try {
      const rawSelectedRules = c.req.query("selectedRules");
      let selectedRules;
      if (!rawSelectedRules) {
        selectedRules = PREDEFINED_RULE_SETS.balanced;
      } else if (PREDEFINED_RULE_SETS[rawSelectedRules]) {
        selectedRules = PREDEFINED_RULE_SETS[rawSelectedRules];
      } else {
        try {
          const parsed = JSON.parse(rawSelectedRules);
          if (!Array.isArray(parsed)) return c.text("Invalid selectedRules", 400);
          selectedRules = parsed;
        } catch {
          return c.text("Invalid selectedRules", 400);
        }
      }

      const config = generateSubconverterConfig({
        selectedRules,
        customRules: parseJsonArray(c.req.query("customRules")),
        lang: c.get("lang"),
        includeAutoSelect: c.req.query("include_auto_select") !== "false",
        groupByCountry: parseBooleanFlag(c.req.query("group_by_country"))
      });
      return c.text(config, 200, { "Content-Type": "text/plain; charset=utf-8" });
    } catch (error) {
      return handleError(c, error);
    }
  });

  app.get(path("/xray"), async (c) => {
    const inputString = configParam(c);
    if (inputString instanceof Response) return inputString;

    const userAgent = c.req.query("ua") || getRequestHeader(c.req, "User-Agent") || DEFAULT_USER_AGENT;
    const headers = { "User-Agent": userAgent };
    const finalProxyList = [];
    let subscriptionUserinfo;

    for (const proxy of inputString.split("\n")) {
      const trimmedProxy = proxy.trim();
      if (!trimmedProxy) continue;
      if (trimmedProxy.startsWith("http://") || trimmedProxy.startsWith("https://")) {
        try {
          const response = await fetch(trimmedProxy, { method: "GET", headers });
          const userinfo = response.headers.get("subscription-userinfo");
          if (userinfo && subscriptionUserinfo === undefined) subscriptionUserinfo = userinfo;
          let processed = tryDecodeSubscriptionLines(await response.text(), { decodeUriComponent: true });
          if (!Array.isArray(processed)) processed = [processed];
          finalProxyList.push(...processed.filter((item) => typeof item === "string" && item.trim() !== ""));
        } catch (error) {
          console.warn("Failed to fetch the proxy", error);
        }
      } else {
        let processed = tryDecodeSubscriptionLines(trimmedProxy);
        if (!Array.isArray(processed)) processed = [processed];
        finalProxyList.push(...processed.filter((item) => typeof item === "string" && item.trim() !== ""));
      }
    }

    const finalString = finalProxyList.join("\n");
    if (!finalString) return c.text("Missing config parameter", 400);
    const responseHeaders = {};
    if (subscriptionUserinfo) responseHeaders["subscription-userinfo"] = subscriptionUserinfo;
    return c.text(encodeBase64(finalString), 200, responseHeaders);
  });

  return app;
}

function configParam(c) {
  const config = c.req.query("config");
  if (!config) return c.text("Missing config parameter", 400);
  if (config.length > MAX_CONFIG_LENGTH) return c.text("Config is too large", 413);
  return config;
}

function parseSelectedRules(raw) {
  if (!raw) return [];
  if (PREDEFINED_RULE_SETS[raw]) return PREDEFINED_RULE_SETS[raw];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return PREDEFINED_RULE_SETS.minimal;
  }
}

function parseJsonArray(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseBooleanFlag(value) {
  return value === "true" || value === true;
}

function parseSemverLike(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return match ? { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3] || 0) } : null;
}

function resolveSingboxConfigVersion(requestedVersion, userAgent) {
  const requested = typeof requestedVersion === "string" ? requestedVersion.trim().toLowerCase() : "";
  if (requested && requested !== "auto") {
    if (requested === "legacy") return "1.11";
    if (requested === "latest") return "1.12";
    const parsed = parseSemverLike(requested);
    if (parsed) return parsed.major === 1 && parsed.minor < 12 ? "1.11" : "1.12";
  }
  const match = typeof userAgent === "string" ? userAgent.match(/sing-box[\/\s](\d+\.\d+(?:\.\d+)?)/i) : null;
  const parsed = match ? parseSemverLike(match[1]) : null;
  return parsed && parsed.major === 1 && parsed.minor < 12 ? "1.11" : "1.12";
}

function getRequestHeader(request, name) {
  try {
    const value = request.header(name);
    if (value !== undefined) return value;
  } catch { }
  return request.raw?.headers?.get?.(name) ?? undefined;
}

function handleError(c, error) {
  if (error instanceof ServiceError) return c.text(error.message, error.status);
  console.error("Unhandled converter error", error);
  return c.text("Internal server error", 500);
}
