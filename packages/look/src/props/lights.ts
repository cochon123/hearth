import type { PropFurniture as FurnishingElement } from "./contracts";
import type { ExploreBuildContext, ExploreMaterialKey } from "./contracts";
import type { LocalLight, Solid } from "./place";
import { finishOf, part } from "./place";
import { LOOK, furnishingRoleFallbacks } from "./roles";
import { cylinder, qualityDetail, shade, sphere, tube } from "./shapes";

/** Warm bulb shared by lamps and ceiling lights. */
export const LAMP_COLOR = "#ffd9a8";

export function lampSolids(el: FurnishingElement, ctx: ExploreBuildContext): { solids: Solid[]; lights: LocalLight[] } {
  const roles = furnishingRoleFallbacks(el.objectType);
  const shadeMat = finishOf(ctx, el.id, "accent", LOOK.shade);
  const base = finishOf(ctx, el.id, "body", roles.body);
  const w = el.widthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  if (el.objectType === "floor-lamp") return floorLamp(w, h, shadeMat, base, detail.radial);
  if (el.objectType === "desk-lamp") return deskLamp(w, h, shadeMat, base, detail.radial);
  return tableLamp(w, h, shadeMat, base, detail.radial);
}

function floorLamp(
  w: number,
  h: number,
  shadeMat: { material: ExploreMaterialKey; surface: "body" | "accent" },
  base: { material: ExploreMaterialKey; surface: "body" | "accent" },
  radial: number,
): { solids: Solid[]; lights: LocalLight[] } {
  const shadeH = Math.min(0.28, h * 0.2);
  const shadeR = Math.min(w * 0.42, 0.18);
  const stemH = h - .038;
  const solids: Solid[] = [
    part(cylinder(shadeR * 0.7, shadeR * 0.85, 0.02, radial), [0, 0.01, 0], base.material, base.surface),
    part(cylinder(0.012, 0.014, stemH, radial), [0, 0.02 + stemH / 2, 0], base.material, base.surface),
    part(shade(shadeR, shadeR * 0.62, shadeH, radial), [0, h - shadeH / 2 - 0.01, 0], shadeMat.material, shadeMat.surface, { cast: true }),
    part(cylinder(0.03, 0.03, 0.01, radial), [0, h - shadeH * 0.55, 0], LOOK.glow, undefined, { cast: false, receive: false }),
    ...shadeSupport(shadeR * .62, h - .018, 0, base),
  ];
  return {
    solids,
    lights: [{ at: [0, h - shadeH * 0.55, 0], color: LAMP_COLOR, intensity: 1, distance: 6 }],
  };
}

function tableLamp(
  w: number,
  h: number,
  shadeMat: { material: ExploreMaterialKey; surface: "body" | "accent" },
  base: { material: ExploreMaterialKey; surface: "body" | "accent" },
  radial: number,
): { solids: Solid[]; lights: LocalLight[] } {
  const shadeH = h * 0.42;
  const shadeR = Math.min(w * 0.46, 0.12);
  const baseH = h - shadeH - 0.02;
  const solids: Solid[] = [
    part(cylinder(shadeR * 0.55, shadeR * 0.7, baseH, radial), [0, baseH / 2, 0], base.material, base.surface),
    part(shade(shadeR, shadeR * 0.7, shadeH, radial), [0, baseH + shadeH / 2, 0], shadeMat.material, shadeMat.surface),
    part(sphere(0.02, radial, 4), [0, baseH + shadeH * 0.45, 0], LOOK.glow, undefined, { cast: false, receive: false }),
    part(cylinder(.006, .006, shadeH - .006, 6), [0, baseH + (shadeH - .006) / 2, 0], base.material, base.surface),
    ...shadeSupport(shadeR * .7, baseH + shadeH - .006, 0, base),
  ];
  return {
    solids,
    lights: [{ at: [0, baseH + shadeH * 0.45, 0], color: LAMP_COLOR, intensity: 0.7, distance: 4.5 }],
  };
}

function deskLamp(
  w: number,
  h: number,
  shadeMat: { material: ExploreMaterialKey; surface: "body" | "accent" },
  base: { material: ExploreMaterialKey; surface: "body" | "accent" },
  radial: number,
): { solids: Solid[]; lights: LocalLight[] } {
  const shadeH = Math.min(0.1, h * 0.24);
  const reach = Math.min(w * 0.22, 0.045);
  const shadeR = Math.min(0.06, w * 0.28);
  const armY = h - shadeH * 0.55;
  const solids: Solid[] = [
    part(cylinder(w * 0.36, w * 0.4, 0.02, radial), [0, 0.01, 0], base.material, base.surface),
    part(tube([[0, 0.02, 0], [0, h * 0.45, -reach], [0, armY, reach]], 0.009, 5), [0, 0, 0], base.material, base.surface),
    part(sphere(0.016, radial, 4), [0, h * 0.45, -reach], base.material, base.surface),
    part(shade(shadeR, shadeR * 0.55, shadeH, radial), [0, h - shadeH / 2, reach], shadeMat.material, shadeMat.surface),
    part(cylinder(0.018, 0.018, 0.008, radial), [0, h - shadeH * 0.7, reach], LOOK.glow, undefined, { cast: false, receive: false }),
    part(cylinder(.006, .006, h - .006 - armY, 6), [0, (h - .006 + armY) / 2, reach], base.material, base.surface),
    ...shadeSupport(shadeR * .55, h - .006, reach, base),
  ];
  return { solids, lights: [{ at: [0, h - shadeH * 0.7, reach], color: LAMP_COLOR, intensity: 0.6, distance: 4 }] };
}

function shadeSupport(radius: number, y: number, z: number, base: { material: ExploreMaterialKey; surface: "body" | "accent" }): Solid[] {
  return ["x", "z"].map(axis => part(cylinder(.003, .003, radius * 2, 6, axis as "x" | "z"), [0, y, z], base.material, base.surface));
}
