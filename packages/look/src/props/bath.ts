import { wallSurfaceFor } from "./mount";
import type { ExploreBuildContext } from "./contracts";
import type { PropFixture as PlumbingFixtureElement } from "./contracts";
import { specFor } from "./fixture-spec";
import { finishOf, fixtureMatrix, furnishingMatrix, part, type Solid, type Vec3 } from "./place";
import { Vector3 } from "three";
import { projectPointOnSegment } from "./geometry";
import { worktop } from "./furniture/case";
import { LOOK } from "./roles";
import { wallMount } from "./mount";
import { basin, box, curvedPanel, cylinder, qualityDetail, roundedBox, toiletShell, tube } from "./shapes";

/** Mixer with an arched spout, a separate lever and a chrome mounting foot. */
function tap(at: Vec3, height: number, ctx: ExploreBuildContext, id: string): Solid[] {
  const material = finishOf(ctx, id, "accent", LOOK.chrome);
  const radial = qualityDetail(ctx.quality, ctx.lite).radial;
  return [
    part(tube([[0, 0, 0], [0, height * 0.7, 0], [0, height, 0.04], [0, height * 0.8, 0.08]], 0.009, 8), at, material.material, material.surface),
    part(cylinder(0.023, 0.023, 0.01, radial), at, material.material, material.surface),
    part(box(0.045, 0.008, 0.014), [at[0] + 0.018, at[1] + height * 0.35, at[2]], material.material, material.surface),
  ];
}

