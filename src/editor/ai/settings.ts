import { useSyncExternalStore } from "react";
import type { AgentSettings } from "@/agent/contracts";
import { HEARTH_DEFAULT_CODEX_MODEL } from "@/agent/default-model";

const STORAGE_KEY = "hearth.ai.settings.v2";
const LEGACY_STORAGE_KEY = "hearth.ai.settings.v1";
const AGENT_OVERLAY_KEY = "hearth.agent.settings.v1";
const CHANGE_EVENT = "hearth-ai-settings";

export interface AiSettings {
  model: string;
  effort: string;
  rehearsal: boolean;
  /** Offer the model's most thorough level in the care picker. Off by default. */
  topEffort: boolean;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  model: HEARTH_DEFAULT_CODEX_MODEL,
  effort: "medium",
  rehearsal: false,
  topEffort: false,
};

let cachedRaw: string | null | undefined;
let cached: AiSettings = DEFAULT_AI_SETTINGS;

/** Map a stored JSON blob (v1, v2, or the old agent overlay) onto the current shape. */
export function migrateAiSettings(raw: unknown): AiSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_AI_SETTINGS };
  const parsed = raw as Record<string, unknown>;
  const model =
    typeof parsed.model === "string" && parsed.model.trim().length > 0
      ? parsed.model.trim()
      : DEFAULT_AI_SETTINGS.model;
  const effort =
    typeof parsed.effort === "string" && parsed.effort.trim().length > 0
      ? parsed.effort.trim()
      : DEFAULT_AI_SETTINGS.effort;
  const rehearsal = parsed.rehearsal === true || parsed.mockOptIn === true;
  return { model, effort, rehearsal, topEffort: parsed.topEffort === true };
}

function readRaw(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return (
      window.localStorage.getItem(STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_STORAGE_KEY) ??
      window.localStorage.getItem(AGENT_OVERLAY_KEY)
    );
  } catch {
    return null;
  }
}

export function loadAiSettings(): AiSettings {
  if (typeof window === "undefined") return DEFAULT_AI_SETTINGS;
  try {
    const raw = readRaw();
    if (raw === cachedRaw) return cached;
    cachedRaw = raw;
    if (!raw) {
      cached = { ...DEFAULT_AI_SETTINGS };
      return cached;
    }
    cached = migrateAiSettings(JSON.parse(raw) as unknown);
    return cached;
  } catch {
    cached = { ...DEFAULT_AI_SETTINGS };
    return cached;
  }
}

export function saveAiSettings(settings: AiSettings): void {
  if (typeof window === "undefined") return;
  const next: AiSettings = {
    model: settings.model.trim() || DEFAULT_AI_SETTINGS.model,
    effort: settings.effort.trim() || DEFAULT_AI_SETTINGS.effort,
    rehearsal: Boolean(settings.rehearsal),
    topEffort: Boolean(settings.topEffort),
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  window.localStorage.removeItem(AGENT_OVERLAY_KEY);
  cachedRaw = undefined;
  cached = next;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribeAiSettings(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener(CHANGE_EVENT, onStoreChange);
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onStoreChange);
    window.removeEventListener("storage", onStoreChange);
  };
}

/** Live AI settings for React: every save and every other window's change re-renders. */
export function useAiSettings(): AiSettings {
  return useSyncExternalStore(subscribeAiSettings, loadAiSettings, () => DEFAULT_AI_SETTINGS);
}

export function toAgentSettings(settings: AiSettings): AgentSettings {
  return {
    model: settings.model,
    effort: settings.effort,
    ...(settings.rehearsal ? { practice: true } : {}),
  };
}
