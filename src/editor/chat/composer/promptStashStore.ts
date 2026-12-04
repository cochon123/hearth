import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { DraftFile, DraftImage } from "./composerDraftStore";

const MAX_STASH_ENTRIES = 20;

interface PromptStashEntry {
  id: string;
  createdAt: string;
  prompt: string;
  images: DraftImage[];
  files: DraftFile[];
}

interface PromptStashState {
  entries: PromptStashEntry[];
  stash: (entry: { prompt: string; images: DraftImage[]; files: DraftFile[] }) => PromptStashEntry | null;
  restoreLatest: () => PromptStashEntry | null;
  remove: (id: string) => void;
}

function newId(): string {
  return `stash_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const usePromptStashStore = create<PromptStashState>()(
  persist(
    (set, get) => ({
      entries: [],
      stash: ({ prompt, images, files }) => {
        const trimmed = prompt.trim();
        if (!trimmed && images.length === 0 && files.length === 0) return null;
        const entry: PromptStashEntry = {
          id: newId(),
          createdAt: new Date().toISOString(),
          prompt,
          images,
          files,
        };
        set({ entries: [entry, ...get().entries].slice(0, MAX_STASH_ENTRIES) });
        return entry;
      },
      restoreLatest: () => {
        const [latest, ...rest] = get().entries;
        if (!latest) return null;
        set({ entries: rest });
        return latest;
      },
      remove: (id) => set({ entries: get().entries.filter((entry) => entry.id !== id) }),
    }),
    { name: "hearth:prompt-stash:v1" },
  ),
);
