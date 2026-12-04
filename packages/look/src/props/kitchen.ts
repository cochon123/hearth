import type { PropFurniture as FurnishingElement } from "./contracts";
import type { ExploreBuildContext } from "./contracts";
import type { Solid } from "./place";
import { finishOf, fixtureMatrix, furnishingMatrix, part } from "./place";
import { Vector3 } from "three";
import { specFor } from "./fixture-spec";
import { LOOK, furnishingRoleFallbacks } from "./roles";
import { box, cylinder, qualityDetail, torus } from "./shapes";
import { cabinet, type CaseOptions } from "./furniture/case";

/** Kitchen cupboards and the appliances that sit in the run. */
export function kitchenSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const body = finishOf(ctx, el.id, "body", roles.body);
  const fixedHandles = el.objectType === "base-cabinet" || el.objectType === "kitchen-island";
  const handles = fixedHandles ? { material: LOOK.black, surface: "accent" as const } : finishOf(ctx, el.id, "accent", roles.accent);
  const top = finishOf(ctx, el.id, "accent", LOOK.quartz);
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  switch (el.objectType) {
    case "base-cabinet":
      return cabinet(w, d, h, body.material, handles.material, {
        doors: w > 0.55 ? 2 : 1,
        plinth: 0.1,
        worktop: 0.036,
        topMaterial: top.material,
        topSurface: "accent",
        handleSurface: null,
        radial: detail.radial,
        openings: sinkOpenings(el, ctx),
      });
    case "wall-cabinet":
      return cabinet(w, d, h, body.material, handles.material, {
        doors: w > 0.5 ? 2 : 1,
        radial: detail.radial,
      });
    case "tall-cabinet":
      return cabinet(w, d, h, body.material, handles.material, {
        doors: 2,
        plinth: 0.08,
        radial: detail.radial,
      });
    case "kitchen-island":
      return cabinet(w, d, h, body.material, handles.material, {
        doors: 2,
        plinth: 0.1,
        worktop: 0.04,
        knee: Math.min(0.22, d * 0.28),
        paneledBack: true,
        topDrawer: true,
        topMaterial: top.material,
        topSurface: "accent",
        handleSurface: null,
        radial: detail.radial,
        openings: sinkOpenings(el, ctx),
      });
    case "refrigerator":
      return fridge(w, d, h, body, handles, detail.radial);
    case "range":
      return range(w, d, h, body, finishOf(ctx, el.id, "accent", LOOK.steel), detail.radial);
    case "microwave":
      return microwave(w, d, h, body, handles);
    default:
      return [];
  }
}

/** Cut only overlapping bowls at this counter's height, without moving either element. */
function sinkOpenings(el: FurnishingElement, ctx: ExploreBuildContext): CaseOptions["openings"] {
  const openings: NonNullable<CaseOptions["openings"]>[number][] = [];
  const inverse = furnishingMatrix(el.position, el.rotation, el.elevationMm).invert();
  const w = el.widthMm / 1000, d = el.depthMm / 1000;
  const point = new Vector3();
  for (const fixture of ctx.facts.fixtures) {
    if (fixture.levelId !== el.levelId || fixture.fixtureType !== "kitchen-sink") continue;
    const spec = specFor(fixture.fixtureType);
    if (Math.abs(fixture.elevationMm + spec.heightMm - el.elevationMm - el.heightMm) > 50) continue;
    const matrix = inverse.clone().multiply(fixtureMatrix(fixture.position, fixture.rotation, fixture.elevationMm));
    for (const sign of [-1, 1]) {
      const cx = sign * spec.widthMm / 4000;
      const hw = (spec.widthMm / 2000 - 0.012) * 0.43;
      const hd = spec.depthMm / 1000 * 0.84 * 0.43;
      const cut = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
      for (const x of [-hw, hw]) for (const z of [-hd, hd]) {
        point.set(cx + x, 0, spec.depthMm / 1000 * 0.04 + z).applyMatrix4(matrix);
        cut.minX = Math.min(cut.minX, point.x); cut.maxX = Math.max(cut.maxX, point.x);
        cut.minZ = Math.min(cut.minZ, point.z); cut.maxZ = Math.max(cut.maxZ, point.z);
      }
      point.set(cx, 0, spec.depthMm / 1000 * 0.04).applyMatrix4(matrix);
      if (cut.maxX > -w / 2 && cut.minX < w / 2 && cut.maxZ > -d / 2 && cut.minZ < d / 2) openings.push({ ...cut, ellipse: { x: point.x, z: point.z, rx: hw, rz: hd, yaw: Math.atan2(matrix.elements[8]!, matrix.elements[0]!) } });
    }
  }
  return openings;
}

