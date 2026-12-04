/**
 * Plan symbols of furniture and plumbing fixtures: what a reader of a plan needs to see that a room is for living in. A symbol is the piece's outline at its true size and a few lines that
 * say what it is (a bed's pillows, a range's rings, a toilet's bowl). Drawing a kind is a convention of the drafting layer, and lives here; where a piece stands and how big it is are the
 * building's (`furniture/<id>`, `fixture/<id>`).
 *
 * A symbol is drawn in the piece's own frame and carried onto the plan by its turn: furniture has x across its width and y through its depth (the back at -depth / 2); a fixture has x from
 * the wall (-depth / 2) to the front and y across its width. All numbers are tenths of a millimetre; the shapes are written in millimetres and scaled.
 */
import type { FixtureSolid, FurnitureSolid, Pt } from "./types";

export interface Glyph {
  pts: Pt[];
  closed: boolean;
  /** The main outline of the piece (a fixture's is filled, so that what lies under it is not seen), or a line within it. */
  part: "outline" | "detail";
  dash?: readonly number[];
}

const MM = 10;

type Frame = (x: number, y: number) => Pt;

function frameOf(at: Pt, rotation: number): Frame {
  const r = (rotation * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return (x, y) => ({ x: Math.round(at.x + x * c - y * s), y: Math.round(at.y + x * s + y * c) });
}

type Local = { x: number; y: number }[];

const rect = (x: number, y: number, w: number, h: number): Local => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

function ellipse(cx: number, cy: number, rx: number, ry: number, steps = 24): Local {
  const out: Local = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    out.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return out;
}

function rounded(x: number, y: number, w: number, h: number, r: number): Local {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr < 1) return rect(x, y, w, h);
  const out: Local = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let i = 0; i <= 4; i++) {
      const a = a0 + (i / 4) * (Math.PI / 2);
      out.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
    }
  };
  corner(x + w - rr, y + rr, -Math.PI / 2);
  corner(x + w - rr, y + h - rr, 0);
  corner(x + rr, y + h - rr, Math.PI / 2);
  corner(x + rr, y + rr, Math.PI);
  return out;
}

/** The chairs round a dining table, in the table's frame: two or three a side. */
export function chairs(kind: string, width: number, depth: number): Local[] {
  if (!kind.startsWith("dining-table")) return [];
  const seats = kind === "dining-table-6" ? 3 : 2;
  const out: Local[] = [];
  for (let i = 0; i < seats; i++) {
    const x = -width / 2 + (width / seats) * (i + 0.5) - 210 * MM;
    out.push(rounded(x, -depth / 2 - 380 * MM, 420 * MM, 330 * MM, 40 * MM));
    out.push(rounded(x, depth / 2 + 50 * MM, 420 * MM, 330 * MM, 40 * MM));
  }
  return out;
}

// ---- furniture: light outlines, never louder than the walls ----------------------------------------------------------------------

