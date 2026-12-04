/**
 * A door drawn as a door: a leaf hinged at the first end of its opening and standing open at the angle the walkthrough and the 3D view show it, a lever handle on each face of it, two leaves
 * for a double door, and a glazed sliding leaf in its frame for a patio door. The numbers are the look package's (`OPENING`), the old view's own.
 *
 * All of it is worked out along the opening (`s` from its first end) and across the wall (`t` from its centreline, positive on the left looking along it), in tenths of a millimetre, and
 * put in the plan by the opening's own direction.
 */
import { OPENING } from "@hearth/look";
import type { ResolvedOpening } from "@hearth/compiler";
import { Geo, type P2 } from "./geo";

export interface DoorGeo {
  /** The solid leaf or leaves (none for a sliding door, whose leaf is glass). */
  leaf: Geo;
  /** The glazing of a sliding leaf. */
  glass: Geo;
  /** The stiles and rails of a sliding leaf, painted like a window frame. */
  rails: Geo;
  /** The handles, in metal. */
  handles: Geo;
}

const mm = (n: number): number => n * 10;

/** The door of an opening, or null if the opening is a window or has no leaf (an opening left open). */
export function doorOf(o: ResolvedOpening): DoorGeo | null {
  if (o.kind !== "door" || o.style === "opening") return null;
  const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len, uy = dy / len;
  const at = (s: number, t: number): P2 => ({ x: o.a.x + ux * s - uy * t, y: o.a.y + uy * s + ux * t });
  const out: DoorGeo = { leaf: new Geo(), glass: new Geo(), rails: new Geo(), handles: new Geo() };
  const height = o.head - o.sill;
  const leafH = Math.max(mm(400), height - mm(OPENING.doorFrameMm) * OPENING.leafShortOfFrame);
  const thick = mm(OPENING.leafThickMm);
  /** A box along a leaf from `from` to `to` (from its hinge, the way it points) and `half` either side of its middle, between two heights. */
  const along = (geo: Geo, hinge: number, dir: { s: number; t: number }, from: number, to: number, half: number, z0: number, z1: number): void => {
    const corner = (a: number, b: number): P2 => at(hinge + dir.s * a - dir.t * b, dir.t * a + dir.s * b);
    geo.prism([corner(from, half), corner(to, half), corner(to, -half), corner(from, -half)], z0, z1);
  };
  const point = (base: 1 | -1, yaw: number) => ({ s: base * Math.cos(yaw), t: -base * Math.sin(yaw) });
  const swung = (hinge: number, base: 1 | -1, yaw: number, width: number): void => {
    const dir = point(base, yaw);
    along(out.leaf, hinge, dir, 0, width, thick / 2, o.sill, o.sill + leafH);
    // a lever on each face, near the free edge, at hand height
    const edge = width - mm(OPENING.handleFromEdgeMm), half = mm(OPENING.handleMm) / 2, depth = mm(OPENING.handleDepthMm) / 2;
    const h = o.sill + mm(OPENING.handleHeightMm);
    along(out.handles, hinge, dir, edge - half, edge + half, thick / 2 + mm(OPENING.handleProudMm), h - depth, h + depth);
  };
  const open = OPENING.leafOpenRad;
  if (o.style === "sliding") {
    const width = len * OPENING.slidingLeafShare;
    const from = len / 2 + width * OPENING.slidingShift - width / 2;
    const stile = mm(OPENING.sliderStileMm), top = o.sill + leafH;
    const slide = { s: 1, t: 0 };
    along(out.glass, from, slide, stile, width - stile, mm(18) / 2, o.sill + stile, top - stile);
    along(out.rails, from, slide, 0, width, thick / 2, top - stile, top);
    along(out.rails, from, slide, 0, width, thick / 2, o.sill, o.sill + stile);
    along(out.rails, from, slide, 0, stile, thick / 2, o.sill + stile, top - stile);
    along(out.rails, from, slide, width - stile, width, thick / 2, o.sill + stile, top - stile);
  } else if (o.style === "double") {
    const width = len * OPENING.doubleLeafShare;
    swung(0, 1, -open, width);
    swung(len, -1, open, width);
  } else {
    swung(0, 1, o.swing === "left" ? -open : open, len - mm(OPENING.doorFrameMm) * OPENING.singleShortOfFrame);
  }
  return out;
}
