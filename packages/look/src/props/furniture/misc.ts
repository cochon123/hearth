import type { PropFurniture as FurnishingElement } from "../contracts";
import type { ExploreBuildContext } from "../contracts";
import type { Solid } from "../place";
import { finishOf, part, unitHash } from "../place";
import { LOOK, furnishingRoleFallbacks } from "../roles";
import { box, cylinder, qualityDetail, roundedBox, leafBlade, planterPot, tube } from "../shapes";

/** Fireplace, rug, plants, mirror, coat rack, television. */
export function miscSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const mirrored = el.objectType === "floor-mirror";
  const body = finishOf(ctx, el.id, mirrored ? "accent" : "body", mirrored ? roles.accent : roles.body);
  const accent = finishOf(ctx, el.id, mirrored ? "body" : "accent", mirrored ? LOOK.mirror : roles.accent);
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  switch (el.objectType) {
    case "fireplace":
      return fireplace(w, d, h, body, accent);
    case "rug":
      return rug(w, d, h, body, accent);
    case "floor-plant":
    case "potted-plant":
    case "planter":
      return plant(w, d, h, body, accent, detail, el.objectType, el.id);
    case "floor-mirror":
      return mirror(w, d, h, body, accent);
    case "coat-rack":
      return coatRack(w, d, h, body, accent, detail.radial);
    case "television":
      return television(w, d, h, body, finishOf(ctx, el.id, "accent", LOOK.screen));
    default:
      return [];
  }
}

function fireplace(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
): Solid[] {
  const solids: Solid[] = [];
  const jamb = w * 0.16;
  const breast = h * 0.28;
  const openingH = h - breast - .06;
  const openingW = w - jamb * 2;
  solids.push(part(box(jamb, h - breast, d * 0.92), [-w / 2 + jamb / 2, (h - breast) / 2, 0], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(jamb, h - breast, d * 0.92), [w / 2 - jamb / 2, (h - breast) / 2, 0], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(w, breast, d), [0, h - breast / 2, 0], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(w, 0.06, d), [0, 0.03, 0.01], body.material, body.surface, { uv: "planar" }));
  solids.push(part(box(openingW + .004, openingH + .004, d * 0.55), [0, .06 + openingH / 2, -d * 0.1], LOOK.dark, undefined, { uv: "planar" }));
  solids.push(part(box(openingW * 0.7, 0.04, d * 0.28), [0, 0.1, d * 0.08], LOOK.glow, undefined, { cast: false, receive: false, uv: "planar" }));
  solids.push(part(box(w, 0.05, d * 0.35), [0, h - breast - 0.02, d * 0.28], accent.material, accent.surface, { uv: "planar" }));
  return solids;
}

function rug(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
): Solid[] {
  const t = Math.max(0.008, Math.min(h, 0.018));
  return [
    part(roundedBox(w, t, d, 0.006, 1), [0, t / 2, 0], accent.material, accent.surface, { cast: false, uv: "planar" }),
    part(roundedBox(w * 0.94, t * 0.2, d * 0.94, 0.004, 1), [0, t, 0], body.material, body.surface, { cast: false, uv: "planar" }),
  ];
}

