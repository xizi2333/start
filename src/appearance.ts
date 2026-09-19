export type ThemePreference = "system" | "light" | "dark";
export type LayoutPreference = "cards" | "compact";

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export const appearance = {
  theme: (["system", "light", "dark"].includes(stored("navigation-theme") ?? "") ? stored("navigation-theme") : "system") as ThemePreference,
  layout: (stored("navigation-layout") === "compact" ? "compact" : "cards") as LayoutPreference,
};
const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");

function apply() {
  const dark = appearance.theme === "dark" || (appearance.theme === "system" && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.layout = /^\/admin(?:\/|$)/.test(location.pathname) ? "cards" : appearance.layout;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0f172a" : "#f3f6fb");
}

export function setAppearance(theme: ThemePreference, layout: LayoutPreference) {
  appearance.theme = theme;
  appearance.layout = layout;
  try { localStorage.setItem("navigation-theme", theme); localStorage.setItem("navigation-layout", layout); } catch { /* Preferences still work for this visit. */ }
  apply();
}

systemTheme.addEventListener("change", apply);
apply();

// Delegation also covers the login page and does not re-render open forms.
document.addEventListener("change", (event) => {
  const select = event.target;
  if (!(select instanceof HTMLSelectElement)) return;
  if (select.id === "theme-preference" && ["system", "light", "dark"].includes(select.value)) setAppearance(select.value as ThemePreference, appearance.layout);
  if (select.id === "layout-preference" && ["cards", "compact"].includes(select.value)) setAppearance(appearance.theme, select.value as LayoutPreference);
});
