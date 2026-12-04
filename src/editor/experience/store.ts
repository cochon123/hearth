"use client";

import { create } from "zustand";
import { probeCodexStatus } from "./codex";
import { platform } from "@/platform";
import { loadExperiencePrefs, saveExperiencePrefs } from "./preferences";
import { experienceProjectId, upsertRecentHouse } from "./recents";
import { applyThemeClass } from "./theme";
import type {
  CodexProbe,
  ExperienceMode,
  ExperiencePrefs,
  ExperienceProject,
  PersistenceKind,
  ThemeId,
} from "./types";

interface ExperienceState {
  prefsHydrated: boolean;
  mode: ExperienceMode;
  theme: ThemeId;
  onboardingComplete: boolean;
  project: ExperienceProject | null;
  recents: ExperienceProject[];
  hasSavedWork: boolean;
  chatRevealed: boolean;
  persistence: PersistenceKind;
  codex: CodexProbe | null;
  nativeSaveError: string | null;
  hydrateExperience: (input?: { hasSavedWork?: boolean; persistence?: PersistenceKind }) => void;
  setMode: (mode: ExperienceMode) => void;
  setTheme: (theme: ThemeId) => void;
  setChatRevealed: (value: boolean) => void;
  setProject: (project: ExperienceProject, persistence: PersistenceKind) => void;
  replaceRecents: (recents: ExperienceProject[]) => void;
  renameRecent: (houseId: string, name: string) => void;
  removeRecent: (houseId: string) => void;
  completeOnboarding: () => void;
  setHasSavedWork: (value: boolean) => void;
  setNativeSaveError: (value: string | null) => void;
  refreshCodex: () => Promise<CodexProbe>;
  setCodex: (probe: CodexProbe) => void;
}

function persistSlice(s: ExperienceState): ExperiencePrefs {
  return {
    v: 1,
    mode: s.mode,
    theme: s.theme,
    onboardingComplete: s.onboardingComplete,
    projectName: s.project?.name,
    projectPath: s.project?.path ?? null,
    projectKind: s.project?.kind,
    projectHouseId: s.project?.houseId,
    chatRevealed: s.chatRevealed,
    recents: s.recents,
  };
}

function write(s: ExperienceState) {
  saveExperiencePrefs(persistSlice(s));
}

export const useExperienceStore = create<ExperienceState>((set, get) => ({
  prefsHydrated: false,
  mode: "beginner",
  theme: "system",
  onboardingComplete: false,
  project: null,
  recents: [],
  hasSavedWork: false,
  chatRevealed: false,
  persistence: "browser",
  codex: null,
  nativeSaveError: null,

  hydrateExperience: (input) => {
    const prefs = loadExperiencePrefs();
    applyThemeClass(prefs.theme);
    const project =
      prefs.projectName
        ? {
            name: prefs.projectName,
            path: prefs.projectPath ?? null,
            kind: prefs.projectKind ?? "scratch",
            houseId: prefs.projectHouseId,
          }
        : null;
    set({
      prefsHydrated: true,
      mode: prefs.mode,
      theme: prefs.theme,
      onboardingComplete: prefs.onboardingComplete,
      project,
      recents: upsertRecentHouse(prefs.recents ?? [], project),
      chatRevealed: prefs.chatRevealed === true,
      hasSavedWork: input?.hasSavedWork ?? false,
      persistence: input?.persistence ?? platform().houses.persistence,
    });
  },

  setMode: (mode) => {
    // The root applies what a layout does when it is chosen (`revealChatWhenChosen`).
    set({ mode });
    write(get());
  },
  setTheme: (theme) => {
    applyThemeClass(theme);
    set({ theme });
    write(get());
  },
  setChatRevealed: (value) => {
    set({ chatRevealed: value });
    write(get());
  },
  setProject: (project, persistence) => {
    const recents = upsertRecentHouse(get().recents, project);
    set({ project, persistence, recents });
    write(get());
  },
  replaceRecents: (recents) => {
    set({ recents: upsertRecentHouse(recents, get().project) });
    write(get());
  },
  renameRecent: (houseId, name) => {
    const rename = (row: ExperienceProject) =>
      experienceProjectId(row) === houseId ? { ...row, name } : row;
    const project = get().project;
    set({
      recents: get().recents.map(rename),
      project: project ? rename(project) : project,
    });
    write(get());
  },
  removeRecent: (houseId) => {
    set({ recents: get().recents.filter((row) => experienceProjectId(row) !== houseId) });
    write(get());
  },
  completeOnboarding: () => {
    set({ onboardingComplete: true });
    write(get());
  },
  setHasSavedWork: (value) => set({ hasSavedWork: value }),
  setNativeSaveError: (value) => set({ nativeSaveError: value }),
  refreshCodex: async () => {
    const probe = await probeCodexStatus();
    set({ codex: probe });
    return probe;
  },
  setCodex: (probe) => set({ codex: probe }),
}));