/** Recessed sanitary shells instead of solid blocks; service points are invisible. */
export function fixtureSolids(el: PlumbingFixtureElement, ctx: ExploreBuildContext): Solid[] {
  const spec = specFor(el.fixtureType);
  const w = spec.widthMm / 1000, d = spec.depthMm / 1000, h = spec.heightMm / 1000;
  const radial = qualityDetail(ctx.quality, ctx.lite).radial * 2;
  const body = finishOf(ctx, el.id, "body", LOOK.ceramic);
  const accent = finishOf(ctx, el.id, "accent", LOOK.chrome);
  const solids: Solid[] = [];
  switch (el.fixtureType) {
    case "water-service": case "sewer-connection": return [];
    case "toilet": {
      const sides = qualityDetail(ctx.quality, ctx.lite).radial + 8;
      solids.push(part(toiletShell(w, d, h, sides), [0, 0, 0], body.material, "body"));
      solids.push(part(toiletShell(w, d, h, sides, true), [0, 0, 0], LOOK.white));
      // The loose study model needs a cistern enclosure, while an installed
      // pan shows only its flush plate above the ceramic.
      const hosted = Boolean(el.wallId) || backMeetsWall(el, ctx, d);
      const panel = hosted ? 0 : .065;
      if (panel) solids.push(part(roundedBox(w * .78, .79, panel, .01, 1), [0, .395, -d / 2 + panel / 2], body.material, "body"));
      const plateZ = -d / 2 + panel + .004, plateY = h + .30;
      solids.push(part(roundedBox(w * .55, .10, .009, .004, 1), [0, plateY, plateZ], accent.material, "accent"));
      solids.push(part(box(.049, .033, .006), [-.023, plateY, plateZ + .006], LOOK.steel));
      solids.push(part(box(.032, .033, .006), [.024, plateY, plateZ + .006], LOOK.steel));
      break;
    }
    case "lavatory": {
      const rim = h;
      // Pedestal leaves the bowl cavity visible from above.
      solids.push(part(cylinder(w * 0.11, w * 0.16, rim - .125, radial), [0, (rim - .125) / 2, 0], body.material, "body"));
      solids.push(part(basin(w, d, 0.16, radial), [0, rim - 0.16, 0], body.material, "body"));
      solids.push(...tap([0, rim, -d * .46], 0.12, ctx, el.id));
      if (el.wallId || backMeetsWall(el, ctx, d)) {
        const back = new Vector3(0, 0, -d / 2).applyMatrix4(fixtureMatrix(el.position, el.rotation, 0));
        const mount = { position: { x: back.x * 1000, y: back.z * 1000 }, wallId: el.wallId, offsetMm: el.offsetMm };
        const surface = wallSurfaceFor(ctx.facts, el.levelId, mount, el.elevationMm + spec.heightMm + 450, w * 780, 450);
        if (!surface) break;
        const local = fixtureMatrix(el.position, el.rotation, ctx.level.elevationMm + el.elevationMm).invert().multiply(wallMount(ctx, { ...mount, wallId: surface.wall.id }, el.elevationMm + spec.heightMm + 450));
        solids.push(part(box(w * 0.78, 0.45, 0.014), [local.elements[12]! + local.elements[8]! * .007, local.elements[13]!, local.elements[14]! + local.elements[10]! * .007], LOOK.mirror, undefined, { rotY: Math.atan2(local.elements[8]!, local.elements[10]!), cast: false, uv: "planar" }));
      }
      break;
    }
    case "kitchen-sink": case "utility-sink": {
      const utility = el.fixtureType === "utility-sink";
      const finish = finishOf(ctx, el.id, "body", utility ? LOOK.ceramic : LOOK.steel);
      const rim = h;
      const count = utility ? 1 : 2;
      for (let i = 0; i < count; i += 1) {
        solids.push(part(basin(w / count - 0.012, d * 0.84, 0.2, radial), [(i - (count - 1) / 2) * w / count, rim - 0.2 + (utility ? 0 : .003), d * 0.04], finish.material, "body"));
      }
      solids.push(...tap([0, rim, -d * (utility ? .3864 : .34)], 0.14, ctx, el.id));
      if (!utility && !hasCounter(el, ctx)) {
        const rx = (w / 2 - 0.012) * 0.43, rz = d * 0.84 * 0.43;
        const openings = [-1, 1].map((sign) => ({ minX: sign * w / 4 - rx, maxX: sign * w / 4 + rx, minZ: d * 0.04 - rz, maxZ: d * 0.04 + rz, ellipse: { x: sign * w / 4, z: d * 0.04, rx, rz, yaw: 0 } }));
        solids.push(...worktop(w, d, rim - 0.001, 0.036, LOOK.quartz, openings));
        // A standalone sink still needs physical support. Leave the carcase
        // open behind its doors so the bowl cavities are never filled by a box.
        const cabinetH = rim - .035, plinth = .06, panel = .018;
        for (const side of [-1, 1]) solids.push(part(box(panel, cabinetH - plinth, d - .02), [side * (w - panel - .02) / 2, plinth + (cabinetH - plinth) / 2, 0], LOOK.lacquer));
        solids.push(part(box(w - .04, cabinetH - plinth, panel), [0, plinth + (cabinetH - plinth) / 2, -d / 2 + panel], LOOK.lacquer));
        solids.push(part(box(w - .04, panel, d - .04), [0, plinth + panel / 2, 0], LOOK.lacquer));
        solids.push(part(box(w - .06, plinth, d - .07), [0, plinth / 2, -.015], LOOK.dark));
        for (const side of [-1, 1]) {
          solids.push(part(box(w / 2 - .012, cabinetH - plinth - .008, .02), [side * w / 4, plinth + (cabinetH - plinth) / 2, d / 2 - .01], LOOK.lacquer));
          solids.push(part(box(.012, .13, .014), [side * .035, cabinetH * .68, d / 2 + .003], LOOK.black));
        }
      }
      if (utility) for (const x of [-1, 1]) {
        solids.push(part(box(.028, .04, d * .78), [x * w * .37, rim - .16, 0], LOOK.steel));
        for (const z of [-1, 1]) solids.push(part(box(0.028, rim - 0.15, 0.028), [x * w * 0.37, (rim - 0.15) / 2, z * d * 0.36], LOOK.steel));
      }
      break;
    }
    case "shower": {
      solids.push(part(roundedBox(w, 0.045, d, 0.008, 1), [0, 0.0225, 0], LOOK.ceramic));
      solids.push(part(box(w, h - .035, .02), [0, (h + .035) / 2, -d / 2 + .01], LOOK.ceramic));
      const glass = finishOf(ctx, el.id, "body", LOOK.glass);
      solids.push(part(box(0.008, h - 0.045, d - .028), [-w / 2 + 0.015, (h + 0.045) / 2, .006], glass.material, "body", { cast: false, uv: "planar" }));
      solids.push(part(box(w * 0.65, h - 0.045, 0.008), [-w * .175 + .019, (h + 0.045) / 2, d / 2 - 0.012], glass.material, "body", { cast: false, uv: "planar" }));
      const rodBottom = h * .18, rodTop = h - .085;
      solids.push(part(cylinder(0.009, 0.009, rodTop - rodBottom, radial), [w * .22, (rodTop + rodBottom) / 2, -d / 2 + .03], accent.material, "accent"));
      for (const y of [h * .25, h * .85]) solids.push(part(cylinder(.012, .012, .035, 8, "z"), [w * .22, y, -d / 2 + .0175], accent.material, "accent"));
      solids.push(part(tube([[0, 0, 0], [0, 0.06, 0], [0, 0.06, 0.18]], 0.012, 4), [w * 0.22, h - 0.09, -d / 2 + 0.03], accent.material, "accent"));
      solids.push(part(cylinder(0.08, 0.08, 0.012, radial), [w * 0.22, h - 0.045, -d / 2 + 0.21], accent.material, "accent"));
      solids.push(part(cylinder(0.032, 0.032, .06, 8, "z"), [w * 0.22, h * 0.45, -d / 2 + .03], accent.material, "accent"));
      solids.push(part(cylinder(0.035, 0.035, 0.004, 8), [0, .046, 0], LOOK.steel));
      break;
    }
    case "bathtub": {
      solids.push(part(basin(w, d, h * 0.83, radial * 2), [0, 0, 0], body.material, "body"));
      solids.push(...tap([-w * .25, h * .83, -d * .39], h * 0.16, ctx, el.id));
      solids.push(part(cylinder(0.026, 0.026, 0.004, 8), [0, h * 0.212, 0], LOOK.chrome));
      break;
    }
    case "dishwasher": case "washing-machine": {
      const washer = el.fixtureType === "washing-machine";
      const face = finishOf(ctx, el.id, "body", washer ? LOOK.white : LOOK.steel);
      solids.push(part(roundedBox(w, h, d - .01, 0.008, 1), [0, h / 2, -.005], face.material, "body"));
      solids.push(part(box(w - 0.016, h - 0.025, 0.012), [0, h / 2, d / 2 - 0.006], face.material, "body", { uv: "planar" }));
      solids.push(part(box(w * 0.92, h * 0.085, 0.006), [0, h * 0.9, d / 2 + 0.001], LOOK.dark));
      solids.push(part(cylinder(0.021, 0.021, 0.008, 8, "z"), [w * 0.25, h * 0.9, d / 2 + 0.002], accent.material, "accent"));
      if (washer) {
        solids.push(part(cylinder(w * 0.245, w * 0.245, 0.008, radial, "z"), [0, h * 0.44, d / 2 + 0.002], accent.material, "accent"));
        solids.push(part(cylinder(w * 0.19, w * 0.19, 0.01, radial, "z"), [0, h * 0.44, d / 2 + 0.003], LOOK.screen));
      } else solids.push(part(box(w * 0.56, 0.016, 0.014), [0, h * 0.77, d / 2 + 0.001], accent.material, "accent"));
      break;
    }
    case "water-heater": {
      const tank = finishOf(ctx, el.id, "body", LOOK.white);
      solids.push(part(cylinder(w / 2, w / 2, h - 0.05, radial), [0, (h - 0.05) / 2, 0], tank.material, "body"));
      for (const x of [-1, 1]) solids.push(part(cylinder(0.016, 0.016, 0.05, 8), [x * w * 0.22, h - 0.025, 0], accent.material, "accent"));
      solids.push(part(curvedPanel(w / 2, w * .3, h * .22, .012), [0, h * .35, w / 2 + .003], LOOK.dark));
      break;
    }
    case "hose-bib": {
      const bib = finishOf(ctx, el.id, "body", LOOK.brass);
      solids.push(part(cylinder(0.025, 0.025, .012, 8, "z"), [0, 0.04, -d / 2 + .006], bib.material, "body"));
      solids.push(part(tube([[0, 0, 0], [0, 0, d * 0.55], [0, -0.022, d * 0.66]], 0.012, 4), [0, 0.04, -d / 2 + 0.01], bib.material, "body"));
      solids.push(part(box(0.06, 0.012, 0.012), [0, 0.06, 0], accent.material, "accent"));
      solids.push(part(cylinder(.004, .004, .015, 6), [0, .054, 0], accent.material, "accent"));
      break;
    }
    case "floor-drain": {
      const grate = finishOf(ctx, el.id, "body", LOOK.steel);
      solids.push(part(box(w, 0.003, d), [0, 0.0015, 0], grate.material, "body"));
      for (let i = 0; i < 5; i += 1) solids.push(part(box(w * 0.75, 0.002, d * 0.05), [0, 0.004, (i - 2) * d * 0.14], LOOK.dark));
      break;
    }
  }
  return solids;
}

