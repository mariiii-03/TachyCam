// Light and dark themes. Follows the phone's setting until the user picks one; the choice is
// kept in localStorage (a single word, nothing personal).
import { THEME_KEY } from "./config.js";
import { t } from "./strings.js";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const COLORS = { light: "#F2F5F5", dark: "#0A1114" };

function load() {
  try {
    const s = localStorage.getItem(THEME_KEY);
    return s === "light" || s === "dark" ? s : null;
  } catch {
    return null;
  }
}

export function initTheme(btn) {
  let choice = load(); // null = follow the phone
  const effective = () => choice || (systemDark.matches ? "dark" : "light");
  const apply = () => {
    if (choice) document.documentElement.dataset.theme = choice;
    else delete document.documentElement.dataset.theme;
    const now = effective();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", COLORS[now]);
    btn.setAttribute("aria-label", now === "dark" ? t("themeToLight") : t("themeToDark"));
    btn.dataset.mode = now;
  };
  apply();
  systemDark.addEventListener("change", apply);
  btn.addEventListener("click", () => {
    choice = effective() === "dark" ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, choice); } catch { /* private mode: this page only */ }
    apply();
  });
}
