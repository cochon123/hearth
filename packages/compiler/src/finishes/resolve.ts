/**
 * What the finishes of a resolved building say, as a product of the building and its document: every finish a person chose, with whether it sits on a face that looks outside; for every wall face, the
 * stretches of it by the room they look into (and where along the wall each runs) with the finishes laid up the wall in order (what was chosen, then the room's walls, then the outside skin or what
 * Hearth picks for the room) and what would be there with nothing chosen, and whether a shower or a bath stands against it; and, for every room and roof, what its floor, ceiling and covering are. The
 * engine owns the algorithms (`@hearth/engine/finishes`); what a finish may go on, and what a wet or outside face needs, is the check's; how much of each material the house needs is the quantities'.
 */
import { wallRuns, type Doc } from "@hearth/model";
import {
  BACKSPLASH_REACH_MM,
  FINISH_MATERIALS,
  SHOWER_FACE_REACH_MM,
  clipLayers,
  defaultCeilingMaterial,
  defaultFloorMaterial,
  defaultRoofMaterial,
  envelopeWallBand,
  full,
  nearFace,
  roomOnFace,
  wallDefaultBands,
  wallFaceSpansIn,
  type BandDraft,
  type FaceRoom,
  type FaceWall,
} from "@hearth/engine/finishes";
import { pointInPolygon } from "@hearth/engine/services";
import { resolveEnvelope } from "../envelope";
import { buildingPlan } from "../services/plan";
import type { Product, Pt, ResolvedBuilding } from "../types";

export interface ChosenFinishFact extends Product {
  /** What it is on: for the face of a wall, the wall's straight run (the wall as a person sees it) and the run's side, with `piece` the piece of it that wears this finish. */
  host: string;
  piece: string | null;
  /** Which collection of the document the host is in. */
  of: "walls" | "spaces" | "openings" | "roofs" | "fixtures" | "furnishings";
  surface: string;
  material: string;
  /** For the face of a wall: that no room looks onto it and the wall is an outside wall. */
  outside: boolean;
  /** For an opening: whether it is a door or a window. */
  opening: "door" | "window" | null;
  storey: string | null;
}
export interface FaceFact extends Product {
  /** The piece of wall, and the face of it in the piece's own direction; `run` and `runSide` say the same face in the wall's straight run (the wall as a person sees it). */
  wall: string;
  side: "left" | "right";
  run: string;
  runSide: "left" | "right";
  storey: string;
  /** The room this stretch of the face looks into; null for open air. */
  room: string | null;
  external: boolean;
  /** The wall has a finish of its own on this face; the room has one for its walls. */
  chosen: boolean;
  roomWalls: boolean;
  /** A shower or a bath stands within reach of this face, inside its room. */
  shower: boolean;
  /** Where this stretch runs along the piece, from its first corner, tenths of a millimetre. */
  from: number;
  to: number;
  /** From the floor up: the material and the height it runs to (tenths of a millimetre; null: to the top). */
  stack: { material: string; upTo: number | null }[];
  /** The same with nothing chosen (the room's walls, the outside skin or what Hearth picks): what a chosen finish is an upgrade on. */
  base: { material: string; upTo: number | null }[];
}
/** What a room's floor and ceiling and a roof's covering are: chosen, or what Hearth picks. */
export interface SurfaceFact extends Product {
  host: string;
  of: "spaces" | "roofs";
  surface: "floor" | "ceiling" | "covering";
  material: string;
  /** What it would be with nothing chosen. */
  base: string;
}
export interface FinishesProduct extends Product {
  method: "engine-finishes-v1";
  chosen: ChosenFinishFact[];
  faces: FaceFact[];
  surfaces: SurfaceFact[];
}
export const emptyFinishes = (): FinishesProduct => ({ id: "finishes/building", key: "finishes/building", source: [], method: "engine-finishes-v1", chosen: [], faces: [], surfaces: [] });
const mm = (p: Pt): { x: number; y: number } => ({ x: p.x / 10, y: p.y / 10 });
const byId = (a: { id: string }, c: { id: string }): number => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0);
/** What a space open to the sky is paved in where nothing is chosen: polished concrete, the catalogue's outdoor-grade floor. */
const PAVING = "concrete-polished";
type Chosen = { material: string; upTo?: number; color?: string; rotation?: number };

