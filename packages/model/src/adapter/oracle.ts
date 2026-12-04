/**
 * The rules a derived house is held to against the old house it was derived from: what the import said came across did, the kinds the model cannot hold are exactly the listed
 * `element.unsupported`, no wall end moved further than the snap radius unless a wall left out is listed, and the derived house is a valid old house. `named` adds the checks a house followed
 * edit by edit can also be held to (a room keeps its name and use, an opening its width and place).
 *
 * This is the oracle the translator (`shadow.ts`) is tested against (`checkShadow`). It was the stage 1 cross-check's rule set, which is gone; nothing in the studio calls it.
 */
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { safeParseHouseModel } from "@hearth/engine/src/core/model/schema";
import type { RoundTrip } from "./roundtrip";

/** The importer's snap radius in millimetres (its default). A wall end that moved further than this, plus a millimetre for rounding, is not a snap. */
const SNAP_MM = 60;

// The element kinds the model holds (so a difference in them is the import's own, listed under its other codes); every other kind is `element.unsupported`.
const CARRIED = new Set(["wall", "room", "door", "window", "roof", "plumbing.stack", "plumbing.fixture", "plumbing.run", "post", "beam", "furnishings.object", "finishes.finish"]);

/** The losses that leave one element of a service (a fitting or a line) out: a path that never moves, a size the model refuses. */
const SERVICE_LEFT_OUT = ["line.path", "line.size", "fitting.size", "fitting.self-control"];

const TRIMMING = ["wall.overlaps", "wall.crosses", "wall.duplicate", "wall.too-short"];

/**
 * The rules of the cross-check, for any derived house against its old one: what the import said came across did, the kinds the model cannot hold are exactly the listed
 * `element.unsupported`, no wall end moved further than the snap radius unless a wall left out is listed, and the derived house is a valid old house. `named` adds the checks a
 * house followed edit by edit can also be held to: a room keeps its name and use, an opening its width and place.
 */
export function judge(derived: HouseModel, rt: Omit<RoundTrip, "ledger">, came: Record<string, [number, number]>, losses: Record<string, number>, named = false): { problems: string[]; unsupported: number } {
  const problems: string[] = [];
  if (rt.walls.matched !== (came.walls?.[0] ?? 0)) problems.push("walls.count");
  if (rt.rooms.matched !== (came.rooms?.[0] ?? 0)) problems.push("rooms.count");
  if (rt.openings.matched !== (came.openings?.[0] ?? 0)) problems.push("openings.count");
  // Posts and beams (v1.4): as many as the importer carried.
  if ((rt.kinds.post?.[1] ?? 0) !== (came.posts?.[0] ?? 0)) problems.push("posts.count");
  if ((rt.kinds.beam?.[1] ?? 0) !== (came.beams?.[0] ?? 0)) problems.push("beams.count");
  // Furniture and finishes (v1.5).
  if ((rt.kinds["furnishings.object"]?.[1] ?? 0) !== (came.furnishings?.[0] ?? 0)) problems.push("furnishings.count");
  if ((rt.kinds["finishes.finish"]?.[1] ?? 0) !== (came.finishSlots?.[0] ?? 0)) problems.push("finishes.count");
  // Kinds the model cannot hold are dropped, and the import lists each as `element.unsupported`: the two numbers must be the same.
  let unsupported = 0;
  for (const [kind, [was, now_]] of Object.entries(rt.kinds)) if (!CARRIED.has(kind)) unsupported += Math.max(0, was - now_);
  // (a duct or a cable that goes nowhere, and a fitting or line of a size the model refuses, are left out and listed under their own codes: each is one element the derived house does not have)
  const leftOut = SERVICE_LEFT_OUT.reduce((n, code) => n + (losses[code] ?? 0), 0);
  if (unsupported !== (losses["element.unsupported"] ?? 0) + leftOut) problems.push("unsupported.count");
  // A wall (or a piece of one) the import left out is listed under `wall.*`, and the pieces that are left end elsewhere: a shift is a problem only where nothing of the kind is listed.
  const trimmed = TRIMMING.reduce((n, code) => n + (losses[code] ?? 0), 0);
  if (trimmed === 0 && rt.walls.endShiftMm.max > SNAP_MM + 1) problems.push("shift");
  if (named) {
    if (rt.rooms.nameSame < rt.rooms.matched) problems.push("room.name");
    // A use the model holds under another name (an office is a study) is listed as `room.use-mapped`; only a difference past those is a problem.
    if (rt.rooms.matched - rt.rooms.typeSame > (losses["room.use-mapped"] ?? 0)) problems.push("room.use");
    if (rt.openings.widthChangeMm.max > 1) problems.push("opening.width");
    if (rt.openings.heightSame < rt.openings.matched) problems.push("opening.height");
    if (rt.roofs.derived !== (came.roofs?.[0] ?? 0)) problems.push("roofs.count");
  }
  if (!safeParseHouseModel(derived).success) problems.push("derived.invalid");
  return { problems, unsupported };
}