function plant(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
  detail: { radial: number; decor: boolean },
  type: string,
  id: string,
): Solid[] {
  const solids: Solid[] = [];
  const potH = type === "planter" ? h * 0.55 : type === "floor-plant" ? Math.min(0.32, h * 0.28) : h * 0.38;
  const potR = Math.min(w, d) * (type === "planter" ? 0.42 : 0.32);
  solids.push(part(cylinder(potR * 1.06, potR * 1.06, 0.018, detail.radial), [0, 0.009, 0], accent.material, accent.surface));
  solids.push(part(planterPot(potR, potH, detail.radial * 2), [0, 0.018, 0], body.material, body.surface));
  solids.push(part(cylinder(potR * 0.88, potR * 0.88, 0.015, detail.radial), [0, potH - 0.018, 0], LOOK.soil));
  const crown = h - potH;
  const stemTop = h - crown * .12;
  solids.push(part(cylinder(.006, .012, stemTop - potH + .02, detail.radial), [0, (stemTop + potH - .02) / 2, 0], LOOK.walnut));
  // Golden-angle leaves create an airy canopy with visible branching and
  // different silhouettes from every side, stable for this element's id.
  const count = detail.decor ? 22 : 12;
  for (let i = 0; i < count; i++) {
    const roll = unitHash(id, 11 + i);
    const ang = i * 2.399963 + unitHash(id, 2) * Math.PI * 2;
    const t = i / (count - 1);
    const y = potH + crown * (.2 + t * .66);
    const length = Math.min(w, d) * (.36 + roll * .18) * (1 - t * .4);
    const petiole = length * .28;
    const pitch = -.25 - t * .75;
    const dx = Math.sin(ang) * petiole * Math.cos(pitch);
    const dz = Math.cos(ang) * petiole * Math.cos(pitch);
    const dy = -Math.sin(pitch) * petiole;
    solids.push(part(cylinder(.002, .003, petiole, 5, "z"), [dx / 2, y + dy / 2, dz / 2], LOOK.walnut, undefined, { rotX: pitch, rotY: ang }));
    const color = i % 3 === 0 ? "#6a8651" : i % 3 === 1 ? "#3c6333" : "#4b753d";
    solids.push(part(leafBlade(length, length * .66), [dx, y + dy, dz], { look: "leaf-blade", color }, undefined, { rotX: pitch, rotY: ang, rotZ: (roll - .5) * .3 }));
  }
  return solids;
}

function mirror(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
): Solid[] {
  const frame = Math.min(0.045, w * 0.08);
  const t = Math.min(d, 0.05);
  return [
    part(box(w, h, t * 0.55), [0, h / 2, -t * 0.1], body.material, body.surface, { uv: "planar" }),
    part(box(w - frame * 2, h - frame * 2, t * 0.35), [0, h / 2, t * 0.15], accent.material, accent.surface, { uv: "planar", cast: false }),
  ];
}

function coatRack(
  w: number,
  _d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  accent: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
): Solid[] {
  const solids: Solid[] = [];
  const baseR = Math.min(w * 0.28, 0.16);
  solids.push(part(cylinder(baseR, baseR * 1.05, 0.03, radial), [0, 0.015, 0], accent.material, accent.surface));
  solids.push(part(cylinder(0.018, 0.022, h - .03, radial), [0, (h + .03) / 2, 0], body.material, body.surface));
  const hookY = h - 0.12;
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    const len = Math.min(w * 0.28, 0.14);
    solids.push(
      part(
        tube(
          [
            [0, 0, 0],
            [Math.cos(a) * len * 0.5, -0.02, Math.sin(a) * len * 0.5],
            [Math.cos(a) * len, -0.05, Math.sin(a) * len],
          ],
          0.008,
          4,
        ),
        [0, hookY, 0],
        accent.material,
        accent.surface,
      ),
    );
  }
  return solids;
}

function television(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  screen: { material: Solid["material"]; surface: "body" | "accent" },
): Solid[] {
  const bezel = Math.min(0.025, w * 0.03);
  const t = Math.max(0.02, d * 0.45);
  const footW = w * 0.22;
  return [
    part(box(footW, 0.03, d * 0.7), [-w * 0.22, 0.015, 0], body.material, body.surface, { uv: "planar" }),
    part(box(footW, 0.03, d * 0.7), [w * 0.22, 0.015, 0], body.material, body.surface, { uv: "planar" }),
    part(box(0.05, 0.07, t), [-w * .22, .055, 0], body.material, body.surface, { uv: "planar" }),
    part(box(0.05, 0.07, t), [w * .22, .055, 0], body.material, body.surface, { uv: "planar" }),
    part(box(w, h - 0.08, t), [0, 0.06 + (h - 0.08) / 2, 0], body.material, body.surface, { uv: "planar" }),
    part(box(w - bezel * 2, h - 0.08 - bezel * 2, 0.006), [0, 0.06 + (h - 0.08) / 2, t / 2], screen.material, screen.surface, { uv: "planar", cast: false }),
  ];
}
