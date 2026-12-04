import type { ThemeId } from "@/editor/experience/types";

export interface ScenePaint {
  /** Sky at the horizon; also the clear colour behind the scene. */
  background: string;
  /** Sky overhead: the backdrop shades from this down to `background`. */
  skyZenith: string;
  fog: string;
  /** The lot around the house. */
  ground: string;
  gridCell: string;
  gridSection: string;
  /** The sky as it lights the house: overhead, at the horizon, and bounced off the ground. */
  lightZenith: string;
  lightHorizon: string;
  lightGround: string;
  /** How strongly that sky lights the house, next to the sun. */
  skyLight: number;
  dirLight: string;
  sunIntensity: number;
  wallExternal: string;
  wallInternal: string;
  /** Roofs sit darker than the walls so the house reads as a house, not a box. */
  roofFlat: string;
  roofPitched: string;
  select: string;
  hover: string;
  addedEmissive: string;
  changedEmissive: string;
  agentPulseIntensity: number;
}

const LIGHT: ScenePaint = {
  background: "#e4edf4",
  skyZenith: "#a9c8e6",
  fog: "#e4edf4",
  // Mown grass: the house stands on a lot, not a sheet of paper.
  ground: "#7a8c69",
  gridCell: "#82936f",
  gridSection: "#8a9a77",
  lightZenith: "#b9d2ec",
  lightHorizon: "#eef3f6",
  lightGround: "#8e9a7e",
  skyLight: 0.8,
  dirLight: "#ffeedb",
  sunIntensity: 2.8,
  // Light render walls under a darker roof, 3:1 against the lawn.
  wallExternal: "#f0ebe2",
  wallInternal: "#ddd6ca",
  roofFlat: "#6d7277",
  roofPitched: "#7a4434",
  select: "#2563eb",
  hover: "#1d4ed8",
  addedEmissive: "#2563eb",
  changedEmissive: "#3b82f6",
  agentPulseIntensity: 0.55,
};

const DARK: ScenePaint = {
  background: "#0e1013",
  skyZenith: "#07080a",
  fog: "#0e1013",
  // Lawn at dusk: still grass, dark enough to sit under the dark studio.
  ground: "#2c3a26",
  gridCell: "#3a4a33",
  gridSection: "#4a5c41",
  lightZenith: "#9aa6b8",
  lightHorizon: "#b8bec6",
  lightGround: "#3a4634",
  skyLight: 0.8,
  dirLight: "#ffffff",
  sunIntensity: 1.75,
  wallExternal: "#d4d4d8",
  wallInternal: "#a1a1aa",
  roofFlat: "#52525b",
  roofPitched: "#6b3f32",
  select: "#60a5fa",
  hover: "#93c5fd",
  addedEmissive: "#60a5fa",
  changedEmissive: "#93c5fd",
  agentPulseIntensity: 0.62,
};

export function scenePaintFor(theme: ThemeId): ScenePaint {
  return theme === "dark" ? DARK : LIGHT;
}

export type SceneAgentKind = "added" | "changed" | "pulse" | "attention" | "select";

/** Emissive glow for elements Hearth just placed or touched. */
export function sceneAgentEmissive(
  paint: ScenePaint,
  kind: SceneAgentKind | undefined,
  selected: boolean,
  hovered: boolean,
): { emissive: string; intensity: number } {
  if (kind === "added") {
    return { emissive: paint.addedEmissive, intensity: paint.agentPulseIntensity };
  }
  if (kind === "changed") {
    return { emissive: paint.changedEmissive, intensity: paint.agentPulseIntensity * 0.85 };
  }
  if (kind === "pulse") {
    return { emissive: paint.select, intensity: 0.4 };
  }
  if (kind === "attention") {
    return { emissive: paint.select, intensity: 0.38 };
  }
  if (kind === "select") {
    return { emissive: paint.select, intensity: 0.5 };
  }
  if (selected) {
    return { emissive: paint.select, intensity: 0.35 };
  }
  if (hovered) return { emissive: paint.hover, intensity: 0.18 };
  return { emissive: "#000000", intensity: 0 };
}
