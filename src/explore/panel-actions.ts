"use client";

import type { Command } from "@/core/commands/types";
import { useEditorStore } from "@/editor/store";
import { askAboutFindings } from "@/editor/panels/ask-findings";
import { readExploreQuality, type ExplorePanel, type PanelBinding, type PanelCommandTemplate, type PanelControl, type PanelValue } from "./contracts";
import { useExploreStore } from "./store";
import { panelValueError, sceneValueError } from "./panel-schema";

const PLACEHOLDER = "$value";

/** Replace `"$value"` placeholders. Exact matches keep the value's type. */
export function fillTemplate(template: unknown, value: PanelValue): unknown {
  if (typeof template === "string") {
    if (template === PLACEHOLDER) return value;
    return template.includes(PLACEHOLDER) ? template.split(PLACEHOLDER).join(String(value)) : template;
  }
  if (Array.isArray(template)) return template.map((item) => fillTemplate(item, value));
  if (template && typeof template === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(template)) out[key] = fillTemplate(item, value);
    return out;
  }
  return template;
}

export function commandsFor(templates: readonly PanelCommandTemplate[], value: PanelValue): Command[] {
  return templates.map((template) => ({
    type: template.type,
    payload: fillTemplate(template.payload, value),
  })) as Command[];
}

export interface PanelRunResult {
  ok: boolean;
  /** Person-facing, only when something went wrong. */
  message?: string;
}

function runBinding(binding: PanelBinding, value: PanelValue, label: string, percent = false): PanelRunResult {
  if (binding.kind === "ask") {
    askAboutFindings(String(fillTemplate(binding.prompt, value)));
    return { ok: true };
  }
  if (binding.kind === "scene") {
    const explore = useExploreStore.getState();
    const quality = binding.setting === "quality" ? readExploreQuality(value) : null;
    if (binding.setting === "timeOfDay" && typeof value === "number") explore.setTimeOfDay(value);
    else if (binding.setting === "exposure" && typeof value === "number") explore.setExposure(value);
    else if (binding.setting === "xrayOpacity" && typeof value === "number")
      explore.setXray({ wallOpacity: Math.min(1, Math.max(0, percent ? value / 100 : value)) });
    else if (quality) explore.setQuality(quality);
    else return { ok: false, message: "That setting did not take this value." };
    return { ok: true };
  }
  const commands = commandsFor(binding.commands, value);
  if (commands.length === 0) return { ok: true };
  const editor = useEditorStore.getState();
  const before = editor.model;
  try {
    editor.dispatchBatch(commands, binding.label ?? label);
  } catch {
    return { ok: false, message: "That change could not be made to the house." };
  }
  if (useEditorStore.getState().model === before) {
    return { ok: false, message: "Nothing changed in the house." };
  }
  return { ok: true };
}

/**
 * Commit one control change: a house change is one undo step. Call on
 * release for sliders and colour drags, not on every move.
 */
export function runPanelControl(panel: ExplorePanel, control: PanelControl, value: PanelValue): PanelRunResult {
  if (control.type === "note") return { ok: true };
  const problem = panelValueError(control, value) ?? sceneValueError(control, value);
  if (problem) return { ok: false, message: problem };
  const result = runBinding(control.bind, value, `${panel.title}: ${control.label}`, control.type === "slider" && control.unit === "%");
  if (result.ok && control.type !== "button") {
    useExploreStore.getState().setPanelValue(panel.id, control.id, value);
  }
  return result;
}
