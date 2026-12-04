import { Matrix4 } from "three";
import { equipmentFootprintMm } from "./equipment";
import type { PropHvac as HvacEquipmentElement, PropHvac as HvacRegisterElement, PropHvac as HvacThermostatElement } from "./contracts";
import type { ExploreBuildContext, ExplorePropBuilder } from "./contracts";
import { compose, finishOf, furnishingMatrix, part, placedMatrix, roomIdAt, type Solid } from "./place";
import { finishedCeilingM } from "./mount";
import { wallMount } from "./mount";
import { LOOK } from "./roles";
import { box, cylinder, roundedBox, taperedBox, torus } from "./shapes";

/** Grille slots are geometry so they remain visible without downloading textures. */
function grille(w: number, h: number, material: Solid["material"], z = 0.008, surface: "body" | "accent" = "accent"): Solid[] {
  const solids = [part(box(w, h, 0.006), [0, 0, z], material, surface)];
  const count = Math.max(3, Math.min(8, Math.floor(h / 0.025)));
  for (let i = 0; i < count; i += 1) solids.push(part(box(w * 0.82, h / (count * 3), 0.002), [0, (i - (count - 1) / 2) * h / (count + 1), z + 0.004], LOOK.dark));
  return solids;
}

/** Visible HVAC appliances, leaving ducts and zones for the architect overlay. */
export function buildHvac(el: HvacEquipmentElement | HvacRegisterElement | HvacThermostatElement, ctx: ExploreBuildContext): ReturnType<ExplorePropBuilder> {
  const body = finishOf(ctx, el.id, "body", LOOK.white);
  const accent = finishOf(ctx, el.id, "accent", LOOK.steel);
  let solids: Solid[];
  let matrix;
  if (el.kind === "hvac.thermostat") {
    solids = [part(box(0.095, 0.09, 0.018), [0, 0, 0.009], body.material, "body"), part(box(0.065, 0.035, 0.004), [0, 0.013, 0.02], LOOK.screen), part(cylinder(0.009, 0.009, 0.006, 8, "z"), [0, -0.023, 0.022], accent.material, "accent")];
    matrix = wallMount(ctx, el, el.mountHeightMm);
  } else if (el.kind === "hvac.register") {
    const [w, h] = el.sizeMm.map((mm) => mm / 1000);
    solids = grille(w!, h!, finishOf(ctx, el.id, "body", LOOK.steel).material, 0.005, "body");
    const rim = Math.min(0.009, w! * 0.04, h! * 0.08);
    for (const sign of [-1, 1]) {
      solids.push(part(box(w!, rim, 0.003), [0, sign * (h! - rim) / 2, 0.008], accent.material, "accent"));
      solids.push(part(box(rim, h! - rim * 2, 0.003), [sign * (w! - rim) / 2, 0, 0.008], accent.material, "accent"));
    }
    if (el.registerType.endsWith("wall")) {
      for (const solid of solids) solid.at[2] -= .002;
      matrix = wallMount(ctx, el, el.elevationMm, false, el.sizeMm[0], el.sizeMm[1]);
    } else {
      // Rotate a vertical grille to face up from the floor, or down from the ceiling.
      const ceiling = el.registerType.endsWith("ceiling");
      const nominal = (ctx.level.elevationMm + el.elevationMm) / 1000;
      const floor = ctx.level.elevationMm * .001 + (roomIdAt(ctx.facts, el.levelId, el.position.x, el.position.y) ? .02 : 0);
      const mounted = ceiling ? finishedCeilingM(ctx, el.position) + .002 : Math.max(nominal, floor) - .002;
      matrix = placedMatrix([el.position.x / 1000, mounted, el.position.y / 1000], 0);
      matrix.multiply(new Matrix4().makeRotationX(ceiling ? Math.PI / 2 : -Math.PI / 2));
    }
  } else {
    const [width, depth] = equipmentFootprintMm(el.equipmentType);
    const w = width / 1000, d = depth / 1000;
    const type = el.equipmentType;
    const h = type.includes("outdoor") ? 0.9 : type === "exhaust-fan" ? 0.18 : type === "mini-split-indoor" ? 0.3 : type === "range-hood" ? 0.55 : 1.4;
    solids = [part(roundedBox(w, h, d - 0.018, 0.008, 1), [0, h / 2, -0.009], body.material, "body")];
    const ventH = type === "mini-split-indoor" ? h * 0.2 : h * 0.4;
    solids.push(...grille(w * 0.86, ventH, accent.material, d / 2 - .015).map((s) => ({ ...s, at: [s.at[0], s.at[1] + h * 0.3, s.at[2]] as [number, number, number] })));
    if (type.includes("outdoor")) {
      const r = Math.min(w * 0.29, h * 0.26);
      const radial = ctx.quality === "smooth" ? 24 : 40;
      solids.push(part(cylinder(r, r, .018, radial, "z"), [0, h * 0.68, d / 2 - .009], LOOK.dark));
      solids.push(part(cylinder(0.03, 0.03, 0.016, 8, "z"), [0, h * 0.68, d / 2 + .006], accent.material, "accent"));
      for (const scale of [.48, .75, 1]) solids.push(part(torus(r * scale, .003, 4, radial), [0, h * .68, d / 2 + .014], accent.material, "accent", { rotX: Math.PI / 2 }));
      for (let i = 0; i < 6; i++) solids.push(part(box(r * 2, .004, .005), [0, h * .68, d / 2 + .015], accent.material, "accent", { rotZ: i * Math.PI / 6 }));
    }
    if (type === "range-hood") {
      const canopy = finishOf(ctx, el.id, "body", LOOK.steel);
      const slope = d * .54 / .15, tilt = -Math.atan(slope), cos = Math.cos(tilt), sin = Math.sin(tilt);
      solids = [
        part(taperedBox(w, 0.15, d, 0.46, true), [0, 0.075, 0], canopy.material, "body"),
        part(box(w * 0.4, h - 0.15, d * 0.42), [0, 0.15 + (h - 0.15) / 2, -d * 0.27], canopy.material, "body"),
        ...grille(w * .82, .04, accent.material, .003).map(s => ({ ...s, rotX: tilt, at: [s.at[0], .025 + s.at[1] * cos - s.at[2] * sin, d / 2 - slope * .025 + s.at[1] * sin + s.at[2] * cos] as [number, number, number] })),
      ];
    }
    if (el.wallId && !type.includes("outdoor")) {
      for (const solid of solids) solid.at[2] += d / 2;
      matrix = wallMount(ctx, el, el.elevationMm);
    } else {
      const position = el.position;
      const lift = roomIdAt(ctx.facts, el.levelId, position.x, position.y) ? 20 : 0;
      const support = type.includes("outdoor") ? ctx.groundAtMm?.(position) : undefined;
      matrix = furnishingMatrix(position, el.rotation, (support ?? ctx.level.elevationMm + lift) + el.elevationMm);
    }
  }
  return compose(solids, [], matrix, el.id, el.levelId, "device");
}
