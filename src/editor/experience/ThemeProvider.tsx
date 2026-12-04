"use client";

import { useEffect } from "react";
import { loadExperiencePrefs } from "./preferences";
import { applyThemeClass } from "./theme";
import { platform } from "@/platform";
import { syncDocumentWithPlatform } from "@/platform/document";

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    applyThemeClass(loadExperiencePrefs().theme);
    const cleanupWindow = syncDocumentWithPlatform(platform());
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return cleanupWindow;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      try {
        const stored = loadExperiencePrefs().theme;
        if (stored === "system") applyThemeClass("system");
      } catch {
        /* keep current theme */
      }
    };
    query.addEventListener("change", onChange);
    return () => {
      query.removeEventListener("change", onChange);
      cleanupWindow();
    };
  }, []);
  return children;
}
