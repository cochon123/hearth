/**
 * How a house the app holds is checked: from the building the compiler makes of its document.
 *
 * The app holds a house two ways, the document (the history's head, `@hearth/model`) and the shape the old readers draw (`HouseModel`), which is derived from the document. A finding must come
 * from the document, so the shape is not imported again where the document is known: the studio hands the document and the ids that stand between it and the shape to `rememberSource`, and every
 * check of that shape (on the main thread, in the analysis worker, on the AI's preview of a turn) reads the same revision. A shape with no known document (a house a script built) goes through the
 * model's importer.
 *
 * The building's ids are the document's, so a finding is taken back to the shape's ids (`shapeIdOf`): a wall the model cut into pieces is the one wall the shape draws, a storey is the level it
 * stands for, a stack is one fitting on every storey it crosses. Without that a finding would point at an element the person cannot select.
 */
import { compileFull, compileIncremental, type Compiled, type ResolvedBuilding } from "@hearth/compiler";
import { patchBetween, type Doc, type Loss } from "@hearth/model";
import { documentOfShape, lossesOfShape } from "@hearth/engine/src/core/building-source";
import { idsOfShape, importHouse, type IdMaps } from "@hearth/model/adapter";
import type { Command } from "@hearth/engine/src/core/commands/types";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { roofOfRegion, roofRegionIds } from "./roof-regions";
import { quantityLinesOf } from "./quantity-lines";
import type { QuantityLine } from "@hearth/engine/src/core/quantities";
import { check, checkElectrical, checkFinishes, checkFurnishings, checkHvac, checkPlumbing, checkStructure } from "./check";
import type { BuildingRoomOutline } from "@hearth/engine/src/core/building-rooms";
import type { LostFact } from "@hearth/rules";

/** What a house is checked from: its document, and where each element of the shape is in it. */
export interface CheckSource {
  doc: Doc;
  ids: IdMaps;
  /** Old level id to the storey standing for it. */
  storeys: ReadonlyMap<string, string>;
  /**
   * What the importer left out of the document or changed to make it fit (the history's `losses`): known only for a house that came through the importer. A house made on the model has none to
   * name, the model refuses what it cannot hold. The ledger owes each one (a house is not ready while the importer holds something back).
   */
  losses?: readonly Loss[];
}

const sources = new WeakMap<HouseModel, CheckSource | null>();
/** Why the importer would not take a shape, in its own words. */
const refusals = new WeakMap<HouseModel, string>();
let resolver: ((model: HouseModel) => CheckSource | null) | null = null;

/** Where the app keeps the documents of the shapes it holds, asked for a shape nobody said `rememberSource` for (the studio's store, on the main thread). */
export function resolveSourcesWith(find: (model: HouseModel) => CheckSource | null): void {
  resolver = find;
}
const buildings = new WeakMap<Doc, ResolvedBuilding>();

/** Say which document a shape was derived from. The shape *is* the version (the store replaces it at every edit), so the answer is kept on it. */
export function rememberSource(model: HouseModel, source: CheckSource): void {
  sources.set(model, source);
}

/** What the shape is checked from: what was remembered, else what the importer makes of it. Null where the importer will not take the house. */
export function sourceOf(model: HouseModel): CheckSource | null {
  const known = sources.get(model);
  if (known !== undefined) return known;
  // A shape the model derived from a document is checked from that document: importing the shape again would give back what it lost as defaults (a roof's overhang, a space open to the sky).
  const derived = documentOfShape(model) as Doc | undefined;
  if (derived) {
    const { ids, storeys } = idsOfShape(derived, model);
    const losses = lossesOfShape(model) as readonly Loss[] | undefined;
    const source: CheckSource = { doc: derived, ids, storeys, ...(losses ? { losses } : {}) };
    sources.set(model, source);
    return source;
  }
  const held = resolver?.(model);
  if (held) return held;
  const imported = importHouse(model);
  if (!imported.ok) refusals.set(model, imported.report.failure ?? "the importer gave no reason");
  const source: CheckSource | null = imported.ok ? { doc: imported.history.head, ids: imported.ids, storeys: new Map<string, string>(), losses: imported.history.losses } : null;
  sources.set(model, source);
  return source;
}

