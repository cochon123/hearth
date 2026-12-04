import type { PropFurniture as FurnishingElement } from "../contracts";
import type { ExploreBuildContext } from "../contracts";
import type { Solid } from "../place";
import { finishOf, part } from "../place";
import { LOOK, furnishingRoleFallbacks } from "../roles";
import { box, cylinder, qualityDetail, roundedBox, sphere, taperedLeg, torus } from "../shapes";

/** Dining chairs, outdoor chairs, stools and the office chair. */
export function chairSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const framed = el.objectType === "dining-chair";
  const body = finishOf(ctx, el.id, framed ? "accent" : "body", framed ? roles.accent : roles.body);
  const accent = finishOf(ctx, el.id, framed ? "body" : "accent", framed ? roles.body : roles.accent);
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  switch (el.objectType) {
    case "office-chair":
      return office(w, d, h, body, accent, detail.radial, detail.cushion);
    case "bar-stool":
    case "kitchen-stool":
      return stool(w, d, h, body, accent, detail.radial, el.objectType === "bar-stool");
    case "outdoor-chair":
      return outdoor(w, d, h, body, accent, detail.radial);
    default:
      return dining(w, d, h, body, accent, detail.radial, detail.cushion);
  }
}

function dining(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
  seg: number,
): Solid[] {
  const seatH = Math.min(0.46, h * 0.5);
  const solids: Solid[] = [];
  const leg = taperedLeg(seatH - 0.02, 0.018, 0.012, radial);
  const rear = taperedLeg(h - .03, .018, .012, radial);
  const ix = w * 0.36;
  const iz = d * 0.36;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solids.push(part(sz < 0 ? rear : leg, [sx * ix, (sz < 0 ? h - .03 : seatH - .02) / 2, sz * iz], accent.material, accent.surface));
    }
  }
  solids.push(part(roundedBox(w * 0.88, 0.045, d * 0.84, 0.012, Math.min(seg, 2), 0.006), [0, seatH, 0.02], body.material, body.surface));
  const slats = 3;
  const backH = h - seatH - .045;
  const slatW = w * 0.16;
  for (let i = 0; i < slats; i += 1) {
    const x = (i - (slats - 1) / 2) * slatW * 1.35;
    solids.push(part(box(slatW, backH, 0.016), [x, seatH + .005 + backH / 2, -iz], accent.material, accent.surface, { uv: "planar" }));
  }
  solids.push(part(box(w * 0.78, 0.03, 0.03), [0, h - 0.03, -iz], accent.material, accent.surface, { uv: "planar" }));
  return solids;
}

function outdoor(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const seatH = Math.min(0.44, h * 0.5);
  const solids: Solid[] = [];
  const leg = taperedLeg(seatH, 0.022, 0.016, radial);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solids.push(part(leg, [sx * (w * 0.38), seatH / 2, sz * (d * 0.36)], body.material, body.surface));
    }
  }
  for (let i = 0; i < 4; i += 1) {
    const z = -d * 0.28 + i * d * 0.18;
    solids.push(part(box(w * 0.82, 0.018, 0.04), [0, seatH, z], body.material, body.surface, { uv: "planar" }));
  }
  for (const side of [-1, 1]) {
    solids.push(part(box(0.025, h - seatH, 0.025), [side * w * 0.36, seatH + (h - seatH) / 2, -d * .36], body.material, body.surface));
    solids.push(part(box(0.025, 0.03, d * 0.72), [side * w * 0.36, seatH - 0.02, 0], body.material, body.surface));
  }
  for (let i = 0; i < 3; i += 1) {
    const y = seatH + 0.1 + i * ((h - seatH - 0.14) / 2);
    solids.push(part(box(w * 0.78, 0.03, 0.016), [0, y, -d * .36], body.material, body.surface, { uv: "planar" }));
  }
  solids.push(part(roundedBox(w * 0.78, 0.035, d * 0.66, 0.012, 1, 0.005), [0, seatH + 0.03, 0.01], accent.material, accent.surface));
  return solids;
}

function stool(
  w: number,
  _d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
  tall: boolean,
): Solid[] {
  const solids: Solid[] = [];
  const r = Math.min(w, 0.42) * 0.42;
  solids.push(part(cylinder(0.025, 0.03, h - .045, radial), [0, (h - .045) / 2, 0], accent.material, accent.surface));
  solids.push(part(roundedBox(r * 2, 0.045, r * 2, 0.016, 1, 0.006), [0, h - .0225, 0], body.material, body.surface));
  const foot = tall ? h * 0.38 : h * 0.42;
  for (let i = 0; i < 3; i++) {
    const angle = i * Math.PI * 2 / 3, reach = r * .78;
    solids.push(part(cylinder(.008, .008, reach, 6, "x"), [Math.cos(angle) * reach / 2, foot, Math.sin(angle) * reach / 2], accent.material, accent.surface, { rotY: -angle }));
  }
  solids.push(part(torus(r * 0.78, 0.008, 5, Math.max(8, radial)), [0, foot, 0], accent.material, accent.surface));
  solids.push(part(cylinder(r * 0.55, r * 0.7, 0.02, radial), [0, 0.01, 0], accent.material, accent.surface));
  return solids;
}

function office(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
  seg: number,
): Solid[] {
  const solids: Solid[] = [];
  const baseY = 0.05;
  const reach = Math.min(w, d) * 0.42;
  const leg = cylinder(0.012, 0.014, reach, radial, "x");
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2;
    solids.push(part(leg, [Math.cos(a) * reach * 0.45, baseY, Math.sin(a) * reach * 0.45], accent.material, accent.surface, { rotY: -a }));
    solids.push(part(sphere(0.02, Math.min(radial, 8), 4), [Math.cos(a) * reach * 0.92, 0.02, Math.sin(a) * reach * 0.92], LOOK.rubber, undefined, { cast: true }));
  }
  const seatY = Math.min(0.5, h * 0.46);
  solids.push(part(cylinder(0.02, 0.022, seatY - baseY, radial), [0, baseY + (seatY - baseY) / 2, 0], accent.material, accent.surface));
  solids.push(part(roundedBox(w * 0.78, 0.07, d * 0.72, 0.02, Math.min(seg, 2), 0.008), [0, seatY, 0.02], body.material, body.surface));
  const backH = Math.max(0.2, h - seatY - 0.14);
  solids.push(
    part(
      roundedBox(w * 0.7, backH, 0.06, 0.02, Math.min(seg, 2), 0.006, "z"),
      [0, seatY + 0.08 + backH / 2, -d * 0.26],
      body.material,
      body.surface,
    ),
  );
  solids.push(part(box(.035, backH * .7, .025), [0, seatY + backH * .28, -d * .26 - .03], accent.material, accent.surface));
  for (const side of [-1, 1]) {
    solids.push(part(box(.018, .10, .025), [side * w * .36, seatY + .04, -.03], accent.material, accent.surface));
    solids.push(
      part(
        roundedBox(0.05, 0.04, d * 0.42, 0.012, 1),
        [side * w * 0.36, seatY + 0.08, 0.02],
        body.material,
        body.surface,
      ),
    );
  }
  return solids;
}
