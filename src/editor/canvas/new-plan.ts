/**
 * The compiler's plan of a storey, as SVG elements in the plan view's own coordinates (model millimetres, the house where the old painter put it). Pure: a compiled house in, markup out.
 * Step 5 of the rebuild: the plan view's base is drawn by `packages/compiler`'s plan painter, the one the printed sheet and the pictures use; the old system layers keep what the person
 * works with (selection, hover, the drawing in progress).
 */
import type { PlanDrawing, ResolvedBuilding, Trades } from "@hearth/compiler";
import type { RoomType } from "@/core/model/defaults";
import type { CompiledHouse } from "@/editor/compiled-house";
import { planPainter } from "@/editor/compiled-house";
import { houseUnits } from "@/core/model/settings";

/** Model millimetres per paper millimetre at the drawing's own scale, 1:50 (a cut wall a 35 mm pen, a figure 125 mm high). The ratio actually drawn follows the zoom: `ratioForScale`. */
export const PLAN_RATIO = 50;

/** The height of the plane a plan is cut at: the compiler's `DEFAULT_HEIGHT` (a test holds the two equal), written here so that asking for it does not load the compiler. */
export const CUT_HEIGHT = 12000;

/** The scales a plan is drawn at, as a printed set has them: a step between them redraws the writing and the pens at the new size. */
export const PLAN_RATIOS = [10, 20, 50, 100, 200, 400, 800] as const;
/** Screen pixels to a millimetre of paper: a figure 2.5 mm high is about ten pixels, a pen of 0.18 mm about 0.7 px. The writing stays readable while the person zooms. */
const PX_PER_PAPER_MM = 4;

/** The ratio at which the plan's writing is about ten pixels high at this camera scale (screen pixels per millimetre of house): the nearest of the printed scales. */
export function ratioForScale(pixelsPerMm: number): (typeof PLAN_RATIOS)[number] {
  const wanted = PX_PER_PAPER_MM / Math.max(pixelsPerMm, 1e-6);
  let best: (typeof PLAN_RATIOS)[number] = PLAN_RATIOS[0];
  for (const r of PLAN_RATIOS) if (Math.abs(Math.log(r / wanted)) < Math.abs(Math.log(best / wanted))) best = r;
  return best;
}

/** The trades the compiler's plan draws, by the id of their layer. */
export const COMPILER_TRADES: readonly string[] = ["plumbing", "electrical", "hvac"];
/** The layers whose things the compiler's plan picks: the architecture, the structure, the furniture and the trades. */
export const PICK_SYSTEMS: readonly string[] = ["architecture", "structure", "furnishings", ...COMPILER_TRADES];

export interface NewPlanOptions {
  /** The page is dark: the ink is turned round. */
  dark: boolean;
  /** The colour of the page, which is what the drawing's white is. */
  background: string;
  /** What is left out of the drawing because its layer is switched off: the furniture, the structure (the beams and the posts), the plumbing fixtures (the pipes go with the plumbing's role). */
  leaveOut: { furniture: boolean; structure: boolean; fixtures: boolean };
}

/**
 * What the drawing of a storey is made of, as a short text: every product the plane meets on it (the walls, corners, crowns, rooms, names, posts, beams, furniture, fixtures, floors, the
 * stairs that touch it) and the walls that bear. Two buildings with the same text for a storey give the same drawing of it, so an edit on another storey, or one that moved nothing here,
 * leaves this storey's drawing, its markup and what React holds as they were. Computed once per building and storey.
 */
function storeySignature(b: ResolvedBuilding, storey: string): string {
  const here = <T extends { storey: string }>(list: readonly T[]) => list.filter((x) => x.storey === storey);
  const level = b.storeys.find((s) => s.id === storey);
  const walls = here(b.walls);
  const bearing = new Set(b.bearing);
  const z = level ? level.floor + CUT_HEIGHT : 0;
  const parts = [
    level,
    walls,
    here(b.joins),
    here(b.crowns),
    here(b.rooms),
    here(b.labels),
    here(b.floors),
    b.posts.filter((p) => p.storey === storey || (p.z0 <= z && z < p.z1)),
    here(b.beams),
    here(b.furniture),
    here(b.fixtures),
    here(b.pipes),
    b.stacks.filter((s) => s.storeys.includes(storey)),
    b.fittings.filter((f) => f.system === "electrical" && f.storey === storey),
    b.lines.filter((l) => l.system === "electrical" && l.storey === storey),
    b.fittings.filter((f) => f.system === "hvac" && f.storey === storey),
    b.lines.filter((l) => l.system === "hvac" && l.storey === storey),
    b.stairs.filter((s) => s.lowerStorey === storey || s.upperStorey === storey),
    // which of this storey's walls bear (the poché tells them apart): not the whole building's list, which an edit elsewhere can change
    walls.filter((w) => bearing.has(w.wall)).map((w) => w.wall),
  ];
  return hashText(JSON.stringify(parts));
}