/** What is drawn for a piece of furniture. An `above` piece (a wall cabinet over the cut) is dashed, as what is overhead is. */
export function furnitureGlyphs(f: FurnitureSolid, side: "cut" | "below" | "above"): Glyph[] {
  const fr = frameOf(f.at, f.rotation);
  const W = f.width, D = f.depth, hx = W / 2, hy = D / 2;
  const t = f.kind;
  const out: Glyph[] = [];
  const dash: readonly number[] | undefined = side === "above" || t === "wall-cabinet" ? [1.2, 0.8] : undefined;
  const poly = (l: Local, part: Glyph["part"] = "detail", d = dash) => out.push({ pts: l.map((p) => fr(p.x, p.y)), closed: true, part, ...(d ? { dash: d } : {}) });
  const seg = (a: { x: number; y: number }, b: { x: number; y: number }) => out.push({ pts: [fr(a.x, a.y), fr(b.x, b.y)], closed: false, part: "detail", ...(dash ? { dash } : {}) });
  if (t === "rug") {
    poly(rect(-hx, -hy, W, D), "outline", [1, 0.8]);
    return out;
  }
  if (t.includes("lamp") || t.includes("plant") || t === "planter") {
    poly(ellipse(0, 0, Math.min(hx, hy), Math.min(hx, hy), 16), "outline");
    return out;
  }
  if (t.startsWith("bed") || t === "crib" || t === "bench-bed") {
    poly(rounded(-hx, -hy, W, D, 30 * MM), "outline");
    const single = t === "bed-twin" || t === "crib";
    const pillowW = single ? W - 160 * MM : W / 2 - 110 * MM;
    if (single) poly(rounded(-pillowW / 2, -hy + 60 * MM, pillowW, 260 * MM, 40 * MM));
    else {
      poly(rounded(-hx + 80 * MM, -hy + 60 * MM, pillowW, 260 * MM, 40 * MM));
      poly(rounded(hx - 80 * MM - pillowW, -hy + 60 * MM, pillowW, 260 * MM, 40 * MM));
    }
    seg({ x: -hx, y: -hy + D * 0.32 }, { x: hx, y: -hy + D * 0.32 });
    return out;
  }
  if (t.startsWith("sofa") || t === "armchair") {
    poly(rounded(-hx, -hy, W, D, 60 * MM), "outline");
    poly(rect(-hx + 20 * MM, -hy + 20 * MM, W - 40 * MM, D * 0.25));
    poly(rect(-hx + 20 * MM, -hy + D * 0.25 + 20 * MM, 140 * MM, D * 0.75 - 40 * MM));
    poly(rect(hx - 160 * MM, -hy + D * 0.25 + 20 * MM, 140 * MM, D * 0.75 - 40 * MM));
    return out;
  }
  if (t.startsWith("dining-table")) {
    poly(rect(-hx, -hy, W, D), "outline");
    for (const c of chairs(t, W, D)) poly(c);
    return out;
  }
  if (t.includes("chair") || t.includes("stool") || t === "ottoman") {
    poly(rounded(-hx, -hy, W, D, 40 * MM), "outline");
    if (t.includes("chair")) seg({ x: -hx, y: -hy + 80 * MM }, { x: hx, y: -hy + 80 * MM });
    return out;
  }
  if (t === "refrigerator" || t === "range" || t === "base-cabinet" || t === "tall-cabinet" || t === "kitchen-island") {
    poly(rect(-hx, -hy, W, D), "outline");
    if (t === "range") for (const [cx, cy] of [[-W * 0.22, -D * 0.2], [W * 0.22, -D * 0.2], [-W * 0.22, D * 0.2], [W * 0.22, D * 0.2]] as const) poly(ellipse(cx, cy, W * 0.13, W * 0.13, 14));
    else if (t === "refrigerator" || t === "tall-cabinet") seg({ x: -hx, y: -hy }, { x: hx, y: hy });
    return out;
  }
  if (t === "wall-cabinet") {
    poly(rect(-hx, -hy, W, D), "outline", [1.2, 0.8]);
    return out;
  }
  if (t === "wardrobe" || t === "bookshelf" || t === "bookcase-tall" || t === "dresser" || t === "sideboard") {
    poly(rect(-hx, -hy, W, D), "outline");
    if (t === "wardrobe") seg({ x: -hx + 60 * MM, y: 0 }, { x: hx - 60 * MM, y: 0 });
    return out;
  }
  poly(rounded(-hx, -hy, W, D, 25 * MM), "outline");
  return out;
}

// ---- plumbing fixtures: outlines at true size ------------------------------------------------------------------------------------

