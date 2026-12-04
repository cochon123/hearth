import type { PropFurniture as FurnishingElement } from "../contracts";
import type { ExploreBuildContext } from "../contracts";
import type { Solid } from "../place";
import { finishOf, part, unitHash } from "../place";
import { LOOK, furnishingRoleFallbacks } from "../roles";
import { box, planPrism, qualityDetail, roundedBox, taperedLeg, upholstery } from "../shapes";

/** Sofas, chairs-to-sit, ottomans and benches. Soft parts stay inside the box. */
export function seatingSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const body = finishOf(ctx, el.id, "body", roles.body);
  const legs = finishOf(ctx, el.id, "accent", roles.accent);
  const pillows = { material: { ...LOOK.velvet, color: "#a97c62" } };
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  if (el.objectType === "ottoman") return ottoman(w, d, h, body, legs, detail.cushion, detail.radial);
  if (el.objectType === "bench" || el.objectType === "bench-bed") {
    return bench(w, d, h, el.objectType === "bench-bed", body, legs, detail.cushion, detail.radial);
  }
  if (el.objectType === "sofa-sectional") {
    return sectional(w, d, h, body, legs, pillows, detail);
  }
  const seats = el.objectType === "sofa-3" ? 3 : el.objectType === "sofa-2" ? 2 : 1;
  return sofa(w, d, h, seats, body, legs, pillows, detail, el.id);
}

function sofa(
  w: number,
  d: number,
  h: number,
  seats: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  pillows: { material: Solid["material"]; surface?: "body" | "accent" },
  detail: { cushion: number; radial: number; decor: boolean },
  id: string,
): Solid[] {
  const solids: Solid[] = [];
  const legH = Math.min(0.08, h * 0.12);
  const armW = clamp(w * 0.11, 0.07, 0.16);
  const backT = clamp(d * 0.22, 0.12, 0.22);
  const seatTop = Math.min(h * 0.5, 0.46);
  const cushH = Math.min(0.16, seatTop - legH - 0.04);
  const deckTop = seatTop - cushH;
  addLegs(solids, w, d, legH, legs, detail.radial);
  solids.push(
    part(
      roundedBox(w - armW * 0.4, deckTop - legH, d - 0.04, 0.02, 1),
      [0, legH + (deckTop - legH) / 2, 0.01],
      body.material,
      body.surface,
    ),
  );
  const innerW = w - armW * 2 - 0.02;
  const gap = seats > 1 ? 0.012 : 0;
  const cushW = (innerW - gap * (seats - 1)) / seats;
  const cushD = d - backT - 0.06;
  const seg = detail.cushion;
  const tailored = seats === 3;
  const radial = seg === 1 ? 12 : 20;
  for (let i = 0; i < seats; i += 1) {
    const x = -innerW / 2 + cushW / 2 + i * (cushW + gap);
    solids.push(
      part(
        tailored ? upholstery(cushW, cushD, cushH, radial) : roundedBox(cushW, cushH, cushD, 0.03, seg, 0.012),
        [x, deckTop + cushH / 2, backT / 2 - 0.01],
        body.material,
        body.surface,
        tailored ? { rotX: -Math.PI / 2 } : undefined,
      ),
    );
  }
  const backH = Math.max(0.12, h - seatTop - 0.01);
  solids.push(part(roundedBox(w - armW * .6, h - legH, .05, .014, 1), [0, (h + legH) / 2, -d / 2 + .025], body.material, body.surface));
  for (let i = 0; i < seats; i += 1) {
    const x = -innerW / 2 + cushW / 2 + i * (cushW + gap);
    const pad = tailored ? upholstery(cushW, backH, backT - .018, radial) : roundedBox(cushW, backH, backT - 0.02, 0.03, seg, 0.012, "z");
    solids.push(part(pad, [x, seatTop + backH / 2, -d / 2 + backT / 2 + .020], body.material, body.surface,
      tailored ? { rotX: -.09 } : undefined));
  }
  const armH = h * 0.66;
  const armD = d - 0.05;
  for (const side of [-1, 1]) {
    solids.push(
      part(
        roundedBox(armW, armH - legH, armD, 0.045, Math.min(seg, tailored ? 2 : 3)),
        [side * (w / 2 - armW / 2), legH + (armH - legH) / 2, 0.01],
        body.material,
        body.surface,
      ),
    );
  }
  if (tailored && seg > 1) {
    for (const side of [-1, 1]) {
      const size = Math.min(innerW * .25, backH * (side < 0 ? .98 : .87));
      solids.push(part(
        upholstery(size, size, size * .31, 16, true),
        [side * innerW * .34, seatTop + size * .46, -d / 2 + backT + size * .17],
        side < 0 ? { ...LOOK.linen, color: "#b18a68" } : { ...LOOK.velvet, color: "#788477" },
        undefined, { rotX: -.27, rotY: -side * .11, rotZ: -side * .20 },
      ));
    }
  } else if (detail.decor) {
    const count = 1 + Math.floor(unitHash(id, 1) * Math.min(3, seats + 1));
    for (let i = 0; i < count; i += 1) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const x = count === 1 ? -innerW * .3 : -innerW * .34 + t * innerW * .68;
      const roll = unitHash(id, 10 + i);
      const pillowSize = clamp(innerW * 0.4, 0.2, 0.33);
      solids.push(
        part(
          roundedBox(pillowSize, pillowSize, 0.12, 0.045, 3, 0.025, "z"),
          [x, seatTop + pillowSize * 0.46, -d / 2 + backT + 0.08],
          { ...pillows.material, color: i % 2 === 0 ? "#b18a68" : "#747e66" },
          pillows.surface,
          { rotY: (roll - 0.5) * 0.5, rotX: -0.14, rotZ: (roll - 0.5) * 0.3 },
        ),
      );
    }
  }
  return solids;
}

