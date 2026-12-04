type PlanThemeId = "light" | "dark";
/** Drawn plan colors. Light and dark both meet label/stroke contrast on the canvas. */
interface PlanPaint {
  background: string;
  knockout: string;
  label: string;
  dim: string;
  accent: string;
  onAccent: string;
  wallExternalFill: string;
  wallInternalFill: string;
  wallStroke: string;
  wallLoadBearing: string;
  wallHover: string;
  wallContextExternal: string;
  wallContextInternal: string;
  door: string;
  doorContext: string;
  window: string;
  windowContext: string;
  symbolFill: string;
  gridMinor: string;
  gridMajor: string;
  boxFill: string;
  boxStroke: string;
  snap: string;
}

const LIGHT: PlanPaint = {
  background: "#ffffff",
  knockout: "#ffffff",
  label: "#18181b",
  dim: "#52525b",
  accent: "#2563eb",
  onAccent: "#ffffff",
  wallExternalFill: "#e4e4e7",
  wallInternalFill: "#f4f4f5",
  wallStroke: "#18181b",
  wallLoadBearing: "#3f3f46",
  wallHover: "#2563eb",
  wallContextExternal: "#71717a",
  wallContextInternal: "#a1a1aa",
  door: "#3f3f46",
  doorContext: "#71717a",
  window: "#2563eb",
  windowContext: "#71717a",
  symbolFill: "#f4f4f5",
  gridMinor: "rgba(9, 9, 11, 0.06)",
  gridMajor: "rgba(37, 99, 235, 0.12)",
  boxFill: "rgba(37, 99, 235, 0.08)",
  boxStroke: "#2563eb",
  snap: "#2563eb",
};

const DARK: PlanPaint = {
  background: "#0a0a0b",
  knockout: "#0a0a0b",
  label: "#fafafa",
  dim: "#d4d4d8",
  accent: "#60a5fa",
  onAccent: "#09090b",
  wallExternalFill: "#3f3f46",
  wallInternalFill: "#27272a",
  wallStroke: "#e4e4e7",
  wallLoadBearing: "#a1a1aa",
  wallHover: "#93c5fd",
  wallContextExternal: "#a1a1aa",
  wallContextInternal: "#71717a",
  door: "#e4e4e7",
  doorContext: "#a1a1aa",
  window: "#93c5fd",
  windowContext: "#71717a",
  symbolFill: "#131316",
  gridMinor: "rgba(255, 255, 255, 0.05)",
  gridMajor: "rgba(96, 165, 250, 0.12)",
  boxFill: "rgba(96, 165, 250, 0.1)",
  boxStroke: "#60a5fa",
  snap: "#60a5fa",
};

export function planPaintFor(theme: PlanThemeId): PlanPaint {
  return theme === "dark" ? DARK : LIGHT;
}

/** Canvas motion while Hearth is drawing. Zeroed when the person prefers less motion. */
export const PLAN_AGENT = {
  drawMs: 420,
  fadeMs: 260,
  cameraMs: 350,
  camera3dMs: 600,
} as const;

export function planAgentDurations(reducedMotion: boolean): {
  draw: number;
  fade: number;
  camera: number;
  camera3d: number;
} {
  if (reducedMotion) return { draw: 0, fade: 0, camera: 0, camera3d: 0 };
  return {
    draw: PLAN_AGENT.drawMs,
    fade: PLAN_AGENT.fadeMs,
    camera: PLAN_AGENT.cameraMs,
    camera3d: PLAN_AGENT.camera3dMs,
  };
}

export function planCssVars(theme: PlanThemeId): Record<string, string> {
  const p = planPaintFor(theme);
  return {
    "--plan-bg": p.background,
    "--plan-knockout": p.knockout,
    "--plan-label": p.label,
    "--plan-dim": p.dim,
    "--plan-accent": p.accent,
    "--plan-on-accent": p.onAccent,
    "--plan-wall-ext": p.wallExternalFill,
    "--plan-wall-int": p.wallInternalFill,
    "--plan-wall-stroke": p.wallStroke,
    "--plan-wall-lb": p.wallLoadBearing,
    "--plan-wall-hover": p.wallHover,
    "--plan-wall-ctx-ext": p.wallContextExternal,
    "--plan-wall-ctx-int": p.wallContextInternal,
    "--plan-door": p.door,
    "--plan-door-ctx": p.doorContext,
    "--plan-window": p.window,
    "--plan-window-ctx": p.windowContext,
    "--plan-symbol-fill": p.symbolFill,
  };
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}