export function fixtureGlyphs(f: FixtureSolid): Glyph[] {
  const fr = frameOf(f.at, f.rotation);
  const depth = f.depth, width = f.width, hx = depth / 2, hy = width / 2;
  const out: Glyph[] = [];
  const poly = (l: Local, part: Glyph["part"] = "detail") => out.push({ pts: l.map((p) => fr(p.x, p.y)), closed: true, part });
  const seg = (a: { x: number; y: number }, b: { x: number; y: number }) => out.push({ pts: [fr(a.x, a.y), fr(b.x, b.y)], closed: false, part: "detail" });
  const outline = (l: Local) => poly(l, "outline");
  switch (f.kind) {
    case "toilet":
      outline(rounded(-hx, -hy, depth * 0.3, width, 40 * MM));
      poly(ellipse(-hx + depth * 0.3 + depth * 0.33, 0, depth * 0.34, width * 0.42));
      poly(ellipse(-hx + depth * 0.3 + depth * 0.33, 0, depth * 0.24, width * 0.3));
      break;
    case "lavatory":
      outline(rounded(-hx, -hy, depth, width, 40 * MM));
      poly(ellipse(hx * 0.1, 0, depth * 0.34, width * 0.36));
      break;
    case "kitchen-sink":
      outline(rect(-hx, -hy, depth, width));
      poly(rounded(-hx + 70 * MM, -hy + 50 * MM, depth - 140 * MM, width / 2 - 75 * MM, 40 * MM));
      poly(rounded(-hx + 70 * MM, 25 * MM, depth - 140 * MM, width / 2 - 75 * MM, 40 * MM));
      break;
    case "shower":
      outline(rect(-hx, -hy, depth, width));
      seg({ x: -hx, y: -hy }, { x: hx, y: hy });
      seg({ x: hx, y: -hy }, { x: -hx, y: hy });
      poly(ellipse(0, 0, 45 * MM, 45 * MM, 12));
      break;
    case "bathtub":
      outline(rounded(-hx, -hy, depth, width, 60 * MM));
      poly(rounded(-hx + 70 * MM, -hy + 90 * MM, depth - 140 * MM, width - 180 * MM, 160 * MM));
      break;
    case "dishwasher":
    case "washing-machine":
      outline(rect(-hx, -hy, depth, width));
      if (f.kind === "washing-machine") poly(ellipse(0, 0, Math.min(hx, hy) * 0.62, Math.min(hx, hy) * 0.62));
      else seg({ x: hx - 60 * MM, y: -hy + 40 * MM }, { x: hx - 60 * MM, y: hy - 40 * MM });
      break;
    case "water-heater":
      outline(ellipse(0, 0, Math.min(hx, hy), Math.min(hx, hy)));
      poly(ellipse(0, 0, Math.min(hx, hy) * 0.55, Math.min(hx, hy) * 0.55));
      break;
    case "hose-bib":
      outline(ellipse(0, 0, 60 * MM, 60 * MM, 12));
      break;
    case "utility-sink":
      outline(rect(-hx, -hy, depth, width));
      poly(rounded(-hx + 50 * MM, -hy + 50 * MM, depth - 100 * MM, width - 100 * MM, 40 * MM));
      break;
    case "floor-drain":
      outline(ellipse(0, 0, 75 * MM, 75 * MM, 16));
      seg({ x: -50 * MM, y: -50 * MM }, { x: 50 * MM, y: 50 * MM });
      seg({ x: 50 * MM, y: -50 * MM }, { x: -50 * MM, y: 50 * MM });
      break;
    case "water-service":
      outline(rect(-hx, -hy, depth, width));
      poly(ellipse(0, 0, Math.min(hx, hy) * 0.6, Math.min(hx, hy) * 0.6, 14));
      seg({ x: -hx * 0.6, y: 0 }, { x: hx * 0.6, y: 0 });
      break;
    case "sewer-connection":
      outline(ellipse(0, 0, 100 * MM, 100 * MM, 16));
      poly(rect(-35 * MM, -35 * MM, 70 * MM, 70 * MM));
      break;
    default:
      outline(rect(-hx, -hy, depth, width));
  }
  return out;
}

/** The plan area a piece's symbol takes (the outline and, for a dining table, its chairs), as the corner points to take a box round; a rug lies under everything and takes none. */
export function symbolExtent(f: FurnitureSolid | FixtureSolid): Pt[] | null {
  if ("furniture" in f) {
    if (f.kind === "rug") return null;
    const fr = frameOf(f.at, f.rotation);
    const parts: Local[] = [rect(-f.width / 2, -f.depth / 2, f.width, f.depth), ...chairs(f.kind, f.width, f.depth)];
    return parts.flatMap((p) => p.map((q) => fr(q.x, q.y)));
  }
  return f.ring;
}