/** FNV-1a over the text, 52 bits and its length: a key, not a proof (two different storeys of one house do not collide in practice, and a collision would only reuse a drawing). */
function hashText(text: string): string {
  let h1 = 0x811c9dc5, h2 = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x85ebca6b);
  }
  return `${text.length.toString(36)}.${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

const signatures = new WeakMap<ResolvedBuilding, Map<string, string>>();
const drawn = new Map<string, PlanDrawing>();
/** How many drawings are kept: the storeys a person looks at, at the scales they look at them. */
const DRAWINGS_KEPT = 24;
/** The painter is called this many times: for a test that says what an edit did not redraw. */
export const planWork = { drawings: 0 };

/**
 * The drawing of the storey of this level at this ratio. Made again only when what is on that storey changed (see `storeySignature`) or the ratio did: an edit on another storey, or one the
 * compile gave the same products for, returns the drawing already made, the very same object. Null when the level has no storey in the building or the painter is not loaded.
 */
export function planOfLevel(compiled: CompiledHouse, levelId: string, ratio: number = PLAN_RATIO, keep = true, trades: Trades = {}, detail: "full" | "plain" = "full"): { drawing: PlanDrawing; storey: string } | null {
  const storey = compiled.storeyOfLevel.get(levelId);
  const painter = planPainter();
  if (!storey || !painter) return null;
  let sigs = signatures.get(compiled.building);
  if (!sigs) signatures.set(compiled.building, (sigs = new Map()));
  let sig = sigs.get(storey);
  if (!sig) sigs.set(storey, (sig = storeySignature(compiled.building, storey)));
  const units = houseUnits(compiled.house.settings);
  const key = `${ratio}|${units}|${detail}|${trades.plumbing ?? "-"}|${trades.electrical ?? "-"}|${trades.heating ?? "-"}|${storey}|${sig}`;
  let drawing = drawn.get(key);
  if (drawing) {
    // most recently used last
    drawn.delete(key);
    drawn.set(key, drawing);
  } else {
    planWork.drawings++;
    drawing = painter.planDrawing(compiled.building, storey, { ratio, units, roofOutline: true, trades, detail });
    // a drawing made for a gesture in progress (a frame of a drag) is not kept: it would push the storeys a person looks at out of the cache
    if (keep) {
      drawn.set(key, drawing);
      if (drawn.size > DRAWINGS_KEPT) drawn.delete(drawn.keys().next().value as string);
    }
  }
  return { drawing, storey };
}

const FIXTURES = new Set(["fixture", "fixture-detail"]);
const FURNITURE = new Set(["furniture", "furniture-detail"]);
const STRUCTURE = new Set(["beam-above", "beam-axis", "beam-tag", "post-mark", "post-tag"]);

/** The SVG elements of a drawing: its primitives with the colours of the page, less what another layer draws. */
export function markupOf(drawing: PlanDrawing, options: NewPlanOptions): string | null {
  const painter = planPainter();
  if (!painter) return null;
  const keep = (p: { role: string }) => {
    if (options.leaveOut.fixtures && FIXTURES.has(p.role)) return false;
    if (options.leaveOut.furniture && FURNITURE.has(p.role)) return false;
    if (options.leaveOut.structure && STRUCTURE.has(p.role)) return false;
    return true;
  };
  return painter.planBody(drawing, { theme: options.dark ? "dark" : "light", paper: options.background, keep }).join("");
}

/**
 * The SVG elements of the plan of this level, or null if there is nothing to draw it from (the caller keeps painting the old way). A thing the person hid is not in the compiled house
 * (the app compiles the house as it is shown: `filteredViewModel`), so it is not in the picture; a cut wall is one mass, and could not be taken out of it by its id.
 */
export function newPlanMarkup(compiled: CompiledHouse, levelId: string, options: NewPlanOptions, ratio: number = PLAN_RATIO): string | null {
  const plan = planOfLevel(compiled, levelId, ratio);
  return plan ? markupOf(plan.drawing, options) : null;
}

/** A room's floor as a fill: the path of its outline (its courtyards cut out) and the type it is in the app's house, which decides the colour. */
export interface RoomFill {
  id: string;
  roomType: RoomType;
  d: string;
}

/** The floors of the rooms of this level, to be drawn under the drawing: one fill for each room the compiler made, by the old room's type. Null for a level the building has no storey for. */
export function roomFillsOf(compiled: CompiledHouse, levelId: string): RoomFill[] | null {
  const storey = compiled.storeyOfLevel.get(levelId);
  if (!storey) return null;
  const out: RoomFill[] = [];
  const P = (p: { x: number; y: number }) => `${Math.round(p.x) / 10} ${Math.round(p.y) / 10}`;
  const ring = (r: readonly { x: number; y: number }[]) => `M${r.map(P).join("L")}Z`;
  for (const r of compiled.building.rooms) {
    if (r.storey !== storey || r.part !== "own") continue;
    const old = compiled.oldIdOf(`spaces/${r.space}`);
    const el = old ? compiled.house.elements[old] : undefined;
    if (!el || el.kind !== "room") continue;
    out.push({ id: old!, roomType: el.roomType, d: [r.ring, ...r.holes].map(ring).join("") });
  }
  return out;
}
