export type ExperienceMode = "beginner" | "architect";
export type ThemeId = "light" | "dark" | "system";
export type ProjectKind = "scratch" | "sample" | "opened" | "imported";
export type PersistenceKind = "desktop" | "browser";

export interface ExperienceProject {
  name: string;
  path: string | null;
  kind: ProjectKind;
  houseId?: string;
}

export interface ExperiencePrefs {
  v: 1;
  mode: ExperienceMode;
  theme: ThemeId;
  onboardingComplete: boolean;
  projectName?: string;
  projectPath?: string | null;
  projectKind?: ProjectKind;
  projectHouseId?: string;
  chatRevealed?: boolean;
  recents?: ExperienceProject[];
}

export interface CodexProbe {
  installed: boolean;
  authenticated: boolean;
  message?: string;
  authMethod?: "chatgpt" | "api-key" | "none";
  /** Plain ChatGPT plan name when signed in with ChatGPT: "Plus", "Free"… */
  plan?: string;
  partner?: string;
  partnerLabel?: string;
  source: "desktop" | "daemon" | "none";
}
