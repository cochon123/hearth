import type { HouseModel } from "@/core/model/types";
import type { ViewMode } from "@/editor/view-mode";
import { parseHiddenElementIds } from "@/editor/element-visibility";

export const DEFAULT_CONTINGENCY_PCT = 10;

export const DEFAULT_ISSUES_HEIGHT = 144;

export interface EditorPersist {
  priceOverrides: Record<string, number>;
  contingencyPct: number;
  viewMode?: ViewMode;
  showAllLevels?: boolean;
  hiddenSystemIds?: string[];
  hiddenElementIds?: string[];
  issuesHeight?: number;
}

export const DEFAULT_EDITOR_PERSIST: EditorPersist = {
  priceOverrides: {},
  contingencyPct: DEFAULT_CONTINGENCY_PCT,
  viewMode: "plan",
  showAllLevels: true,
  hiddenSystemIds: [],
  hiddenElementIds: [],
  issuesHeight: DEFAULT_ISSUES_HEIGHT,
};

/** A window's settings for a house, read from what was stored: anything that does not make sense is the default. */
export function parseEditor(raw: unknown): EditorPersist {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_EDITOR_PERSIST, priceOverrides: {} };
  const o = raw as Record<string, unknown>;
  const overrides =
    o.priceOverrides && typeof o.priceOverrides === "object" && !Array.isArray(o.priceOverrides)
      ? Object.fromEntries(
          Object.entries(o.priceOverrides as Record<string, unknown>).filter(
            (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
          ),
        )
      : {};
  const pct = typeof o.contingencyPct === "number" && Number.isFinite(o.contingencyPct) ? o.contingencyPct : DEFAULT_CONTINGENCY_PCT;
  // A walkthrough takes a few seconds to prepare: reopen in 3D instead.
  const viewMode =
    o.viewMode === "explore"
      ? "three"
      : o.viewMode === "plan" || o.viewMode === "three" || o.viewMode === "split"
        ? o.viewMode
        : "plan";
  const hidden = Array.isArray(o.hiddenSystemIds)
    ? o.hiddenSystemIds.filter((id): id is string => typeof id === "string")
    : [];
  return {
    priceOverrides: overrides,
    contingencyPct: Math.min(50, Math.max(0, pct)),
    viewMode,
    showAllLevels: typeof o.showAllLevels === "boolean" ? o.showAllLevels : true,
    hiddenSystemIds: hidden,
    hiddenElementIds: parseHiddenElementIds(o.hiddenElementIds),
    issuesHeight: clampIssuesHeight(o.issuesHeight),
  };
}

export function clampIssuesHeight(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_ISSUES_HEIGHT;
  return Math.min(560, Math.max(96, Math.round(value)));
}

export function serializeHouse(model: HouseModel): string {
  return `${JSON.stringify(model, null, 2)}\n`;
}

const KEEP_ON_RESET = new Set([
  "hearth.experience.v1",
  "hearth.daemon.token.v1",
  "hearth.ai.settings.v2",
  "hearth.ai.settings.v1",
  "hearth.agent.settings.v1",
]);

function shouldClearLocalKey(key: string): boolean {
  if (KEEP_ON_RESET.has(key)) return false;
  return key.startsWith("hearth.") || key.startsWith("hearth:");
}

function clearLocalHearthKeys(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && shouldClearLocalKey(key)) toRemove.push(key);
    }
    for (const key of toRemove) window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export async function clearPersistedWorkspace(): Promise<void> {
  clearLocalHearthKeys();
  try {
    const { clearHearthThreadStorage } = await import("@/agent/client/persist");
    await clearHearthThreadStorage();
  } catch {
    /* ignore */
  }
}
