import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { AllowedImageMime } from "./attachments";
import type { ComposerDocNode } from "./composer-logic";

export interface DraftImage {
  id: string;
  name: string;
  mime: AllowedImageMime;
  dataUrl: string;
  bytes: number;
}

export interface DraftFile {
  id: string;
  name: string;
  path: string;
  bytes: number;
}

interface ThreadDraft {
  text: string;
  /** The prompt with its chips, so pictures placed in the words come back where they were. */
  nodes?: ComposerDocNode[];
  images: DraftImage[];
  files: DraftFile[];
  includeSelection: boolean;
}

const EMPTY_DRAFT: ThreadDraft = { text: "", images: [], files: [], includeSelection: true };
export const EMPTY_SENT_HISTORY: { id: string; prompt: string }[] = [];

interface ComposerDraftState {
  drafts: Record<string, ThreadDraft>;
  sentHistory: Record<string, { id: string; prompt: string }[]>;
  getDraft: (threadId: string) => ThreadDraft;
  setDraft: (threadId: string, patch: Partial<ThreadDraft>) => void;
  clearDraft: (threadId: string) => void;
  rememberSent: (threadId: string, prompt: string) => void;
}

export const useComposerDraftStore = create<ComposerDraftState>()(
  persist(
    (set, get) => ({
      drafts: {},
      sentHistory: {},
      getDraft: (threadId) => get().drafts[threadId] ?? EMPTY_DRAFT,
      setDraft: (threadId, patch) => {
        const current = get().drafts[threadId] ?? EMPTY_DRAFT;
        set({
          drafts: {
            ...get().drafts,
            [threadId]: {
              ...current,
              ...patch,
              images: patch.images ?? current.images,
              files: patch.files ?? current.files,
            },
          },
        });
      },
      clearDraft: (threadId) => {
        const drafts = { ...get().drafts };
        delete drafts[threadId];
        set({ drafts });
      },
      rememberSent: (threadId, prompt) => {
        const trimmed = prompt.trim();
        if (!trimmed) return;
        const prev = get().sentHistory[threadId] ?? [];
        const last = prev[prev.length - 1];
        if (last?.prompt === trimmed) {
          set({
            sentHistory: {
              ...get().sentHistory,
              [threadId]: [...prev.slice(0, -1), { id: `h_${Date.now()}`, prompt: trimmed }],
            },
          });
          return;
        }
        set({
          sentHistory: {
            ...get().sentHistory,
            [threadId]: [...prev, { id: `h_${Date.now()}`, prompt: trimmed }].slice(-50),
          },
        });
      },
    }),
    { name: "hearth:composer-drafts:v1" },
  ),
);