/** The last building made, with what an incremental compile needs: the next document is usually this one plus an edit or two. */
let lastCompiled: Compiled | null = null;

/**
 * The building of a document, once for each document. It is made from the last building and what changed since (`compileIncremental`, the same building to the byte as a whole compile), so an
 * AI's step that adds an outlet does not make every wall, room and roof again. An unrelated document (another house, another branch) gives a large patch, and the compiler makes it whole.
 */
export function buildingOfDoc(doc: Doc): ResolvedBuilding {
  let building = buildings.get(doc);
  if (!building) {
    const compiled = lastCompiled ? compileIncremental(lastCompiled, doc, patchBetween(lastCompiled.doc, doc)) : compileFull(doc);
    lastCompiled = compiled;
    building = compiled.building;
    buildings.set(doc, building);
  }
  return building;
}

/** Split roof regions are measurements of the same roof the person can select. */
export function roofRegionOwners(building: ResolvedBuilding): Record<string, string> {
  return Object.fromEntries([...roofRegionIds(building)].filter(([region, id]) => region === id).map(([region]) => [region, roofOfRegion(region)]));
}

/** The ids of the shape for the ids of the building: every id the shape draws differently (a run's pieces, a storey's level) is mapped back; every other id is the same on both sides. */
export function shapeIdOf(source: CheckSource): (id: string) => string {
  const back = new Map<string, string>();
  for (const [old, pieces] of source.ids.walls) for (const piece of pieces) back.set(piece, old);
  for (const [old, now] of source.ids.openings) back.set(now, old);
  for (const [old, now] of source.ids.rooms) back.set(now, old);
  for (const [old, now] of source.ids.fixtures) back.set(now, old);
  for (const [old, now] of source.ids.furnishings) back.set(now, old);
  for (const [old, now] of source.ids.roofs) back.set(now, old);
  for (const [old, now] of source.ids.posts) back.set(now, old);
  for (const [old, now] of source.ids.beams) back.set(now, old);
  for (const [old, now] of source.ids.runs) back.set(now, old);
  for (const [old, now] of source.ids.services) back.set(now, old);
  for (const [old, now] of source.ids.stacks) if (!back.has(now)) back.set(now, old);
  for (const [level, storey] of source.storeys) back.set(storey, level);
  let regionOwners: Record<string, string> | undefined;
  // A finish is a field of what it covers; the shape draws it as an element named for its host and surface (`fin.<host>.<surface>`), and the host's id is the building's.
  return (id) => {
    const owner = id.includes("/") ? (regionOwners ??= roofRegionOwners(buildingOfDoc(source.doc)))[id] : undefined;
    const mapped = back.get(owner ?? id) ?? owner;
    if (mapped !== undefined || !id.startsWith("fin.")) return mapped ?? id;
    const dot = id.lastIndexOf(".");
    return `fin.${back.get(id.slice(4, dot)) ?? id.slice(4, dot)}${id.slice(dot)}`;
  };
}

function remapCommand(command: Command, back: (id: string) => string): Command {
  const payload = command.payload as Record<string, unknown> | undefined;
  if (!payload || typeof payload !== "object") return command;
  const next: Record<string, unknown> = { ...payload };
  for (const key of ["id", "wallId", "levelId", "roomId", "hostId"]) if (typeof next[key] === "string") next[key] = back(next[key] as string);
  return { ...command, payload: next } as Command;
}

/** A finding of the building, said in the ids of the shape. */
export function inShape(issue: Issue, back: (id: string) => string): Issue {
  return {
    ...issue,
    elementIds: [...new Set(issue.elementIds.map(back))],
    ...(issue.levelId ? { levelId: back(issue.levelId) } : {}),
    ...(issue.roomId ? { roomId: back(issue.roomId) } : {}),
    ...(issue.fix ? { fix: remapCommand(issue.fix, back) } : {}),
  };
}

