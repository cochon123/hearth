/** A section's line on the plan, and the geometry that goes with it: nothing else, so that the plan (which marks it) and the section (which is cut along it) can both read it. */
import type { Pt } from "./types";

export interface Dir {
  x: number;
  y: number;
}

/** A section on the plan: the line, its letter, and which side it looks at. */
export interface SectionLine {
  id: string;
  a: Pt;
  b: Pt;
  /** The side of the line (walking from `a` to `b`) the section looks at. Default `left`. */
  look?: "left" | "right";
}

/** The unit vector of a section's line, the way it looks, and its length. */
export function sectionDirs(s: SectionLine): { d: Dir; f: Dir; length: number } {
  const length = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const d = { x: (s.b.x - s.a.x) / length, y: (s.b.y - s.a.y) / length };
  // walking along d in the plan (y down), the left hand is (d.y, -d.x)
  const f = (s.look ?? "left") === "left" ? { x: d.y, y: -d.x } : { x: -d.y, y: d.x };
  return { d, f, length };
}
