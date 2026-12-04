import type { PropFurniture as FurnishingElement } from "../contracts";
import type { ExploreBuildContext } from "../contracts";
import type { Solid } from "../place";
import { finishOf, part, unitHash } from "../place";
import { LOOK, furnishingRoleFallbacks } from "../roles";
import { box, qualityDetail, roundedBox, taperedLeg, clothCover } from "../shapes";

/** Beds and the crib. Frame is the body; bedding follows the accent when it is chosen. */
export function bedSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const frame = finishOf(ctx, el.id, "body", roles.body);
  const bedding = finishOf(ctx, el.id, "accent", LOOK.bedding);
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  if (el.objectType === "crib") return crib(w, d, h, frame, finishOf(ctx, el.id, "accent", roles.accent), detail.radial);
  return bed(w, d, h, frame, bedding, detail, el.id);
}

function bed(
  w: number,
  d: number,
  h: number,
  frame: { material: Solid["material"]; surface: "body" | "accent" },
  bedding: { material: Solid["material"]; surface: "body" | "accent" },
  detail: { cushion: number; radial: number; decor: boolean },
  id: string,
): Solid[] {
  const solids: Solid[] = [];
  const baseH = Math.min(0.28, h * 0.32);
  const headT = 0.07;
  const headH = h - 0.02;
  solids.push(part(box(w - 0.02, baseH - 0.08, d - headT - .01), [0, 0.08 + (baseH - 0.08) / 2, (headT - .03) / 2], frame.material, frame.surface, { uv: "planar" }));
  solids.push(part(roundedBox(w, headH, headT, 0.012, 1), [0, headH / 2, -d / 2 + headT / 2], frame.material, frame.surface));
  solids.push(part(box(w, baseH * 0.35, 0.04), [0, baseH * 0.2, d / 2 - 0.02], frame.material, frame.surface, { uv: "planar" }));
  for (const x of [-1, 1]) for (const z of [-1, 1]) solids.push(part(taperedLeg(.08, .025, .018, detail.radial), [x * (w / 2 - .09), .04, z * (d / 2 - .12)], frame.material, frame.surface));
  const mattressH = 0.22;
  const mattressY = baseH + mattressH / 2;
  solids.push(
    part(
      roundedBox(w - 0.06, mattressH, d - headT - 0.08, 0.02, Math.min(detail.cushion, 2), 0.008),
      [0, mattressY, 0.03],
      bedding.material,
      bedding.surface,
    ),
  );
  const duvetH = 0.075;
  const duvetD = (d - headT) * 0.74;
  solids.push(
    part(
      clothCover(w - 0.1, duvetH, duvetD),
      [0, mattressY + mattressH / 2 + duvetH / 2 - 0.02, d * 0.08],
      bedding.material,
      bedding.surface,
    ),
  );
  // A second fold at the foot, slightly lower, so the duvet is not a slab.
  solids.push(
    part(
      roundedBox(w - 0.16, duvetH * 0.7, d * 0.16, 0.02, 1, 0.008),
      [0, mattressY + mattressH / 2 + 0.02, d / 2 - 0.22],
      bedding.material,
      bedding.surface,
    ),
  );
  const maxPillows = Math.max(2, Math.min(4, Math.floor((w - 0.12) / 0.34)));
  const pillows = detail.decor ? Math.min(maxPillows, 2 + Math.floor(unitHash(id, 4) * 3)) : 2;
  const pw = Math.min(0.42, (w - 0.14) / pillows);
  for (let i = 0; i < pillows; i += 1) {
    const x = (i - (pillows - 1) / 2) * (pw * 0.85);
    solids.push(
      part(
        roundedBox(pw * 0.92, 0.1, 0.32, 0.035, 2, 0.014),
        [x, mattressY + mattressH / 2 + 0.045, -d / 2 + headT + 0.22],
        bedding.material,
        bedding.surface,
        { rotY: (unitHash(id, 20 + i) - 0.5) * 0.25 },
      ),
    );
  }
  return solids;
}

function crib(
  w: number,
  d: number,
  h: number,
  frame: { material: Solid["material"]; surface: "body" | "accent" },
  rails: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const solids: Solid[] = [];
  const post = taperedLeg(h, 0.028, 0.022, radial);
  const ix = w / 2 - 0.03;
  const iz = d / 2 - 0.03;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solids.push(part(post, [sx * ix, h / 2, sz * iz], frame.material, frame.surface));
    }
  }
  const railY = [.14, h * .92];
  solids.push(part(box(w - .04, .018, d - .04), [0, .126, 0], frame.material, frame.surface));
  for (const y of railY) {
    solids.push(part(box(w - 0.04, 0.025, 0.025), [0, y, -iz], rails.material, rails.surface, { uv: "planar" }));
    solids.push(part(box(w - 0.04, 0.025, 0.025), [0, y, iz], rails.material, rails.surface, { uv: "planar" }));
    solids.push(part(box(0.025, 0.025, d - 0.04), [-ix, y, 0], rails.material, rails.surface, { uv: "planar" }));
    solids.push(part(box(0.025, 0.025, d - 0.04), [ix, y, 0], rails.material, rails.surface, { uv: "planar" }));
  }
  const slats = 7;
  for (let i = 0; i < slats; i += 1) {
    const x = -w / 2 + 0.12 + (i * (w - 0.24)) / (slats - 1);
    solids.push(part(box(0.014, railY[1]! - railY[0]!, 0.014), [x, (railY[0]! + railY[1]!) / 2, -iz], rails.material, rails.surface, { uv: "planar" }));
    solids.push(part(box(0.014, railY[1]! - railY[0]!, 0.014), [x, (railY[0]! + railY[1]!) / 2, iz], rails.material, rails.surface, { uv: "planar" }));
  }
  const endSlats = Math.max(2, Math.ceil((d - .16) / .09));
  for (let i = 0; i < endSlats; i++) for (const side of [-1, 1]) solids.push(part(box(.014, railY[1]! - railY[0]!, .014), [side * ix, (railY[0]! + railY[1]!) / 2, -d / 2 + .08 + i * (d - .16) / (endSlats - 1)], rails.material, rails.surface));
  solids.push(part(roundedBox(w - 0.12, 0.08, d - 0.12, 0.015, 1, 0.006), [0, 0.18, 0], LOOK.bedding));
  return solids;
}
