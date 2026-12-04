import type { ExploreMaterialKey } from "../contracts";
import type { Solid, Vec3 } from "../place";
import { part } from "../place";
import { LOOK } from "../roles";
import { box, cylinder, insetPanel, slabWithHoles, tube, type SlabHole } from "../shapes";

export interface CaseOptions {
  /** Door leaves across the front. 0 leaves the front open (a bookcase). */
  doors?: number;
  /** On open bookcases the shelves and frame are separately selectable. */
  frameMaterial?: ExploreMaterialKey;
  frameSurface?: "body" | "accent";
  /** Stacked drawers instead of doors. */
  drawers?: number;
  /** Open shelves inside, not counting the bottom. */
  shelves?: number;
  plinth?: number;
  /** Slab on top, included in the height. Overhangs the doors toward +Z. */
  worktop?: number;
  /** Shorten the back of the carcass so seating fits under the worktop (-Z). */
  knee?: number;
  /** Island backs need visible joinery from the seating side too. */
  paneledBack?: boolean;
  /** A shallow utensil drawer above the door leaves. */
  topDrawer?: boolean;
  handle?: "bar" | "knob";
  /** Fixed hardware remains untagged when accent means the worktop. */
  handleSurface?: "body" | "accent" | null;
  radial?: number;
  /** Worktop finish. Defaults to the accent. */
  topMaterial?: ExploreMaterialKey;
  topSurface?: "body" | "accent";
  /** Local X/Z recesses keep inset sink bowls visible through the worktop. */
  openings?: readonly { minX: number; maxX: number; minZ: number; maxZ: number; ellipse?: SlabHole }[];
}

/**
 * A cupboard that fills `w × d × h` exactly. Doors sit behind a 3 mm shadow
 * gap; a worktop reaches the outer edge so it overhangs the doors without
 * leaving the element's box.
 */
export function cabinet(
  w: number,
  d: number,
  h: number,
  body: ExploreMaterialKey,
  accent: ExploreMaterialKey,
  opt: CaseOptions = {},
): Solid[] {
  const doors = opt.doors ?? 0;
  const drawers = opt.drawers ?? 0;
  const plinth = opt.plinth ?? 0;
  const topT = opt.worktop ?? 0;
  const knee = opt.knee ?? 0;
  const radial = opt.radial ?? 6;
  const solids: Solid[] = [];
  const carcD = Math.max(0.08, d - knee);
  const carcZ = knee / 2;
  const sideT = Math.min(0.02, w * 0.04);
  const backT = 0.012;
  const innerH = Math.max(0.05, h - plinth - topT);
  const innerY = plinth + innerH / 2;
  const capT = topT > 0 ? 0 : Math.min(.02, innerH * .08);
  const sideH = innerH - capT, sideY = plinth + sideH / 2;
  const frame = opt.frameMaterial ?? body;
  const frameSurface = opt.frameSurface ?? "body";

  if (plinth > 0) {
    const recess = Math.min(0.045, d * 0.08);
    solids.push(part(box(w - 0.012, plinth, carcD - recess * 2), [0, plinth / 2, carcZ], LOOK.dark, undefined, { uv: "planar" }));
  }

  solids.push(part(box(sideT, sideH, carcD), [-w / 2 + sideT / 2, sideY, carcZ], frame, frameSurface, { uv: "planar" }));
  solids.push(part(box(sideT, sideH, carcD), [w / 2 - sideT / 2, sideY, carcZ], frame, frameSurface, { uv: "planar" }));
  solids.push(part(box(w - sideT * 2, sideH, backT), [0, sideY, carcZ - carcD / 2 + backT / 2 + (opt.paneledBack ? .015 : 0)], frame, frameSurface, { uv: "planar" }));
  if (opt.paneledBack) {
    const panels = Math.max(2, Math.round(w / 0.6));
    const panelW = (w - 0.006 * (panels + 1)) / panels;
    for (let i = 0; i < panels; i += 1) {
      const x = -w / 2 + 0.006 + panelW / 2 + i * (panelW + 0.006);
      solids.push(part(insetPanel(panelW, innerH - 0.012, 0.016), [x, innerY, carcZ - carcD / 2 + 0.008], body, "body", { rotY: Math.PI, uv: "planar" }));
      if (i > 0) solids.push(part(box(.006, innerH - 0.012, .024), [x - panelW / 2 - 0.003, innerY, carcZ - carcD / 2 + .012], { ...LOOK.dark, color: "#85817b" }, undefined, { uv: "planar" }));
    }
  }
  if (topT <= 0) {
    solids.push(part(box(w, capT, carcD), [0, h - capT / 2, carcZ], body, "body", { uv: "planar" }));
  } else {
    solids.push(...worktop(w, d, h, topT, opt.topMaterial ?? accent, opt.openings, opt.topSurface ?? "accent"));
  }
  solids.push(part(box(w - sideT * 2, 0.016, carcD - backT), [0, plinth + 0.008, carcZ + backT / 2], body, "body", { uv: "planar" }));

  const frontZ = carcZ + carcD / 2;
  const gap = 0.003;
  const leafT = 0.016;
  // Doors sit back so a 20 mm worktop lip and the pull both stay inside the box.
  const leafZ = frontZ - 0.028;
  const drawerH = opt.topDrawer ? Math.min(0.15, innerH * 0.22) : 0;
  const openH = Math.max(0.04, innerH - gap * 2 - drawerH);
  const openW = w - sideT * 2;
  if (doors > 0 || drawers > 0) solids.push(part(box(openW, innerH - gap, 0.002), [0, innerY, leafZ - leafT / 2 - 0.002], LOOK.dark, undefined, { uv: "planar" }));
  if (drawerH > 0) {
    const y = h - topT - drawerH / 2 - gap;
    solids.push(part(box(openW - gap * 2, drawerH - gap, leafT), [0, y, leafZ], body, "body", { uv: "planar" }));
    solids.push(handle([0, y, leafZ + leafT / 2], Math.min(0.24, w * 0.25), accent, "bar", radial, false, opt.handleSurface));
  }

  if (drawers > 0) {
    const leafH = (openH - gap * (drawers - 1)) / drawers;
    for (let i = 0; i < drawers; i += 1) {
      const y = plinth + gap + leafH / 2 + i * (leafH + gap);
      solids.push(part(box(openW - gap * 2, leafH, leafT), [0, y, leafZ], body, "body", { uv: "planar" }));
      solids.push(handle([0, y, leafZ + leafT / 2], openW * 0.28, accent, opt.handle ?? "bar", radial, false, opt.handleSurface));
    }
  } else if (doors > 0) {
    const leafW = (openW - gap * (doors + 1)) / doors;
    for (let i = 0; i < doors; i += 1) {
      const x = -openW / 2 + gap + leafW / 2 + i * (leafW + gap);
      const y = innerY - drawerH / 2;
      solids.push(part(insetPanel(leafW, openH, leafT), [x, y, leafZ], body, "body", { uv: "planar" }));
      const side = i < doors / 2 ? 1 : -1;
      const hx = x + side * (leafW * 0.32);
      solids.push(handle([hx, y, leafZ + leafT / 2], Math.min(0.16, openH * 0.28), accent, opt.handle ?? "bar", radial, true, opt.handleSurface));
    }
  }

  const shelfCount = opt.shelves ?? 0;
  for (let i = 1; i <= shelfCount; i += 1) {
    const y = plinth + (innerH * i) / (shelfCount + 1);
    solids.push(part(box(openW + .002, 0.014, carcD - backT), [0, y, carcZ + backT / 2], body, "body", { uv: "planar" }));
  }

  return solids;
}

