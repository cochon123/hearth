import type { PropFurniture as FurnishingElement } from "../contracts";
import type { ExploreBuildContext } from "../contracts";
import type { Solid } from "../place";
import { finishOf, part, unitHash } from "../place";
import { LOOK, furnishingRoleFallbacks } from "../roles";
import { box, cylinder, qualityDetail, roundedBox, tube } from "../shapes";
import { cabinet } from "./case";

/** Shelves, cupboards, the TV stand and the screen that stands on it. */
export function storageSolids(el: FurnishingElement, ctx: ExploreBuildContext): Solid[] {
  const roles = furnishingRoleFallbacks(el.objectType);
  const body = finishOf(ctx, el.id, "body", roles.body);
  const accent = finishOf(ctx, el.id, "accent", roles.accent);
  const w = el.widthMm / 1000;
  const d = el.depthMm / 1000;
  const h = el.heightMm / 1000;
  const detail = qualityDetail(ctx.quality, ctx.lite);
  const type = el.objectType;

  if (type === "bookshelf" || type === "bookcase-tall") {
    const shelves = type === "bookcase-tall" ? 5 : 4;
    const solids = cabinet(w, d, h, body.material, accent.material, { shelves, radial: detail.radial, frameMaterial: accent.material, frameSurface: "accent" });
    if (el.tags?.includes("open-storage")) {
      for (let shelf = 0; shelf < shelves; shelf++) for (let stack = 0; stack < 3; stack++) for (let fold = 0; fold < 3; fold++) {
        solids.push(part(roundedBox(w * .22, .045, d * .7, .012, 1), [(stack - 1) * w * .29, h * (shelf + 1) / (shelves + 1) + .03 + fold * .045, 0], { ...LOOK.linen, color: ["#d5c9b5", "#8d9b98", "#b3a094"][stack] }));
      }
    } else if (detail.decor) addBooks(solids, w, d, h, shelves, el.id, detail.radial);
    return solids;
  }

  if (type === "tv-stand") {
    // A media cabinet is its own object; the separately placed television
    // keeps its real size rather than consuming half of a 500 mm cabinet.
    return cabinet(w, d, h, body.material, accent.material, { doors: 3, plinth: .05, radial: detail.radial });
  }

  if (type === "nightstand") {
    return cabinet(w, d, h, body.material, accent.material, { drawers: 1, plinth: 0.04, handle: "knob", radial: detail.radial });
  }
  if (type === "dresser") {
    return cabinet(w, d, h, body.material, accent.material, { drawers: 4, plinth: 0.06, radial: detail.radial });
  }
  if (type === "wardrobe") {
    if (el.tags?.includes("open-storage")) {
      const solids = cabinet(w, d, h, body.material, accent.material, { plinth: .08, radial: detail.radial });
      const railY = h - .28, railZ = .01;
      solids.push(part(box(w - .04, .018, d - .02), [0, h - .19, 0], body.material, "body"));
      solids.push(part(cylinder(.012, .012, w - .04, detail.radial, "x"), [0, railY, railZ], LOOK.steel));
      const count = Math.max(3, Math.floor((w - .16) / .14));
      for (let i = 0; i < count; i++) {
        const x = -w / 2 + .12 + i * (w - .24) / (count - 1);
        const material = { ...LOOK.linen, color: ["#c1b4a1", "#71808c", "#6e796b", "#d7ccc0"][i % 4] };
        solids.push(part(tube([[0, .04, 0], [0, .07, 0], [0, .07, -.025], [0, .035, -.025], [0, .015, 0], [0, -.05, .19], [0, -.07, -.19], [0, .015, 0]], .004, 4), [x, railY - .04, railZ], LOOK.steel));
        solids.push(part(roundedBox(.04, .7 + (i % 3) * .07, .39, .012, 1), [x, railY - .47, railZ], material, undefined));
        solids.push(part(roundedBox(.06, .2, .13, .008, 1), [x, railY - .16, railZ + .16], material, undefined, { rotX: -.3 }));
        solids.push(part(roundedBox(.06, .2, .13, .008, 1), [x, railY - .16, railZ - .16], material, undefined, { rotX: .3 }));
      }
      return solids;
    }
    return cabinet(w, d, h, body.material, accent.material, { doors: 2, plinth: 0.08, radial: detail.radial });
  }
  if (type === "filing-cabinet") {
    return cabinet(w, d, h, body.material, accent.material, { drawers: 3, plinth: 0.04, handle: "bar", radial: detail.radial });
  }
  if (type === "sideboard") {
    return cabinet(w, d, h, body.material, accent.material, { doors: 3, plinth: 0.08, radial: detail.radial });
  }
  return cabinet(w, d, h, body.material, accent.material, { doors: 2, radial: detail.radial });
}

function addBooks(solids: Solid[], w: number, d: number, h: number, shelves: number, id: string, radial: number): void {
  const innerW = w - 0.08;
  const bookD = Math.min(0.22, d * 0.62);
  const z = -d / 2 + 0.04 + bookD / 2;
  for (let s = 0; s < shelves; s += 1) {
    const y0 = (h * (s + 1)) / (shelves + 1) + .007;
    const shelfH = h / (shelves + 1) - 0.03;
    const gap = unitHash(id, 30 + s) > 0.55;
    const span = gap ? innerW * 0.68 : innerW * 0.9;
    const start = -innerW / 2 + 0.02;
    let x = start;
    let n = 0;
    while (x < start + span && n < 8) {
      const bw = 0.03 + unitHash(id, 40 + s * 8 + n) * 0.035;
      const bh = shelfH * (0.62 + unitHash(id, 80 + s * 8 + n) * 0.32);
      solids.push(part(box(bw, bh, bookD), [x + bw / 2, y0 + bh / 2, z], { ...LOOK.books, color: ["#936e58", "#557b77", "#b49b71", "#6c7382"][Math.floor(unitHash(id, 150 + s * 8 + n) * 4)] }, undefined, { uv: "planar", cast: true }));
      x += bw + 0.004;
      n += 1;
    }
    if (s === shelves - 1 && unitHash(id, 7) > 0.4) {
      solids.push(part(cylinder(0.04, 0.035, 0.09, radial), [innerW * 0.28, y0 + 0.045, z], LOOK.ceramic));
      solids.push(part(roundedBox(0.06, 0.08, 0.05, 0.02, 1), [innerW * 0.28, y0 + 0.12, z], LOOK.leaf, undefined, { cast: true }));
    }
  }
}
