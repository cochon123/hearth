import type { ExploreMaterialKey } from "../contracts";
import type { Solid } from "../place";
import { part, unitHash } from "../place";
import { LOOK } from "../roles";
import { box, clothCover, cylinder, planterPot, roundedBox, sphere } from "../shapes";

/**
 * The small things of a lived-in house, each a few solids with its foot at
 * y = 0. Colours come from a fixed handful that sit well together, chosen by
 * the thing's name, so a room looks the same on every visit.
 */

const TEXTILES = ["#c9b99f", "#8a9a86", "#b9856e", "#7f93a8", "#d9cbb4", "#a3685a", "#6f7f6a"];
const CERAMICS = ["#e9e4da", "#c9c2b4", "#9fb0a8", "#d7b9a0"];
const FRUITS = ["#c4402b", "#e0a82e", "#7aa13c", "#d97a2b"];
const BOOKS = ["#936e58", "#557b77", "#b49b71", "#6c7382", "#a85d4b", "#3f5a6b"];

const pick = <T,>(list: readonly T[], id: string, salt: number): T => list[Math.floor(unitHash(id, salt) * list.length)]!;

export function textile(id: string, salt = 1): string {
  return pick(TEXTILES, id, salt);
}

/** A scatter cushion, plumped, leaning back by `lean` radians. */
export function cushion(id: string, size = 0.42, lean = -0.22): Solid[] {
  const look: ExploreMaterialKey = { look: unitHash(id, 3) > 0.6 ? "fabric-velvet" : unitHash(id, 3) > 0.25 ? "fabric-linen" : "fabric-boucle", color: textile(id) };
  return [part(roundedBox(size, size * 0.34, size * 0.9, size * 0.12, 2, size * 0.05), [0, size * 0.2, 0], look, undefined, { rotX: lean })];
}

/** A folded throw lying along an arm or the foot of a bed. */
export function throwBlanket(id: string, width = 0.5, length = 1.1): Solid[] {
  const color = textile(id, 7);
  return [
    part(clothCover(width, 0.035, length), [0, 0.02, 0], { look: "fabric-boucle", color }, undefined, { cast: false }),
    part(box(width * 0.98, 0.006, 0.05), [0, 0.04, length * 0.38], { look: "fabric-linen", color: "#efe9dc" }, undefined, { cast: false }),
  ];
}

/** Two to four books lying in a stack, each turned a little. */
export function bookStack(id: string, count = 3): Solid[] {
  const solids: Solid[] = [];
  let y = 0;
  for (let i = 0; i < count; i += 1) {
    const w = 0.2 + unitHash(id, 20 + i) * 0.07, d = 0.15 + unitHash(id, 30 + i) * 0.05, h = 0.025 + unitHash(id, 40 + i) * 0.02;
    solids.push(part(box(w, h, d), [(unitHash(id, 50 + i) - 0.5) * 0.02, y + h / 2, 0], { ...LOOK.books, color: pick(BOOKS, id, 60 + i) }, undefined, { rotY: (unitHash(id, 70 + i) - 0.5) * 0.5, uv: "planar" }));
    y += h;
  }
  return solids;
}

/** A shallow bowl of fruit. */
export function fruitBowl(id: string, radius = 0.14): Solid[] {
  const ceramic = { look: "ceramic-sanitary", color: pick(CERAMICS, id, 2) } as const;
  const solids: Solid[] = [part(planterPot(radius, radius * 0.5, 14), [0, 0, 0], ceramic)];
  const count = 4 + Math.floor(unitHash(id, 4) * 3);
  for (let i = 0; i < count; i += 1) {
    const ring = i < 3 ? 0.55 : 0, angle = i * 2.1 + unitHash(id, 5) * 6;
    solids.push(part(sphere(0.036 + unitHash(id, 8 + i) * 0.012, 8, 6), [Math.cos(angle) * radius * ring, radius * 0.34 + (i < 3 ? 0.012 : 0.05), Math.sin(angle) * radius * ring], { look: "lacquer", color: pick(FRUITS, id, 9 + i) }));
  }
  return solids;
}

/** A cutting board, a jar and a kettle: a kitchen worktop that is used. */
export function counterThings(id: string): Solid[] {
  const wood = { look: "timber-light" } as const;
  return [
    part(roundedBox(0.4, 0.02, 0.26, 0.006, 1), [0, 0.01, 0], wood, undefined, { rotY: (unitHash(id, 1) - 0.5) * 0.4, uv: "planar" }),
    part(cylinder(0.05, 0.05, 0.16, 12), [0.26, 0.08, -0.04], { look: "ceramic-sanitary", color: pick(CERAMICS, id, 3) }),
    part(cylinder(0.052, 0.052, 0.02, 12), [0.26, 0.17, -0.04], wood),
    part(cylinder(0.09, 0.1, 0.16, 14), [-0.3, 0.08, -0.05], LOOK.steel),
    part(cylinder(0.025, 0.045, 0.06, 12), [-0.3, 0.19, -0.05], LOOK.steel),
  ];
}

/** A mat to stand on: bathroom cotton or a coir doormat. */
export function mat(id: string, width: number, depth: number, kind: "bath" | "door"): Solid[] {
  const material: ExploreMaterialKey = kind === "bath" ? { look: "bedding", color: pick(["#cfd7d3", "#e5ddd0", "#bfc9cf"], id, 1) } : { look: "carpet", color: "#8b6b49" };
  return [part(roundedBox(width, 0.018, depth, 0.008, 1), [0, 0.009, 0], material, undefined, { cast: false, uv: "planar" })];
}

/** A wall lantern: back plate, glass box and a roof, glowing when the light goes. */
export function wallLantern(): Solid[] {
  return [
    part(box(0.09, 0.2, 0.02), [0, 0, 0.01], LOOK.black),
    part(box(0.1, 0.2, 0.1), [0, 0, 0.07], LOOK.glow, undefined, { cast: false, receive: false }),
    part(box(0.13, 0.025, 0.13), [0, 0.11, 0.07], LOOK.black),
    part(box(0.13, 0.02, 0.13), [0, -0.11, 0.07], LOOK.black),
    ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => part(box(0.012, 0.2, 0.012), [sx * 0.05, 0, 0.07 + sz * 0.05], LOOK.black))),
  ];
}
