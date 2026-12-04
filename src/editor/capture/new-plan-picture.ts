/**
 * The assistant's picture of a plan, drawn from the compiler's plan painter (step 5 of the rebuild) when the new plan is on. Pure: a compiled house in, the picture's SVG parts out.
 *
 * The picture is a bitmap of at most `maxEdge` pixels on its longest side, so the drawing is made at the printed ratio at which its writing is about ten pixels high at that size (the same
 * rule the plan on screen uses for its zoom: `ratioForScale`): a figure on a dimension string, a door number, a room's name are as readable in the picture as on the screen, and never
 * smaller than the old picture's room names (9 px and up; the old plan hid a name under 24 px of room and fell to 7 px before it gave up).
 */
import type { CompiledHouse } from "@/editor/compiled-house";
import { markupOf, planOfLevel, ratioForScale } from "@/editor/canvas/new-plan";

export interface PlanPicture {
  /** The painter's SVG elements, in the picture's own coordinates (model millimetres). */
  markup: string;
  viewBox: { x: number; y: number; w: number; h: number };
  /** Pixels. */
  width: number;
  height: number;
  /** Pixels to a millimetre of the house. */
  scale: number;
  ratio: number;
  /** The writing on the picture, by role, with the height of its letters in pixels. */
  texts: { role: string; px: number }[];
  /** Writing the painter could not place without lying over something: said by the painter, not drawn. */
  unplaced: number;
}

/** Paper millimetres of white round the drawing. */
const AROUND_MM = 2;

/** The picture of this level, or null when the building has no storey for it or the painter is not loaded. `systemId`: what is worked on; its own layer draws what the compiler also draws. */
export function planPictureOf(compiled: CompiledHouse, levelId: string, systemId: string, maxEdge: number): PlanPicture | null {
  let ratio = ratioForScale(0.05);
  for (let i = 0; i < 4; i++) {
    // the picture of a trade shows that trade over the architecture (and its fixtures); of anything else, the architecture alone
    const plan = planOfLevel(compiled, levelId, ratio, true, { plumbing: systemId === "plumbing" ? "active" : "off", electrical: systemId === "electrical" ? "active" : "off", heating: systemId === "hvac" ? "active" : "off" });
    if (!plan) return null;
    const { drawing } = plan;
    const w = (drawing.bounds.x1 - drawing.bounds.x0) / 10 + 2 * AROUND_MM * ratio;
    const h = (drawing.bounds.y1 - drawing.bounds.y0) / 10 + 2 * AROUND_MM * ratio;
    const scale = maxEdge / Math.max(w, h, 1);
    const wanted = ratioForScale(scale);
    // the ratio the writing is drawn at is the one its size on the picture asks for; the extent depends on the ratio, so it is found by drawing, a few times at most
    if (wanted !== ratio && i < 3) {
      ratio = wanted;
      continue;
    }
    const markup = markupOf(drawing, { dark: false, background: "#ffffff", leaveOut: { furniture: systemId === "furnishings", structure: systemId === "structure", fixtures: systemId !== "plumbing" } });
    if (markup === null) return null;
    const texts = drawing.prims.flatMap((p) => (p.t === "text" ? [{ role: p.role, px: p.size * ratio * scale }] : []));
    return {
      markup,
      viewBox: { x: drawing.bounds.x0 / 10 - AROUND_MM * ratio, y: drawing.bounds.y0 / 10 - AROUND_MM * ratio, w, h },
      width: Math.round(w * scale),
      height: Math.round(h * scale),
      scale,
      ratio,
      texts,
      unplaced: drawing.unplaced.length,
    };
  }
  return null;
}