export function resolveFinishes(b: ResolvedBuilding, doc: Doc): FinishesProduct {
  const out = emptyFinishes();
  const plan = buildingPlan(b);
  const envelopeWall = resolveEnvelope(b).wall.layers.map((l) => ({ material: l.material as string }));
  const fact = (id: string, source: string[]): Product => ({ id: `finishes/${id}`, key: out.key, source });
  // a room open to the sky is open air, not a room a face looks into
  const roomsOn = (storey: string): (FaceRoom & { roomType: string })[] => plan.roomsOn(storey).filter((r) => !r.tags?.includes("envelope:open-to-sky")).map((r) => ({ id: r.id, polygon: r.polygon, roomType: r.roomType }));
  const rooms = new Map(b.storeys.map((s) => [s.id, roomsOn(s.id)]));
  const spans = new Map<string, ReturnType<typeof wallFaceSpansIn>>();
  const showers = b.fixtures.filter((f) => f.kind === "shower" || f.kind === "bathtub").map((f) => ({ levelId: f.storey, ...mm(f.at) }));
  // what a kitchen wall's splash zone is measured from: a sink, a base cabinet, a range
  const splash = [...b.fixtures.filter((f) => f.kind === "kitchen-sink").map((f) => ({ levelId: f.storey, ...mm(f.at) })), ...b.furniture.filter((f) => f.kind === "base-cabinet" || f.kind === "range").map((f) => ({ levelId: f.storey, ...mm(f.at) }))];
  const spanOf = (w: FaceWall, side: "left" | "right") => {
    const key = `${w.id}:${side}`;
    let held = spans.get(key);
    if (!held) spans.set(key, (held = wallFaceSpansIn(rooms.get(w.levelId) ?? [], w, side)));
    return held;
  };
  // The pieces of a straight run are finished each by itself (the document keeps the finishes on the piece), in the direction of the piece. The wall a person sees is its run, so a finding names the run
  // and the run's side (a piece drawn the other way round has its sides swapped).
  const runs = wallRuns(doc, "support");
  const outsideSet = new Set(b.outside);
  const runOfPiece = new Map<string, { run: string; reversed: boolean }>();
  for (const run of runs.runs.values()) for (const piece of run.pieces) runOfPiece.set(piece.id, { run: run.id, reversed: piece.reversed });
  const add = (host: string, of: ChosenFinishFact["of"], surface: string, c: Chosen | undefined, extra: Partial<ChosenFinishFact> = {}) => {
    if (!c) return;
    out.chosen.push({ ...fact(`chosen/${of}/${extra.piece ?? host}/${surface}`, [`${of}/${extra.piece ?? host}`]), host, piece: null, of, surface, material: c.material, outside: false, opening: null, storey: null, ...extra });
  };
  for (const solid of b.walls) {
    const wall = doc.walls[solid.wall];
    if (!wall) continue;
    const held = runOfPiece.get(solid.wall) ?? { run: solid.wall, reversed: false };
    const face: FaceWall = { id: solid.wall, a: mm(solid.axis[0]), b: mm(solid.axis[1]), thicknessMm: solid.thickness / 10, levelId: solid.storey };
    const external = outsideSet.has(solid.wall);
    for (const side of ["left", "right"] as const) {
      const runSide = held.reversed ? (side === "left" ? "right" : "left") : side;
      const chosen = wall.finishes?.[side] as Chosen | undefined;
      const stretches = spanOf(face, side);
      // a face looks outside when the wall is an outside wall and no room is on the side it faces
      add(held.run, "walls", runSide, chosen, { piece: solid.wall, outside: external && roomOnFace(rooms.get(face.levelId) ?? [], face, side) === null, storey: face.levelId });
      for (const [index, stretch] of stretches.entries()) {
        const space = stretch.roomId ? doc.spaces[stretch.roomId as keyof Doc["spaces"]] : undefined;
        const roomWalls = space?.finishes?.walls as Chosen | undefined;
        const room = stretch.roomId ? rooms.get(face.levelId)?.find((r) => r.id === stretch.roomId) : undefined;
        // a material the collection does not have is stored and reported by the model; there is nothing here to lay up
        const known = (c: Chosen | undefined): Chosen | undefined => (c && c.material in FINISH_MATERIALS ? c : undefined);
        const inRoom = (p: { x: number; y: number }) => !room || pointInPolygon(p, room.polygon as { x: number; y: number }[]);
        const shower = nearFace(face, side, showers.filter(inRoom), face.levelId, SHOWER_FACE_REACH_MM);
        const backsplash = nearFace(face, side, splash.filter(inRoom), face.levelId, BACKSPLASH_REACH_MM);
        const band = (c: Chosen, source: BandDraft["source"]): BandDraft => ({ ...full(c.material as never, source, c.color), ...(c.upTo !== undefined ? { upToMm: c.upTo / 10 } : {}) });
        const usual: BandDraft[] = !room && external ? [envelopeWallBand(envelopeWall)] : wallDefaultBands(room?.roomType as never, shower, backsplash);
        const layers: BandDraft[][] = [];
        if (known(chosen)) layers.push([band(chosen!, "chosen")]);
        if (known(roomWalls)) layers.push([band(roomWalls!, "room")]);
        layers.push(usual);
        const bands = (stack: ReturnType<typeof clipLayers>) => stack.map((x) => ({ material: x.materialId as string, upTo: x.upToMm === undefined ? null : Math.round(x.upToMm * 10) }));
        out.faces.push({ ...fact(`face/${solid.wall}/${side}/${index}`, [`walls/${solid.wall}`]), wall: solid.wall, side, run: held.run, runSide, storey: face.levelId, room: stretch.roomId, external, chosen: !!chosen, roomWalls: !!roomWalls, shower, from: Math.round(stretch.fromMm * 10), to: Math.round(stretch.toMm * 10), stack: bands(clipLayers(layers)), base: bands(clipLayers([usual])) });
      }
    }
  }
  // everything else a person chose a finish for
  const storeyOfSpace = (id: string) => doc.spaces[id as keyof Doc["spaces"]]?.storey ?? null;
  for (const space of Object.values(doc.spaces)) for (const surface of ["floor", "ceiling", "walls"] as const) add(space.id, "spaces", surface, space.finishes?.[surface] as Chosen | undefined, { storey: storeyOfSpace(space.id) });
  for (const opening of Object.values(doc.openings)) {
    const wall = doc.walls[opening.wall];
    for (const surface of ["leaf", "frame"] as const) add(opening.id, "openings", surface, opening.finishes?.[surface] as Chosen | undefined, { opening: opening.kind === "window" ? "window" : "door", storey: wall?.storey ?? null });
  }
  for (const roof of Object.values(doc.roofs)) add(roof.id, "roofs", "covering", roof.finishes?.covering as Chosen | undefined, { storey: roof.storey });
  for (const fixture of Object.values(doc.fixtures)) for (const surface of ["body", "accent"] as const) add(fixture.id, "fixtures", surface, fixture.finishes?.[surface] as Chosen | undefined, { storey: fixture.storey });
  for (const piece of Object.values(doc.furnishings)) for (const surface of ["body", "accent"] as const) add(piece.id, "furnishings", surface, piece.finishes?.[surface] as Chosen | undefined, { storey: piece.storey });
  // what each room's floor and ceiling and each roof's covering is
  const envelope = resolveEnvelope(b);
  const useOf = new Map(b.labels.map((l) => [l.space, l.use === "unassigned" || l.use === "outdoor" ? "other" : l.use]));
  const surface = (host: string, of: SurfaceFact["of"], name: SurfaceFact["surface"], chosen: Chosen | undefined, base: string) => {
    const material = chosen && chosen.material in FINISH_MATERIALS ? chosen.material : base;
    out.surfaces.push({ ...fact(`surface/${of}/${host}/${name}`, [`${of}/${host}`]), host, of, surface: name, material, base });
  };
  const sky = new Set(b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space));
  for (const space of Object.values(doc.spaces)) {
    if (!b.rooms.some((r) => r.space === space.id && r.part === "own")) continue;
    const type = (useOf.get(space.id) ?? "other") as never;
    // A space open to the sky has no ceiling, and its floor is paving (the catalogue's outdoor-grade floor), not an interior finish.
    surface(space.id, "spaces", "floor", space.finishes?.floor as Chosen | undefined, sky.has(space.id) ? PAVING : defaultFloorMaterial(type));
    if (!sky.has(space.id)) surface(space.id, "spaces", "ceiling", space.finishes?.ceiling as Chosen | undefined, defaultCeilingMaterial(type));
  }
  for (const roof of Object.values(doc.roofs)) {
    const solid = b.roofs.find((r) => r.roof === roof.id);
    if (!solid) continue;
    const base = defaultRoofMaterial({ climate: envelope.climate, roofLayers: envelope.roof.layers }, { flat: solid.form === "flat" || solid.pitch <= 0 }).materialId;
    surface(roof.id, "roofs", "covering", roof.finishes?.covering as Chosen | undefined, base);
  }
  out.source = [...new Set(out.chosen.flatMap((c) => c.source).concat(out.faces.flatMap((f) => f.source), out.surfaces.flatMap((f) => f.source)))].sort();
  out.chosen.sort(byId);
  out.faces.sort(byId);
  out.surfaces.sort(byId);
  return out;
}