/** The architecture findings for a shape, read from the building of its document. */
export function architectureFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  if (!source) {
    // The house cannot be turned into a building, so nothing can be said of it. Never a clean sheet.
    return [{
      id: "arch.check.unreadable",
      systemId: "architecture",
      code: "arch.check.unreadable",
      severity: "error",
      message: "The plan could not be checked: its walls could not be read as a building.",
      elementIds: [],
    }];
  }
  const back = shapeIdOf(source);
  return check(buildingOfDoc(source.doc)).map((issue) => inShape(issue, back));
}

/** The plumbing findings for a shape, read from the pipe-network product of the building of its document. */
export function plumbingFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  // A house the importer cannot read has already been told so by the architecture check.
  if (!source) return [];
  const back = shapeIdOf(source);
  return checkPlumbing(buildingOfDoc(source.doc)).map((issue) => inShape(issue, back));
}

/** The electrical findings for a shape, read from the electrical analyses of the building of its document. */
export function electricalFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  if (!source) return [];
  const back = shapeIdOf(source);
  return checkElectrical(buildingOfDoc(source.doc)).map((issue) => inShape(issue, back));
}

/** The heating and cooling findings for a shape, read from the heating analyses of the building of its document. */
export function hvacFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  if (!source) return [];
  const back = shapeIdOf(source);
  return checkHvac(buildingOfDoc(source.doc)).map((issue) => inShape(issue, back));
}

const lines = new WeakMap<HouseModel, QuantityLine[]>();

/**
 * A house that cannot be read as a building has no material list. It says so, in plain words with the importer's own reason: it is never an empty list, which a sheet would show as nothing to buy and
 * a price of nothing.
 */
export class MaterialListUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`The material list could not be made: this house could not be read as a building (${reason}). Nothing is priced until it can be.`);
    this.name = "MaterialListUnavailable";
  }
}

/**
 * The material list of a shape, read from the quantities of the building of its document: the lines of every system, once for each shape. The building is the one the studio shows when the shape is
 * known by its document (`rememberSource`, `rememberShapeDocument`); a shape that is only a shape is imported, and a house the importer refuses throws `MaterialListUnavailable`.
 */
export function quantityLines(model: HouseModel): QuantityLine[] {
  const known = lines.get(model);
  if (known) return known;
  const source = sourceOf(model);
  if (!source) throw new MaterialListUnavailable(refusals.get(model) ?? "the house was not given as a document");
  // (the stacks of one vertical line are one stack of the building: a stack line names every one of them)
  const stackMembers = new Map<string, string[]>();
  for (const [old, now] of source.ids.stacks) stackMembers.set(now, [...(stackMembers.get(now) ?? []), old]);
  const finishes = new Map<string, string>();
  for (const el of Object.values(model.elements)) if (el.kind === "finishes.finish") finishes.set(`${(el as { hostId: string }).hostId}|${(el as { surface: string }).surface}`, el.id);
  const made = quantityLinesOf(buildingOfDoc(source.doc), { back: shapeIdOf(source), has: (id) => id in model.elements, stacks: (id) => stackMembers.get(id) ?? [], finish: (host, surface) => finishes.get(`${host}|${surface}`) });
  lines.set(model, made);
  return made;
}

/**
 * The ids of the building for the ids of the shape: the inverse of `shapeIdOf`. A level is the storey standing for it. An id the building does not carry (a thing the importer left out) is the same on
 * both sides.
 *
 * A wall is named by the run it is part of, by the run's own id (`runs.ts`: the pieces of one straight wall end to end, whichever walls of the drawing they came from): the one rule the checks, the
 * ledger's facts and every obligation go by. `runOf` says it for a piece (`ledgerFactsOf(building).walls`); without it a wall is its first piece, which is its run's id only where the run is that one wall.
 */
