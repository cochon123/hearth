import type { PropFurniture as FurnishingElement } from "../contracts";
import type { ExploreBuildContext } from "../contracts";
import type { Solid } from "../place";
import { finishOf, part, unitHash } from "../place";
import { LOOK, furnishingRoleFallbacks } from "../roles";
import { basin, box, cylinder, qualityDetail, roundedBox, taperedLeg } from "../shapes";

/** Tables and desks. Tops carry the body finish; legs carry the accent. */
export function tableSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const top = finishOf(ctx, el.id, "body", roles.body);
  const legs = finishOf(ctx, el.id, "accent", roles.accent);
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  const type = el.objectType;
  if (type === "outdoor-table") return slatTable(w, d, h, top, legs, detail.radial);
  if (type === "desk") return desk(w, d, h, top, legs, detail.radial);
  const topT = type === "coffee-table" ? 0.032 : 0.036;
  const solids = fourLegs(w, d, h - topT, legs.material, legs.surface, detail.radial, type === "coffee-table" ? 0.06 : 0.05);
  solids.push(part(roundedBox(w, topT, d, 0.008, 1), [0, h - topT / 2, 0], top.material, top.surface, { uv: "planar" }));
  if (type === "coffee-table" || type === "console-table" || type === "entry-console") {
    const shelfY = (h - topT) * 0.38;
    const inset = type === "coffee-table" ? .06 : .05;
    solids.push(part(box(w - inset * 2 + .03, 0.016, d - inset * 2 + .03), [0, shelfY, 0], legs.material, legs.surface, { uv: "planar" }));
  }
  if (detail.decor && (type === "coffee-table" || type === "dining-table-4" || type === "dining-table-6" || type === "console-table" || type === "entry-console")) {
    if (unitHash(el.id, 3) > 0.35) {
      const bowl = { material: LOOK.ceramic, surface: undefined };
      solids.push(part(basin(0.18, 0.18, 0.05, detail.radial), [w * 0.16, h, d * 0.08], bowl.material, bowl.surface));
    }
  }
  return solids;
}

function slatTable(
  w: number,
  d: number,
  h: number,
  top: { material: Solid["material"]; surface: "body" | "accent" },
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const topT = 0.028;
  const solids = fourLegs(w, d, h - topT, legs.material, legs.surface, radial, 0.06);
  for (const side of [-1, 1]) solids.push(part(box(.04, .035, d - .04), [side * (w / 2 - .06), h - topT - .016, 0], legs.material, legs.surface));
  const slats = 5;
  const gap = 0.014;
  const slatD = (d - gap * (slats + 1)) / slats;
  for (let i = 0; i < slats; i += 1) {
    const z = -d / 2 + gap + slatD / 2 + i * (slatD + gap);
    solids.push(part(box(w, topT, slatD), [0, h - topT / 2, z], top.material, top.surface, { uv: "planar" }));
  }
  const braceY = (h - topT) * .45;
  for (const side of [-1, 1]) solids.push(part(box(.03, .02, d - .09), [side * (w / 2 - .06), braceY, 0], legs.material, legs.surface));
  solids.push(part(box(w - .09, 0.02, 0.04), [0, braceY, 0], legs.material, legs.surface, { uv: "planar" }));
  return solids;
}

function desk(
  w: number,
  d: number,
  h: number,
  top: { material: Solid["material"]; surface: "body" | "accent" },
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const topT = 0.034;
  const solids: Solid[] = [];
  const pedW = Math.min(0.42, w * 0.32);
  const pedH = h - topT;
  const pedD = d - 0.06;
  solids.push(part(box(pedW, pedH, pedD), [w / 2 - pedW / 2 - 0.02, pedH / 2, 0], legs.material, legs.surface, { uv: "planar" }));
  for (let i = 0; i < 3; i += 1) {
    const y = 0.08 + (pedH * (i + 0.5)) / 3;
    solids.push(
      part(cylinder(0.006, 0.006, pedW * 0.45, radial, "x"), [w / 2 - pedW / 2 - 0.02, y, pedD / 2 + 0.004], legs.material, legs.surface),
    );
  }
  solids.push(part(taperedLeg(h - topT, 0.03, 0.02, radial), [-w / 2 + 0.06, (h - topT) / 2, -d / 2 + 0.06], legs.material, legs.surface));
  solids.push(part(taperedLeg(h - topT, 0.03, 0.02, radial), [-w / 2 + 0.06, (h - topT) / 2, d / 2 - 0.06], legs.material, legs.surface));
  solids.push(part(box(w * 0.55, 0.28, 0.016), [-w * 0.08, h - topT - .14, -d / 2 + 0.03], legs.material, legs.surface, { uv: "planar" }));
  solids.push(part(roundedBox(w, topT, d, 0.006, 1), [0, h - topT / 2, 0], top.material, top.surface, { uv: "planar" }));
  return solids;
}

function fourLegs(
  w: number,
  d: number,
  height: number,
  material: Solid["material"],
  surface: "body" | "accent",
  radial: number,
  inset: number,
): Solid[] {
  const geo = taperedLeg(height, 0.032, 0.02, radial);
  const solids: Solid[] = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solids.push(part(geo, [sx * (w / 2 - inset), height / 2, sz * (d / 2 - inset)], material, surface));
    }
  }
  return solids;
}
