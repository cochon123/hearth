import type { FurnishingType } from "@/systems/furnishings/catalog";
import type { KitPart } from "@/three/kit";

const WOOD = "#8a6a4e";
const WOOD_DARK = "#5c4332";
const WOOD_LIGHT = "#c4a882";
const FABRIC = "#6d5c4e";
const FABRIC_LIGHT = "#a89888";
const CUSHION = "#8b7a6a";
const METAL = "#8a9096";
const BLACK = "#2a2a28";
const CREAM = "#e8dfd2";
const WHITE = "#f2eee8";
const PLANT = "#4a7a52";
const LEAF = "#3d6b45";
const POT = "#8a5a48";
const MATTRESS = "#d8d0c4";
const STEEL = "#b0b6bc";
const SCREEN = "#1c1c1e";
const STONE = "#8a847c";

function box(
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  color: string,
  extra?: Partial<KitPart>,
): KitPart {
  return { kind: "box", size: [sx, sy, sz], pos: [x, y, z], color, ...extra };
}

function cyl(
  x: number,
  y: number,
  z: number,
  r: number,
  h: number,
  color: string,
  extra?: Partial<KitPart>,
): KitPart {
  return { kind: "cyl", size: [r, r, h], pos: [x, y, z], color, segments: extra?.segments ?? 16, ...extra };
}

function legs(w: number, d: number, legH: number, inset = 60, thick = 40, color = WOOD_DARK): KitPart[] {
  const x = w / 2 - inset;
  const z = d / 2 - inset;
  const y = legH / 2;
  return [
    box(-x, y, -z, thick, legH, thick, color),
    box(x, y, -z, thick, legH, thick, color),
    box(-x, y, z, thick, legH, thick, color),
    box(x, y, z, thick, legH, thick, color),
  ];
}

function sofa(w: number, d: number, h: number, seatCount = 1): KitPart[] {
  const seatH = h * 0.42;
  const armW = Math.min(140, w * 0.08);
  const span = w - 2 * armW;
  return [
    ...legs(w * 0.9, d * 0.85, 80, 80, 45),
    box(0, seatH / 2 + 70, 0, w - 20, seatH, d - 40, FABRIC),
    box(0, h * 0.62, -d / 2 + 70, w - armW * 2, h * 0.5, 90, FABRIC),
    box(-w / 2 + armW / 2, h * 0.45, 10, armW, h * 0.55, d - 50, FABRIC_LIGHT),
    box(w / 2 - armW / 2, h * 0.45, 10, armW, h * 0.55, d - 50, FABRIC_LIGHT),
    ...Array.from({ length: seatCount }, (_, i) => box(
      ((i + 0.5) / seatCount - 0.5) * span, seatH + 100, d * .07,
      seatCount === 1 ? w * .55 : span / seatCount - 12, 70, seatCount === 1 ? d * .45 : d * .72, CUSHION,
    )),
  ];
}

function sectional(w: number, d: number, h: number): KitPart[] {
  const mainW = w * 0.62;
  const chaiseD = d;
  const chaiseW = w * 0.38;
  return [
    ...sofa(mainW, d * 0.48, h).map((p) => ({ ...p, pos: [p.pos[0] - (w - mainW) / 2, p.pos[1], p.pos[2] + (d * 0.5) / 2] as [number, number, number] })),
    box(w / 2 - chaiseW / 2, h * 0.28, 0, chaiseW - 20, h * 0.38, chaiseD - 30, FABRIC),
    box(w / 2 - 50, h * 0.55, 0, 80, h * 0.45, chaiseD - 40, FABRIC),
  ];
}

function armchair(w: number, d: number, h: number): KitPart[] {
  return sofa(w, d, h);
}

function ottoman(w: number, d: number, h: number): KitPart[] {
  return [
    ...legs(w, d, Math.min(80, h * 0.3), 50, 35),
    box(0, h * 0.55, 0, w, h * 0.55, d, FABRIC),
    box(0, h * 0.85, 0, w * 0.92, 24, d * 0.92, CUSHION),
  ];
}

function table(w: number, d: number, h: number, top = 36, topColor = WOOD): KitPart[] {
  return [...legs(w, d, h - top, 50, 42), box(0, h - top / 2, 0, w, top, d, topColor, { roughness: 0.4 })];
}

function chair(w: number, d: number, h: number, fabric = FABRIC_LIGHT): KitPart[] {
  const seatH = 450;
  return [
    ...legs(w * 0.85, d * 0.75, seatH - 20, 35, 32),
    box(0, seatH, 0, w * 0.9, 40, d * 0.85, fabric),
    box(0, seatH + (h - seatH) / 2, -d / 2 + 30, w * 0.85, h - seatH, 40, fabric),
  ];
}