function sectional(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  pillows: { material: Solid["material"]; surface?: "body" | "accent" },
  detail: { cushion: number; radial: number; decor: boolean },
): Solid[] {
  const solids: Solid[] = [];
  const legH = .08;
  const seatTop = Math.min(h * .52, .46), cushionH = .14;
  const deckTop = seatTop - cushionH;
  const sofaD = clamp(d * .42, .85, 1.0);
  const backT = .18, armW = .14;
  const innerW = w - armW * 2 - .02;
  const cushionW = (innerW - .024) / 3;
  const chaiseW = cushionW + armW + .02;
  const chaiseX = w / 2 - chaiseW / 2;
  const rearZ = -d / 2 + sofaD / 2;
  const mainLegs: Solid[] = [];
  addLegs(mainLegs, w, sofaD, legH, legs, detail.radial);
  for (const solid of mainLegs) solid.at[2] += rearZ;
  solids.push(...mainLegs);
  const extensionD = d - sofaD + .025;
  const extensionZ = d / 2 - extensionD / 2;
  const frontLegs: Solid[] = [];
  addLegs(frontLegs, chaiseW, extensionD, legH, legs, detail.radial);
  for (const solid of frontLegs) { solid.at[0] += chaiseX; solid.at[2] += extensionZ; }
  solids.push(...frontLegs);
  const left = -(w - .02) / 2, right = (w - .02) / 2, rear = -d / 2, turn = rear + sofaD;
  const chaiseLeft = chaiseX - (chaiseW - .02) / 2;
  solids.push(part(planPrism([[left, rear], [right, rear], [right, d / 2], [chaiseLeft, d / 2], [chaiseLeft, turn], [left, turn]], deckTop - legH), [0, (legH + deckTop) / 2, 0], body.material, body.surface));
  const backH = h - seatTop;
  solids.push(part(roundedBox(w, h - legH, .05, .018, 2), [0, (h + legH) / 2, -d / 2 + .025], body.material, body.surface));
  for (let i = 0; i < 3; i++) {
    const x = -innerW / 2 + cushionW / 2 + i * (cushionW + .012);
    const cushionD = (i === 2 ? d : sofaD) - backT - .04;
    solids.push(part(roundedBox(cushionW, cushionH, cushionD, .035, detail.cushion, .012), [x, deckTop + cushionH / 2, -d / 2 + backT + cushionD / 2], body.material, body.surface));
    solids.push(part(roundedBox(cushionW, backH, backT - .035, .035, detail.cushion, .012, "z"), [x, seatTop + backH / 2, -d / 2 + backT / 2 + .02], body.material, body.surface));
  }
  for (const side of [-1, 1]) {
    const armD = side === 1 ? d - .04 : sofaD - .04;
    const armH = h * .68 - legH;
    solids.push(part(roundedBox(armW, armH, armD, .045, 2), [side * (w / 2 - armW / 2), legH + armH / 2, -d / 2 + armD / 2 + .02], body.material, body.surface));
  }
  if (detail.decor) for (const side of [-1, 1]) solids.push(part(roundedBox(.3, .3, .11, .035, 2, .018, "z"), [side * innerW * .35, seatTop + .14, -d / 2 + backT + .08], { ...pillows.material, color: side < 0 ? "#b18a68" : "#747e66" }, undefined, { rotX: -.16, rotZ: side * .12 }));
  return solids;
}

function ottoman(
  w: number,
  d: number,
  h: number,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  seg: number,
  radial: number,
): Solid[] {
  const solids: Solid[] = [];
  const legH = Math.min(0.08, h * 0.28);
  addLegs(solids, w * 0.9, d * 0.9, legH, legs, radial);
  solids.push(
    part(roundedBox(w * 0.96, h - legH, d * 0.96, 0.04, seg, 0.014), [0, legH + (h - legH) / 2, 0], body.material, body.surface),
  );
  return solids;
}

function bench(
  w: number,
  d: number,
  h: number,
  upholstered: boolean,
  body: { material: Solid["material"]; surface: "body" | "accent" },
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  seg: number,
  radial: number,
): Solid[] {
  const solids: Solid[] = [];
  const legH = h * 0.62;
  addLegs(solids, w, d, legH, legs, radial, .055);
  const seatH = h - legH;
  if (upholstered) {
    solids.push(part(roundedBox(w, seatH, d, 0.03, seg, 0.01), [0, legH + seatH / 2, 0], body.material, body.surface));
  } else {
    for (const side of [-1, 1]) solids.push(part(box(.035, seatH * .3 + .004, d - .04), [side * (w / 2 - .055), legH + seatH * .15, 0], legs.material, legs.surface));
    const planks = 3;
    const gap = 0.012;
    const plankD = (d - gap * (planks + 1)) / planks;
    for (let i = 0; i < planks; i += 1) {
      const z = -d / 2 + gap + plankD / 2 + i * (plankD + gap);
      solids.push(part(box(w, seatH * 0.7, plankD), [0, h - seatH * 0.35, z], body.material, body.surface, { uv: "planar" }));
    }
  }
  return solids;
}

function addLegs(
  solids: Solid[],
  w: number,
  d: number,
  legH: number,
  legs: { material: Solid["material"]; surface: "body" | "accent" },
  radial: number,
  inset = 0.07,
): void {
  const x = w / 2 - inset;
  const z = d / 2 - inset;
  const geo = taperedLeg(legH, 0.028, 0.018, radial);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      solids.push(part(geo, [sx * x, legH / 2, sz * z], legs.material, legs.surface));
    }
  }
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}
