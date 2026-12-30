import { uiIcon } from "./ui-icons";

export type ThemePreference = "light" | "dark";
export type LayoutPreference = "cards" | "compact";

const THEME_KEY = "navigation-theme";
const PUBLIC_LAYOUT_KEY = "navigation-layout";
const ADMIN_LAYOUT_KEY = "navigation-admin-layout";

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function systemTheme(): ThemePreference {
  try {
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

function resolvedTheme(): ThemePreference {
  const saved = stored(THEME_KEY);
  if (saved === "dark" || saved === "light") return saved;
  return systemTheme();
}

export const appearance = {
  theme: resolvedTheme(),
  layout: (stored(PUBLIC_LAYOUT_KEY) === "compact" ? "compact" : "cards") as LayoutPreference,
  adminLayout: (stored(ADMIN_LAYOUT_KEY) === "compact" ? "compact" : "cards") as LayoutPreference,
};

const isAdmin = () => /^\/admin(?:\/|$)/.test(location.pathname);
export const currentLayout = () => isAdmin() ? appearance.adminLayout : appearance.layout;

function themeIcon() {
  return uiIcon(appearance.theme === "dark" ? "sun" : "moon", 18);
}

function layoutIcon() {
  return uiIcon(currentLayout() === "compact" ? "grid" : "list", 18);
}

export function themeToggleMarkup() {
  const label = appearance.theme === "dark" ? "切换到浅色模式" : "切换到深色模式";
  return `<button type="button" class="theme-toggle" data-theme-toggle aria-label="${label}" title="${label}">${themeIcon()}</button>`;
}

export function layoutToggleMarkup() {
  const label = currentLayout() === "compact" ? "切换到卡片视图" : "切换到紧凑列表";
  return `<button type="button" class="layout-toggle" data-layout-toggle aria-label="${label}" title="${label}">${layoutIcon()}</button>`;
}

function syncToggleControls() {
  document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach((button) => {
    const label = appearance.theme === "dark" ? "切换到浅色模式" : "切换到深色模式";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = themeIcon();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-layout-toggle]").forEach((button) => {
    const label = currentLayout() === "compact" ? "切换到卡片视图" : "切换到紧凑列表";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = layoutIcon();
  });
}

function apply() {
  const dark = appearance.theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.layout = currentLayout();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b1120" : "#f8fafc");
  syncToggleControls();
}

export function setAppearance(theme: ThemePreference, layout: LayoutPreference, persistTheme = true) {
  const layoutChanged = currentLayout() !== layout;
  appearance.theme = theme;
  if (isAdmin()) appearance.adminLayout = layout;
  else appearance.layout = layout;
  try {
    if (persistTheme) localStorage.setItem(THEME_KEY, theme);
    localStorage.setItem(isAdmin() ? ADMIN_LAYOUT_KEY : PUBLIC_LAYOUT_KEY, layout);
  } catch {
    /* Preferences still work for this visit. */
  }
  apply();
  if (layoutChanged) document.dispatchEvent(new CustomEvent("navigation-layout-change"));
}

// Follow OS color scheme when the user has not explicitly locked a theme preference.
try {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", (event) => {
    const saved = stored(THEME_KEY);
    if (saved === "light" || saved === "dark") return;
    appearance.theme = event.matches ? "dark" : "light";
    apply();
  });
} catch { /* Ignore unsupported matchMedia listeners. */ }

// Keep theme and layout synchronized across open tabs/pages.
window.addEventListener("storage", (event) => {
  if (event.key === THEME_KEY) {
    appearance.theme = resolvedTheme();
    apply();
  } else if (event.key === PUBLIC_LAYOUT_KEY || event.key === ADMIN_LAYOUT_KEY) {
    const prev = currentLayout();
    appearance.layout = stored(PUBLIC_LAYOUT_KEY) === "compact" ? "compact" : "cards";
    appearance.adminLayout = stored(ADMIN_LAYOUT_KEY) === "compact" ? "compact" : "cards";
    apply();
    if (prev !== currentLayout()) document.dispatchEvent(new CustomEvent("navigation-layout-change"));
  }
});

// Delegation also covers the login page and does not re-render open forms.
document.addEventListener("click", (event) => {
  if ((event.target as Element)?.closest("[data-theme-toggle]")) {
    setAppearance(appearance.theme === "dark" ? "light" : "dark", currentLayout(), true);
  } else if ((event.target as Element)?.closest("[data-layout-toggle]")) {
    const hasExplicitTheme = stored(THEME_KEY) === "light" || stored(THEME_KEY) === "dark";
    setAppearance(appearance.theme, currentLayout() === "compact" ? "cards" : "compact", hasExplicitTheme);
  }
});

apply();