function bed(w: number, d: number, h: number): KitPart[] {
  const frame = 140;
  return [
    box(0, 90, 0, w, 120, d, WOOD),
    box(0, 200, 0, w - 40, 160, d - 40, MATTRESS),
    box(0, h * 0.55, -d / 2 + 40, w, h * 0.7, 70, WOOD_DARK),
    box(-w * 0.18, 280, -d / 2 + 180, w * 0.32, 90, 280, CREAM),
    box(w * 0.18, 280, -d / 2 + 180, w * 0.32, 90, 280, CREAM),
    box(0, 40, d / 2 - 30, w * 0.7, frame * 0.4, 50, WOOD),
  ];
}

function cabinet(w: number, d: number, h: number, shelves = 3, color = WOOD): KitPart[] {
  const parts: KitPart[] = [
    box(0, h / 2, 0, w, h, d, color),
    box(0, h / 2, d / 2 - 8, w - 20, h - 20, 12, WOOD_DARK),
  ];
  for (let i = 1; i < shelves; i += 1) {
    parts.push(box(0, (h * i) / shelves, 0, w - 30, 16, d - 30, WOOD_LIGHT));
  }
  parts.push(box(-w * 0.18, h * 0.55, d / 2 + 6, 18, 70, 10, METAL, { metalness: 0.4 }));
  parts.push(box(w * 0.18, h * 0.55, d / 2 + 6, 18, 70, 10, METAL, { metalness: 0.4 }));
  return parts;
}

function appliance(w: number, d: number, h: number, face = STEEL): KitPart[] {
  return [
    box(0, h / 2, 0, w, h, d, face, { metalness: 0.35, roughness: 0.35 }),
    box(0, h * 0.55, d / 2 + 4, w * 0.78, h * 0.7, 8, BLACK, { roughness: 0.3 }),
    box(0, h * 0.9, d / 2 + 8, w * 0.4, 20, 12, METAL, { metalness: 0.5 }),
  ];
}

function lamp(w: number, _d: number, h: number, floor: boolean): KitPart[] {
  const r = Math.min(w, 180) / 2;
  const shadeH = floor ? 220 : 140;
  const poleH = h - shadeH - 40;
  return [
    cyl(0, 18, 0, r * 0.7, 24, BLACK, { metalness: 0.3 }),
    cyl(0, 24 + poleH / 2, 0, 12, poleH, METAL, { metalness: 0.45, segments: 10 }),
    cyl(0, h - shadeH / 2, 0, r, shadeH, CREAM, { roughness: 0.7 }),
    cyl(0, h - shadeH / 2, 0, r * 0.7, shadeH * 0.7, "#fff6e0", { roughness: 0.4 }),
  ];
}

function plant(w: number, _d: number, h: number): KitPart[] {
  const potH = Math.min(220, h * 0.28);
  const r = w / 2;
  return [
    cyl(0, potH / 2, 0, r * 0.55, potH, POT, { roughness: 0.7 }),
    cyl(0, potH + (h - potH) * 0.35, 0, r * 0.35, (h - potH) * 0.55, PLANT, { segments: 10 }),
    cyl(0, potH + (h - potH) * 0.55, r * 0.25, r * 0.28, (h - potH) * 0.4, LEAF, { segments: 10 }),
    cyl(0, potH + (h - potH) * 0.5, -r * 0.2, r * 0.22, (h - potH) * 0.38, PLANT, { segments: 10 }),
    cyl(r * 0.15, potH + (h - potH) * 0.72, 0, r * 0.2, (h - potH) * 0.28, LEAF, { segments: 8 }),
  ];
}

