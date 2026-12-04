import { formatDateTime } from "@hearth/words";
import type { HearthModelInfo } from "@/agent/contracts";
import {
  modelSelectionForCatalog,
  PROVIDER_LABELS,
  resolveStudioModel,
  type CatalogProviderChoice,
  type StudioProviderId,
} from "@/agent/providers";
import { BROWSER_FORMAT_LOCALE } from "@/words/studio-formats";

export type ModelPickerSection = StudioProviderId | "favorites";

export const EFFORT_LABELS: Record<string, string> = {
  none: "Off",
  minimal: "Light",
  low: "Quick",
  medium: "Balanced",
  high: "Careful",
  xhigh: "Thorough",
  max: "Extra thorough",
  ultra: "Maximum",
};

const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];
export const DEFAULT_REASONING_EFFORTS = ["low", "medium", "high", "xhigh"];

export function effortLabel(effort: string): string {
  return EFFORT_LABELS[effort] ?? effort;
}

export function modelById(
  models: ReadonlyArray<HearthModelInfo>,
  id: string,
): HearthModelInfo | undefined {
  const resolved = resolveStudioModel(id, models);
  return models.find((model) => model.id === resolved.id) ?? models.find((model) => model.id === id);
}

export function effortsForModel(
  models: ReadonlyArray<HearthModelInfo>,
  modelId: string,
): string[] {
  const raw = modelById(models, modelId)?.efforts ?? [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const effort of raw) {
    if (seen.has(effort)) continue;
    seen.add(effort);
    unique.push(effort);
  }
  return sortEfforts(unique);
}

function sortEfforts(values: string[]): string[] {
  return values.slice().sort((a, b) => {
    const ia = EFFORT_ORDER.indexOf(a);
    const ib = EFFORT_ORDER.indexOf(b);
    if (ia === -1 && ib === -1) return a.localeCompare(b);
    if (ia === -1) return 1;
    if (ib === -1) return -1;
    return ia - ib;
  });
}

/** Menu the person can actually open. A missing or singleton catalog list is not a lock. */
export function effortsForPicker(
  models: ReadonlyArray<HearthModelInfo>,
  modelId: string,
  currentEffort = "",
): string[] {
  const advertised = effortsForModel(models, modelId);
  if (advertised.length > 1) return advertised;
  const extra = [currentEffort, ...advertised].filter((id) => id in EFFORT_LABELS);
  return sortEfforts([...new Set([...DEFAULT_REASONING_EFFORTS, ...extra])]);
}

/**
 * The most thorough level costs the most and is rarely wanted, so the menu
 * leaves it out unless the person turned it on. A chat already on that level
 * keeps it, so the picker never disagrees with what is running.
 */
export function visibleEfforts(
  efforts: ReadonlyArray<string>,
  currentEffort: string,
  showTop: boolean,
): string[] {
  if (showTop || efforts.length <= 2) return [...efforts];
  const top = efforts[efforts.length - 1];
  return top === currentEffort ? [...efforts] : efforts.slice(0, -1);
}

function isUsableEffort(value: string, model?: HearthModelInfo): boolean {
  const effort = value.trim();
  if (!effort || effort === "true" || effort === "false") return false;
  if (model?.efforts && model.efforts.length > 1) return model.efforts.includes(effort);
  return effort in EFFORT_LABELS;
}

export function coerceEffort(model: HearthModelInfo | undefined, effort: string): string {
  if (isUsableEffort(effort, model)) return effort;
  if (model?.defaultEffort && isUsableEffort(model.defaultEffort, model)) return model.defaultEffort;
  if (model?.efforts[0] && isUsableEffort(model.efforts[0], model)) return model.efforts[0];
  return "medium";
}

/** Keep the composer on this conversation's AI when global picker settings drifted. */
export function snapComposerSelection(input: {
  selectedModel: string;
  selectedEffort: string;
  threadModel?: string | null;
  threadEffort?: string | null;
  lockedProvider: StudioProviderId | null;
  switchedThread?: boolean;
  catalog: ReadonlyArray<HearthModelInfo>;
  providers?: readonly CatalogProviderChoice[];
}): { model: string; effort: string } {
  const selected = resolveStudioModel(input.selectedModel, input.catalog);
  const restoreFromThread = Boolean(input.threadModel) && (
    input.switchedThread === true ||
    (input.lockedProvider !== null && selected.provider !== input.lockedProvider)
  );
  let model = restoreFromThread ? input.threadModel! : input.selectedModel;
  if (!input.lockedProvider && input.providers) {
    model = modelSelectionForCatalog(model, input.catalog, input.providers).model;
  }
  return {
    model,
    effort: coerceEffort(modelById(input.catalog, model), restoreFromThread ? input.threadEffort || input.selectedEffort : input.selectedEffort),
  };
}

export function formatUsageReset(resetAt?: string): string | null {
  if (!resetAt) return null;
  const date = new Date(resetAt);
  if (Number.isNaN(date.getTime())) return resetAt;
  return formatDateTime(date, { locale: BROWSER_FORMAT_LOCALE });
}

export function isPickerSectionDisabled(
  section: ModelPickerSection,
  lockedProvider: StudioProviderId | null,
): boolean {
  return lockedProvider !== null && section !== "favorites" && section !== lockedProvider;
}

export function cyclePickerSection(
  sections: readonly ModelPickerSection[],
  current: ModelPickerSection,
  offset: 1 | -1,
  lockedProvider: StudioProviderId | null,
): ModelPickerSection {
  const selectable = sections.filter((section) => !isPickerSectionDisabled(section, lockedProvider));
  if (selectable.length === 0) return current;
  const from = selectable.indexOf(current);
  const start = from < 0 ? 0 : from;
  return selectable[(start + offset + selectable.length) % selectable.length]!;
}

export function modelsForPickerSection(
  models: ReadonlyArray<HearthModelInfo>,
  section: ModelPickerSection,
  favoriteIds: ReadonlySet<string>,
  lockedProvider: StudioProviderId | null,
): HearthModelInfo[] {
  const scoped =
    section === "favorites"
      ? models.filter((model) => favoriteIds.has(model.id))
      : models.filter((model) => (model.provider ?? "codex") === section);
  if (!lockedProvider) return scoped;
  return scoped.filter((model) => (model.provider ?? "codex") === lockedProvider);
}

export function lockedProviderTooltip(label: string): string {
  return `${label} isn’t available in this conversation. Start a new conversation to switch.`;
}

export function pickerSectionLabel(section: ModelPickerSection): string {
  return section === "favorites" ? "Favorites" : PROVIDER_LABELS[section];
}