function fridge(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  handles: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const solids: Solid[] = [];
  solids.push(part(box(w, h, d - .018), [0, h / 2, -.009], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(w - 0.026, h - 0.012, 0.004), [0, h / 2, d / 2 - 0.018], LOOK.dark, undefined, { uv: "planar" }));
  const freezerH = h * 0.28;
  const gap = 0.004;
  solids.push(part(box(w - 0.03, freezerH - gap, 0.02), [0, h - freezerH / 2 - 0.01, d / 2 - 0.017], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(w - 0.03, h - freezerH - 0.04, 0.02), [0, (h - freezerH) / 2 - 0.01, d / 2 - 0.017], body.material, body.surface, { uv: "planar" }));
  solids.push(part(cylinder(0.006, 0.006, w * 0.36, radial, "x"), [0, h - freezerH * 0.35, d / 2 - 0.003], handles.material, handles.surface));
  solids.push(part(cylinder(0.008, 0.008, h * 0.32, radial, "y"), [w * 0.36, (h - freezerH) * 0.55, d / 2 - 0.003], handles.material, handles.surface));
  return solids;
}

function range(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  top: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const solids: Solid[] = [];
  solids.push(part(box(w, h - .022, d - .004), [0, (h - .022) / 2, -.002], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(w * 0.82, h * 0.52, 0.016), [0, h * 0.32, d / 2 - 0.012], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(w * 0.46, h * 0.18, 0.008), [0, h * 0.4, d / 2 - 0.004], LOOK.screen, undefined, { cast: false, uv: "planar" }));
  solids.push(part(cylinder(0.008, 0.008, w * 0.6, radial, "x"), [0, h * 0.59, d / 2 - 0.002], top.material, top.surface));
  solids.push(part(box(w, 0.02, d), [0, h - 0.012, 0], top.material, top.surface, { uv: "planar" }));
  const ring = torus(Math.min(w, d) * 0.12, 0.006, 4, Math.max(8, radial));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solids.push(part(ring, [sx * w * 0.22, h + .002, sz * d * 0.18], LOOK.black));
    }
  }
  for (let i = 0; i < 4; i += 1) {
    const x = -w * 0.3 + (i * w * 0.2);
    solids.push(part(cylinder(0.012, 0.012, 0.016, radial, "z"), [x, h * 0.72, d / 2 - 0.01], LOOK.chrome));
  }
  return solids;
}

function microwave(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  handles: { material: Solid["material"]; surface: "body" | "accent" },
): Solid[] {
  return [
    part(box(w, h, d - .008), [0, h / 2, -.004], body.material, body.surface, { uv: "planar" }),
    part(box(w * 0.62, h * 0.62, 0.012), [-w * 0.08, h * 0.48, d / 2 - 0.01], LOOK.screen, undefined, { cast: false, uv: "planar" }),
    part(box(w * 0.16, h * 0.7, 0.01), [w * 0.36, h * 0.5, d / 2 - 0.012], LOOK.dark, undefined, { uv: "planar" }),
    part(box(w * 0.4, 0.012, 0.012), [-w * 0.08, h * 0.16, d / 2 - 0.01], handles.material, handles.surface, { uv: "planar" }),
  ];
}
