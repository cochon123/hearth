import { MeshBasicMaterial, MultiplyBlending } from "three";

/**
 * X-ray colours follow the plan's ink: dark strokes on a light sheet, light
 * strokes on a dark one, so dimensions stay readable over any wall.
 */

export interface XrayPaint {
  line: string;
  halo: string;
  text: string;
  textHalo: string;
  accent: string;
  bearing: string;
  footing: string;
  steel: string;
  timber: string;
  lvl: string;
  postTimber: string;
  postSteel: string;
  info: string;
  good: string;
  warn: string;
  zone: string;
}

const STRUCTURE = {
  bearing: "#b98050", footing: "#948475", steel: "#6b91a8", timber: "#b58a55",
  lvl: "#be955f", postTimber: "#a87c50", postSteel: "#7893a4",
};

const LIGHT: XrayPaint = {
  line: "#18181b",
  halo: "#fafafa",
  text: "#18181b",
  textHalo: "#fafafa",
  accent: "#2563eb",
  ...STRUCTURE,
  info: "#2563eb",
  good: "#15803d",
  warn: "#c2410c",
  zone: "#2563eb",
};

const DARK: XrayPaint = {
  line: "#f4f4f5",
  halo: "#09090b",
  text: "#fafafa",
  textHalo: "#09090b",
  accent: "#60a5fa",
  ...STRUCTURE,
  info: "#60a5fa",
  good: "#4ade80",
  warn: "#fb923c",
  zone: "#60a5fa",
};

/** Physical floors and walls keep dark ink regardless of the surrounding app theme. */
export const SURFACE_INK: XrayPaint = { ...LIGHT };

/** Match architectural ink to the document theme, with a contrasting halo. */
export function xrayPaint(theme: "light" | "dark"): XrayPaint {
  return theme === "dark" ? DARK : LIGHT;
}

/** Multiply the lit scene: tint cannot add radiance, bloom or a night-time glow. */
export function structureMaterial(color: string, opacity: number, throughGrade = false): MeshBasicMaterial {
  return new MeshBasicMaterial({ color, opacity, transparent: true, blending: MultiplyBlending,
    premultipliedAlpha: true, depthWrite: false, depthTest: !throughGrade, toneMapped: false, fog: false });
}

/** AI notes use the same blue, green and amber in either document theme. */
export function toneColor(paint: XrayPaint, tone: "info" | "good" | "warn" | undefined): string {
  if (tone === "good") return paint.good;
  if (tone === "warn") return paint.warn;
  return paint.info;
}
