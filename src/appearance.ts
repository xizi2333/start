import { uiIcon } from "./ui-icons";

export type ThemePreference = "system" | "light" | "dark";

const THEME_KEY = "navigation-theme";

function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function systemIsDark(): boolean {
  try {
    return Boolean(window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  } catch {
    return false;
  }
}

function readThemePreference(): ThemePreference {
  const saved = stored(THEME_KEY);
  if (saved === "light" || saved === "dark" || saved === "system") return saved;
  return "system";
}

export const appearance: { theme: ThemePreference } = {
  theme: readThemePreference(),
};

function resolvedDark(): boolean {
  return appearance.theme === "dark" || (appearance.theme === "system" && systemIsDark());
}

const themeChoices: ReadonlyArray<{ value: ThemePreference; label: string; icon: "monitor" | "sun" | "moon" }> = [
  { value: "system", label: "跟随系统", icon: "monitor" },
  { value: "light", label: "浅色模式", icon: "sun" },
  { value: "dark", label: "深色模式", icon: "moon" },
];

export function themeToggleMarkup(): string {
  return `<div class="theme-segmented" role="radiogroup" aria-label="主题模式">${themeChoices.map(({ value, label, icon }) => {
    const active = appearance.theme === value;
    return `<button type="button" role="radio" class="theme-segment${active ? " is-active" : ""}" data-theme-choice="${value}" aria-checked="${active}" aria-label="${label}" title="${label}">${uiIcon(icon, 16)}</button>`;
  }).join("")}</div>`;
}

function syncToggleControls() {
  document.querySelectorAll<HTMLButtonElement>("[data-theme-choice]").forEach((button) => {
    const active = button.dataset.themeChoice === appearance.theme;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-checked", String(active));
  });
}

function apply() {
  const dark = resolvedDark();
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.themeMode = appearance.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b1120" : "#f8fafc");
  syncToggleControls();
}

export function setTheme(theme: ThemePreference) {
  appearance.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* Preference still works for this visit. */
  }
  apply();
}

try {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener?.("change", () => {
    if (appearance.theme === "system") apply();
  });
} catch { /* Ignore unsupported matchMedia listeners. */ }

window.addEventListener("storage", (event) => {
  if (event.key === THEME_KEY) {
    appearance.theme = readThemePreference();
    apply();
  }
});

document.addEventListener("click", (event) => {
  const choice = (event.target as Element)?.closest<HTMLButtonElement>("[data-theme-choice]")?.dataset.themeChoice;
  if (choice === "system" || choice === "light" || choice === "dark") setTheme(choice);
});

apply();