function hasCounter(el: PlumbingFixtureElement, ctx: ExploreBuildContext): boolean {
  const point = new Vector3(el.position.x / 1000, 0, el.position.y / 1000);
  for (const candidate of ctx.facts.furniture) {
    if (candidate.levelId !== el.levelId || !["base-cabinet", "kitchen-island"].includes(candidate.objectType)) continue;
    const local = point.clone().applyMatrix4(furnishingMatrix(candidate.position, candidate.rotation, 0).invert());
    if (Math.abs(local.x) <= candidate.widthMm / 2000 && Math.abs(local.z) <= candidate.depthMm / 2000 && Math.abs(candidate.elevationMm + candidate.heightMm - el.elevationMm - specFor(el.fixtureType).heightMm) <= 50) return true;
  }
  return false;
}

function backMeetsWall(el: PlumbingFixtureElement, ctx: ExploreBuildContext, depth: number): boolean {
  const back = new Vector3(0, 0, -depth / 2).applyMatrix4(fixtureMatrix(el.position, el.rotation, 0));
  for (const wall of ctx.facts.walls) {
    if (wall.levelId !== el.levelId) continue;
    const p = projectPointOnSegment({ x: back.x * 1000, y: back.z * 1000 }, wall.a, wall.b);
    if (p.onSegment && Math.abs(p.distanceMm - wall.thicknessMm / 2) < 80) return true;
  }
  return false;
}
