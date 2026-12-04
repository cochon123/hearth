/** Colour maths for the picker. Pure, so the picker's behaviour is testable without a pointer. */

export interface Hsv {
  /** Degrees, 0–360. */
  h: number;
  /** 0–1. */
  s: number;
  /** 0–1. */
  v: number;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** `#rgb` or `#rrggbb` (with or without the hash) to lower-case `#rrggbb`; null when it is not a colour. */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw
      .split("")
      .map((c) => c + c)
      .join("")
      .toLowerCase()}`;
  }
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw.toLowerCase()}` : null;
}

export function hexToHsv(hex: string): Hsv {
  const normal = normalizeHex(hex) ?? "#000000";
  const r = parseInt(normal.slice(1, 3), 16) / 255;
  const g = parseInt(normal.slice(3, 5), 16) / 255;
  const b = parseInt(normal.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = clamp01(s);
  const val = clamp01(v);
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const channel = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** Black or white, whichever reads on this colour (for a check mark on a swatch). */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  const normal = normalizeHex(hex) ?? "#000000";
  const lin = (offset: number) => {
    const c = parseInt(normal.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5);
  return luminance > 0.42 ? "#000000" : "#ffffff";
}

/** Curated starting colours: calm, lived-in, easy to live with. */
export const COLOR_SWATCHES: { name: string; hex: string }[] = [
  { name: "Warm white", hex: "#f1ece3" },
  { name: "Soft white", hex: "#f6f4ef" },
  { name: "Cream", hex: "#eadfc8" },
  { name: "Greige", hex: "#c9c0b3" },
  { name: "Stone", hex: "#a9a196" },
  { name: "Sage", hex: "#a4b49a" },
  { name: "Olive", hex: "#7d8458" },
  { name: "Sky", hex: "#a9cbe3" },
  { name: "Dusty blue", hex: "#7f9bb3" },
  { name: "Navy", hex: "#27385a" },
  { name: "Blush", hex: "#e6c4b8" },
  { name: "Terracotta", hex: "#c0694a" },
  { name: "Mustard", hex: "#d1a437" },
  { name: "Plum", hex: "#6b4559" },
  { name: "Charcoal", hex: "#3a3c40" },
  { name: "Black", hex: "#1c1c1e" },
];
