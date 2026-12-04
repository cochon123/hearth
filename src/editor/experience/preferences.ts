import type { ExperienceMode, ExperiencePrefs, ProjectKind, ThemeId } from "./types";
import { parseRecentHouses } from "./recents";
import { EXPERIENCE_STORAGE_KEY } from "./storage";

const DEFAULT_EXPERIENCE_PREFS: ExperiencePrefs = {
  v: 1,
  mode: "beginner",
  theme: "system",
  onboardingComplete: false,
  chatRevealed: false,
  recents: [],
};

function asMode(value: unknown): ExperienceMode {
  return value === "architect" ? "architect" : "beginner";
}

function asTheme(value: unknown): ThemeId {
  if (value === "dark" || value === "light" || value === "system") return value;
  return "system";
}

function asKind(value: unknown): ProjectKind | undefined {
  if (value === "scratch" || value === "sample" || value === "opened" || value === "imported") {
    return value;
  }
  return undefined;
}

export function parseExperiencePrefs(raw: unknown): ExperiencePrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_EXPERIENCE_PREFS };
  const o = raw as Record<string, unknown>;
  return {
    v: 1,
    mode: asMode(o.mode),
    theme: asTheme(o.theme),
    onboardingComplete: o.onboardingComplete === true,
    projectName: typeof o.projectName === "string" ? o.projectName : undefined,
    projectPath: typeof o.projectPath === "string" ? o.projectPath : o.projectPath === null ? null : undefined,
    projectKind: asKind(o.projectKind),
    projectHouseId: typeof o.projectHouseId === "string" ? o.projectHouseId : undefined,
    chatRevealed: o.chatRevealed === true,
    recents: parseRecentHouses(o.recents),
  };
}

export function loadExperiencePrefs(): ExperiencePrefs {
  if (typeof window === "undefined") return { ...DEFAULT_EXPERIENCE_PREFS };
  try {
    const raw = window.localStorage.getItem(EXPERIENCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_EXPERIENCE_PREFS };
    return parseExperiencePrefs(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_EXPERIENCE_PREFS };
  }
}

export function saveExperiencePrefs(prefs: ExperiencePrefs): void {
  if (typeof window === "undefined") return;
  const payload: ExperiencePrefs = { ...prefs, v: 1 };
  window.localStorage.setItem(EXPERIENCE_STORAGE_KEY, JSON.stringify(payload));
}
