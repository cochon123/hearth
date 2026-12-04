/** Per-system accent colors, one distinct hue per system. Blue is reserved
 * for selection, so no system uses it. Unknown systems fall back to gray. */
const SYSTEM_ACCENTS = {
  architecture: "#8b5cf6",
  structure: "#f97316",
  furnishings: "#ec4899",
  plumbing: "#06b6d4",
  electrical: "#ca8a04",
  hvac: "#16a34a",
  "build-sheet": "#e0aa68",
} as const;

type SystemAccentId = keyof typeof SYSTEM_ACCENTS;

const DEFAULT_SYSTEM_ACCENT = "#a1a1aa";

export function systemAccent(systemId: string): string {
  if (systemId in SYSTEM_ACCENTS) {
    return SYSTEM_ACCENTS[systemId as SystemAccentId];
  }
  return DEFAULT_SYSTEM_ACCENT;
}

export function systemAccentFill(systemId: string, alpha = 0.18): string {
  const hex = systemAccent(systemId);
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
