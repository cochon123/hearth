import type { ThemeId } from "./types";
import { platform } from "@/platform";

function resolveTheme(theme: ThemeId): "light" | "dark" {
  if (theme !== "system") return theme;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "light";
}

export function applyThemeClass(theme: ThemeId): void {
  if (typeof document === "undefined") return;
  const dark = resolveTheme(theme) === "dark";
  document.documentElement.classList.toggle("dark", dark);
  void platform().window.setTheme(dark).catch(() => undefined);
}

export function nextTheme(theme: ThemeId): ThemeId {
  return theme === "dark" ? "light" : "dark";
}