/** Real slab edges surround each bowl; no coplanar cover hides the recess. */
export function worktop(w: number, d: number, h: number, thickness: number, material: ExploreMaterialKey, openings: CaseOptions["openings"] = [], surface?: "body" | "accent"): Solid[] {
  const solids: Solid[] = [];
  if (openings.length > 0 && openings.every((o) => o.ellipse && o.minX > -w / 2 && o.maxX < w / 2 && o.minZ > -d / 2 && o.maxZ < d / 2)) {
    return [part(slabWithHoles(w, d, thickness, openings.map((o) => o.ellipse!), 64), [0, h - thickness / 2, 0], material, surface, { uv: "planar" })];
  }
  const xs = [...new Set([-w / 2, w / 2, ...openings.flatMap((o) => [Math.max(-w / 2, o.minX), Math.min(w / 2, o.maxX)])])].sort((a, b) => a - b);
  const zs = [...new Set([-d / 2, d / 2, ...openings.flatMap((o) => [Math.max(-d / 2, o.minZ), Math.min(d / 2, o.maxZ)])])].sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i += 1) for (let j = 1; j < zs.length; j += 1) {
    const x = (xs[i - 1]! + xs[i]!) / 2, z = (zs[j - 1]! + zs[j]!) / 2;
    if (openings.some((o) => x > o.minX && x < o.maxX && z > o.minZ && z < o.maxZ)) continue;
    const slabW = xs[i]! - xs[i - 1]!, slabD = zs[j]! - zs[j - 1]!;
    if (slabW < 0.001 || slabD < 0.001) continue;
    solids.push(part(box(slabW, thickness, slabD), [x, h - thickness / 2, z], material, surface, { uv: "planar" }));
  }
  return solids;
}

function handle(
  at: Vec3,
  length: number,
  material: ExploreMaterialKey,
  kind: "bar" | "knob",
  radial: number,
  vertical = false,
  surface: "body" | "accent" | null = "accent",
): Solid {
  if (kind === "knob") {
    return part(cylinder(0.012, 0.014, .02, radial, "z"), [at[0], at[1], at[2] + .004], material, surface ?? undefined);
  }
  const end = length / 2 - .005;
  const point = (offset: number, z: number): Vec3 => vertical ? [0, offset, z] : [offset, 0, z];
  const geo = tube([point(-end, -.008), point(-end, .012), point(end, .012), point(end, -.008)], .005, Math.max(5, radial - 2));
  return part(geo, at, material, surface ?? undefined);
}

export { handle };