export function partsFor(type: FurnishingType, w: number, d: number, h: number): KitPart[] {
  switch (type) {
    case "sofa-2":
      return sofa(w, d, h);
    case "sofa-3":
      return sofa(w, d, h, 3);
    case "sofa-sectional":
      return sectional(w, d, h);
    case "armchair":
      return armchair(w, d, h);
    case "ottoman":
      return ottoman(w, d, h);
    case "coffee-table":
    case "side-table":
    case "console-table":
    case "entry-console":
    case "outdoor-table":
      return table(w, d, h, type === "coffee-table" ? 32 : 36, type.startsWith("outdoor") ? WOOD_DARK : WOOD);
    case "tv-stand":
    case "sideboard":
    case "dresser":
    case "nightstand":
    case "base-cabinet":
    case "wall-cabinet":
    case "tall-cabinet":
    case "filing-cabinet":
      return cabinet(w, d, h, type === "tall-cabinet" || type === "filing-cabinet" ? 4 : 2);
    case "bookshelf":
    case "bookcase-tall":
      return cabinet(w, d, h, 5, WOOD);
    case "fireplace":
      return [
        box(0, h / 2, 0, w, h, d, STONE, { roughness: 0.85 }),
        box(0, h * 0.32, d / 2 - 10, w * 0.55, h * 0.42, 40, BLACK),
        box(0, h * 0.32, d / 2 + 8, w * 0.4, h * 0.28, 16, "#c45c2a", { roughness: 0.4 }),
        box(0, h - 40, 0, w + 80, 50, d + 40, STONE),
      ];
    case "rug":
      return [box(0, 8, 0, w, 16, d, "#7a5a48", { roughness: 0.9, twoSided: true })];
    case "dining-table-4":
    case "dining-table-6":
    case "desk":
    case "kitchen-island":
      return [
        ...table(w, d, h, type === "kitchen-island" ? 40 : 36, type === "kitchen-island" ? CREAM : WOOD),
        ...(type === "kitchen-island" ? [box(0, h * 0.45, 0, w * 0.92, h * 0.7, d * 0.85, WOOD)] : []),
      ];
    case "dining-chair":
    case "outdoor-chair":
      return chair(w, d, h, type === "outdoor-chair" ? WOOD_DARK : FABRIC_LIGHT);
    case "bar-stool":
    case "kitchen-stool":
      return [
        ...legs(w, d, h - 40, 40, 28, METAL),
        cyl(0, h - 20, 0, w * 0.42, 36, WOOD, { segments: 12 }),
      ];
    case "bed-twin":
    case "bed-queen":
    case "bed-king":
      return bed(w, d, h);
    case "wardrobe":
      return cabinet(w, d, h, 2, WOOD_DARK);
    case "bench-bed":
    case "bench":
      return [
        ...legs(w, d, h * 0.55, 50, 40),
        box(0, h * 0.78, 0, w, h * 0.35, d, type === "bench" ? WOOD : FABRIC),
      ];
    case "crib":
      return [
        box(0, 80, 0, w, 40, d, WOOD_LIGHT),
        box(0, h / 2, -d / 2, w, h, 30, WOOD),
        box(0, h / 2, d / 2, w, h, 30, WOOD),
        box(-w / 2, h / 2, 0, 30, h, d, WOOD),
        box(w / 2, h / 2, 0, 30, h, d, WOOD),
        box(0, 140, 0, w - 40, 50, d - 40, MATTRESS),
      ];
    case "office-chair":
      return [
        cyl(0, 30, 0, w * 0.32, 24, BLACK, { metalness: 0.3 }),
        cyl(0, 280, 0, 18, 420, METAL, { metalness: 0.4, segments: 8 }),
        box(0, 480, 10, w * 0.85, 50, d * 0.75, FABRIC),
        box(0, 780, -d * 0.22, w * 0.8, 380, 70, FABRIC),
        box(-w * 0.38, 560, 0, 50, 160, d * 0.5, FABRIC_LIGHT),
        box(w * 0.38, 560, 0, 50, 160, d * 0.5, FABRIC_LIGHT),
      ];
    case "desk-lamp":
    case "floor-lamp":
    case "table-lamp":
      return lamp(w, d, h, type === "floor-lamp");
    case "refrigerator":
      return appliance(w, d, h, WHITE);
    case "range":
      return [
        box(0, h / 2, 0, w, h, d, BLACK, { metalness: 0.25 }),
        box(0, h + 10, 0, w, 20, d, STEEL, { metalness: 0.4 }),
        cyl(-w * 0.22, h + 28, -d * 0.18, 70, 16, BLACK, { segments: 12 }),
        cyl(w * 0.22, h + 28, -d * 0.18, 70, 16, BLACK, { segments: 12 }),
        cyl(-w * 0.22, h + 28, d * 0.18, 70, 16, BLACK, { segments: 12 }),
        cyl(w * 0.22, h + 28, d * 0.18, 70, 16, BLACK, { segments: 12 }),
      ];
    case "microwave":
      return appliance(w, d, h, WHITE);
    case "floor-plant":
    case "potted-plant":
    case "planter":
      return type === "planter"
        ? [cyl(0, h * 0.35, 0, w / 2, h * 0.7, POT), cyl(0, h * 0.75, 0, w * 0.35, h * 0.4, LEAF, { segments: 10 })]
        : plant(w, d, h);
    case "floor-mirror":
      return [
        box(0, h / 2, 0, w, h, 24, WOOD_DARK),
        box(0, h / 2, 8, w - 50, h - 80, 8, "#c5d4dc", { roughness: 0.08, metalness: 0.35, twoSided: true }),
      ];
    case "coat-rack":
      return [
        cyl(0, 20, 0, 90, 24, WOOD_DARK),
        cyl(0, h / 2, 0, 18, h, WOOD),
        box(0, h - 40, 0, w * 0.85, 20, 20, WOOD),
        box(-w * 0.3, h - 80, 0, 16, 16, 180, WOOD),
        box(w * 0.3, h - 80, 0, 16, 16, 180, WOOD),
      ];
    case "television":
      return [
        box(0, 30, 0, w * 0.35, 40, 60, BLACK),
        box(0, h / 2 + 20, 0, w, h - 40, 40, BLACK),
        box(0, h / 2 + 20, 8, w - 40, h - 80, 12, SCREEN, { roughness: 0.15, metalness: 0.2, twoSided: true }),
      ];
    default:
      return [box(0, h / 2, 0, w, h, d, WOOD)];
  }
}