export function buildingIdOf(source: CheckSource, runOf: (piece: string) => string | undefined = () => undefined): (id: string) => string {
  const forward = new Map<string, string>();
  for (const [old, pieces] of source.ids.walls) if (pieces[0] !== undefined) forward.set(old, runOf(pieces[0]) ?? pieces[0]);
  for (const map of [source.ids.openings, source.ids.rooms, source.ids.fixtures, source.ids.furnishings, source.ids.roofs, source.ids.posts, source.ids.beams, source.ids.runs, source.ids.services, source.storeys]) for (const [old, now] of map) forward.set(old, now);
  return (id) => forward.get(id) ?? id;
}

/** What the importer recorded about the elements of the drawing, for the ledger (`LostFact`): the ids are the drawing's, because the building has nothing under them where the element was left out. */
export function lostOf(source: CheckSource): LostFact[] {
  const out: LostFact[] = [];
  for (const l of source.losses ?? []) {
    if (l.at.startsWith("elements/")) out.push({ code: l.code, at: l.at.slice("elements/".length), why: l.detail });
    else if (l.at.startsWith("storeys/") || l.at.startsWith("levels/")) out.push({ code: l.code, at: l.at.slice(l.at.indexOf("/") + 1), why: l.detail, about: "storey" });
    else out.push({ code: l.code, at: "house", why: l.detail, about: "house" });
  }
  return out;
}

/** Clear room outlines for the editor's placement proposals, in the shape's ids and millimetres. */
export function roomOutlines(model: HouseModel): BuildingRoomOutline[] | null {
  const source = sourceOf(model);
  if (!source) return null;
  const back = shapeIdOf(source);
  return buildingOfDoc(source.doc).rooms.filter(r => r.part === "own").map(r => ({ id: back(r.space), polygon: r.ring.map(p => ({ x: p.x / 10, y: p.y / 10 })) }));
}

/** The finishes findings for a shape, read from the finishes analysis of the building of its document. */
export function finishesFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  if (!source) return [];
  const back = shapeIdOf(source);
  return checkFinishes(buildingOfDoc(source.doc)).map((issue) => inShape(issue, back));
}

/** The furniture findings for a shape, read from the furniture of the building of its document. */
export function furnishingsFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  if (!source) return [];
  const back = shapeIdOf(source);
  return checkFurnishings(buildingOfDoc(source.doc)).map((issue) => inShape(issue, back));
}

/** The structure findings for a shape, read from the structure product of the building of its document. */
export function structureFindings(model: HouseModel): Issue[] {
  const source = sourceOf(model);
  if (!source) return [];
  const back = shapeIdOf(source);
  // A wall the model cut into pieces is the one wall the shape draws: its openings without a header are one finding, as they were.
  const out: Issue[] = [];
  const openings = new Map<string, Issue>();
  for (const raw of checkStructure(buildingOfDoc(source.doc))) {
    const issue = inShape(raw, back);
    if (raw.code === "struct.roof.support" && raw.elementIds.some((id) => id !== back(id))) issue.buildingElementIds = raw.elementIds;
    if (issue.code !== "struct.wall.opening") {
      out.push(issue);
      continue;
    }
    // (its message names the wall by the building's id where it has no name: the shape's own id is the one a person knows)
    const wallId = issue.id.slice("struct.wall.opening.".length);
    if (wallId !== back(wallId)) issue.message = issue.message.replace(`“${wallId}”`, `“${back(wallId)}”`);
    const first = openings.get(issue.elementIds[0]!);
    if (first) first.elementIds = [...new Set([...first.elementIds, ...issue.elementIds])];
    else {
      openings.set(issue.elementIds[0]!, { ...issue, id: `struct.wall.opening.${issue.elementIds[0]}` });
      out.push(openings.get(issue.elementIds[0]!)!);
    }
  }
  return out;
}
