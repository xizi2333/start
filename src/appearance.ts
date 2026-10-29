export type ThemePreference = "light" | "dark";
export type LayoutPreference = "cards" | "compact";

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export const appearance = {
  theme: (stored("navigation-theme") === "dark" ? "dark" : "light") as ThemePreference,
  layout: (stored("navigation-layout") === "compact" ? "compact" : "cards") as LayoutPreference,
  adminLayout: (stored("navigation-admin-layout") === "compact" ? "compact" : "cards") as LayoutPreference,
};
const isAdmin = () => /^\/admin(?:\/|$)/.test(location.pathname);
export const currentLayout = () => isAdmin() ? appearance.adminLayout : appearance.layout;
export function themeToggleMarkup() {
  const label = appearance.theme === "dark" ? "切换到浅色" : "切换到深色";
  return `<button type="button" class="theme-toggle" data-theme-toggle aria-label="${label}" title="${label}">${themeIcon()}</button>`;
}
function themeIcon() {
  const shape = appearance.theme === "dark"
    ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
    : '<path d="M20.5 13A8.5 8.5 0 0 1 11 3.5 8.5 8.5 0 1 0 20.5 13Z"/>';
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
}

export function layoutToggleMarkup() {
  const label = currentLayout() === "compact" ? "切换到卡片布局" : "切换到紧凑列表";
  return `<button type="button" class="layout-toggle" data-layout-toggle aria-label="${label}" title="${label}">${layoutIcon()}</button>`;
}
function layoutIcon() {
  const shape = currentLayout() === "compact"
    ? '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'
    : '<path d="M9 5h12M9 12h12M9 19h12"/><rect x="3" y="4" width="2" height="2" rx=".5"/><rect x="3" y="11" width="2" height="2" rx=".5"/><rect x="3" y="18" width="2" height="2" rx=".5"/>';
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`;
}

function apply() {
  const dark = appearance.theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.layout = currentLayout();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0f172a" : "#f3f6fb");
}

export function setAppearance(theme: ThemePreference, layout: LayoutPreference) {
  const layoutChanged = currentLayout() !== layout;
  appearance.theme = theme;
  if (isAdmin()) appearance.adminLayout = layout;
  else appearance.layout = layout;
  try { localStorage.setItem("navigation-theme", theme); localStorage.setItem(isAdmin() ? "navigation-admin-layout" : "navigation-layout", layout); } catch { /* Preferences still work for this visit. */ }
  apply();
  document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]").forEach(button => {
    const label = theme === "dark" ? "切换到浅色" : "切换到深色";
    button.setAttribute("aria-label", label); button.title = label; button.innerHTML = themeIcon();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-layout-toggle]").forEach(button => {
    const label = layout === "compact" ? "切换到卡片布局" : "切换到紧凑列表";
    button.setAttribute("aria-label", label); button.title = label; button.innerHTML = layoutIcon();
  });
  if (layoutChanged) document.dispatchEvent(new CustomEvent("navigation-layout-change"));
}

// Delegation also covers the login page and does not re-render open forms.
document.addEventListener("click", event => {
  if ((event.target as Element)?.closest("[data-theme-toggle]")) setAppearance(appearance.theme === "dark" ? "light" : "dark", currentLayout());
  else if ((event.target as Element)?.closest("[data-layout-toggle]")) setAppearance(appearance.theme, currentLayout() === "compact" ? "cards" : "compact");
});
apply();
