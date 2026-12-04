/**
 * The house as a plain document: every storey and piece carries its readable name, and every id that points at
 * another piece is written as that piece's name. The text, the questions and the scripts all work on this one
 * shape, and `docToModel` turns it back into a house.
 */
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { ENGINE_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { assignNames } from "./names";
import { TextError, isReferenceKey, type Json } from "./value";

export type Fields = { [key: string]: Json };

/** A storey. `handle` is what it is called in the text; `id` is its id in the house (left out for a new one). */
export type DocLevel = Fields & { handle: string };

/** A piece. `handle` is what it is called; `id` is its id in the house (left out for a new one). */
export type DocPiece = Fields & { handle: string; kind: string };

export interface HouseDoc {
  /** The house's own facts: id, name, description, dates. */
  house: Fields;
  settings?: Fields;
  levels: DocLevel[];
  pieces: DocPiece[];
}

const SYSTEM_BY_KIND: Record<string, string> = {
  wall: "architecture",
  door: "architecture",
  window: "architecture",
  room: "architecture",
  roof: "architecture",
  beam: "structure",
  post: "structure",
};

/** The layer a kind belongs to when its piece does not say: it is left out of the text then. */
export function defaultSystem(kind: string): string | undefined {
  return SYSTEM_BY_KIND[kind] ?? (kind.includes(".") ? kind.slice(0, kind.indexOf(".")) : undefined);
}

const KIND_ORDER = ["wall", "door", "window", "room", "roof", "beam", "post"];

export function kindRank(kind: string): number {
  const at = KIND_ORDER.indexOf(kind);
  return at >= 0 ? at : KIND_ORDER.length;
}

function renameReferences(value: Json, table: ReadonlyMap<string, string>, reference: boolean): Json {
  if (typeof value === "string") return reference ? (table.get(value) ?? value) : value;
  if (Array.isArray(value)) return value.map((item) => renameReferences(item, table, reference));
  if (value && typeof value === "object") {
    const out: Fields = {};
    for (const [key, inner] of Object.entries(value)) {
      Object.defineProperty(out, key, { value: renameReferences(inner, table, isReferenceKey(key)), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return value;
}

function checkJson(value: unknown, where: string): Json {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TextError(`${where} is not a real number.`);
    return value;
  }
  if (Array.isArray(value)) return value.map((item, i) => checkJson(item === undefined ? null : item, `${where}[${i}]`));
  if (value && typeof value === "object") {
    const out: Fields = {};
    for (const [key, inner] of Object.entries(value)) {
      if (inner === undefined) continue;
      Object.defineProperty(out, key, { value: checkJson(inner, `${where}.${key}`), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  throw new TextError(`${where} cannot be written down.`);
}

export function modelToDoc(model: HouseModel): HouseDoc {
  const names = assignNames(model);
  const byId = new Map<string, string>([...names.levels, ...names.elements]);

  const house: Fields = {};
  for (const [key, value] of Object.entries(model)) {
    if (key === "levels" || key === "elements" || key === "settings" || value === undefined) continue;
    house[key] = checkJson(value, `house.${key}`);
  }
  const levels: DocLevel[] = model.levels.map((level) => {
    const out: DocLevel = { handle: names.levels.get(level.id)! };
    for (const [key, value] of Object.entries(level)) {
      if (value === undefined) continue;
      if (key === "handle") throw new TextError(`Storey ${level.id} has a field called "handle", which is kept for names.`);
      out[key] = key === "id" ? value : renameReferences(checkJson(value, `${level.id}.${key}`), byId, isReferenceKey(key));
    }
    return out;
  });
  const levelOrder = new Map(model.levels.map((level, i) => [level.id, i] as const));
  const pieces: DocPiece[] = Object.values(model.elements).map((element) => {
    const out: DocPiece = { handle: names.elements.get(element.id)!, kind: element.kind };
    for (const [key, value] of Object.entries(element)) {
      if (value === undefined || key === "kind") continue;
      if (key === "handle") throw new TextError(`${element.id} has a field called "handle", which is kept for names.`);
      out[key] = key === "id" ? value : renameReferences(checkJson(value, `${element.id}.${key}`), byId, isReferenceKey(key));
    }
    return out;
  });
  pieces.sort((a, b) => {
    const la = levelOrder.get(String(byLevelId(model, a))) ?? levelOrder.size;
    const lb = levelOrder.get(String(byLevelId(model, b))) ?? levelOrder.size;
    return la - lb || kindRank(a.kind) - kindRank(b.kind) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || (a.handle < b.handle ? -1 : a.handle > b.handle ? 1 : 0);
  });
  const doc: HouseDoc = { house, levels, pieces };
  if (model.settings !== undefined) doc.settings = checkJson(model.settings, "settings") as Fields;
  return doc;
}

function byLevelId(model: HouseModel, piece: DocPiece): string {
  return model.elements[String(piece.id)]?.levelId ?? "";
}

export interface DocProblem {
  /** The name of the piece (or storey) the problem is about, or null when it is about the whole text. */
  place: string | null;
  message: string;
}

export class DocError extends Error {
  constructor(readonly problems: DocProblem[]) {
    super(problems.map((p) => (p.place ? `${p.place}: ${p.message}` : p.message)).join("\n"));
  }
}

/** Why a kind that belongs to no layer is refused, with the kinds a house has and the nearest one by name. */
function unknownKind(kind: string): string {
  const kinds = ENGINE_SYSTEMS.flatMap((system) => [...system.elementKinds]);
  const near = kinds.filter((k) => k.includes(kind) || kind.includes(k.split(".")[0]!.replace(/s$/, "")));
  return `"${kind}" is not a kind of piece in a house.${near.length ? ` Did you mean ${near.join(" or ")}?` : ""} The kinds are: ${kinds.join(", ")}.`;
}

/** Back to a house. Names are turned into ids; a piece with no id of its own takes its name as its id. */
export function docToModel(doc: HouseDoc, onDefault?: (id: string, field: string, value: string) => void): HouseModel {
  const problems: DocProblem[] = [];
  const idOf = new Map<string, string>();
  const usedIds = new Map<string, string>();
  const claim = (handle: string, explicit: unknown, what: string) => {
    if (idOf.has(handle)) {
      problems.push({ place: handle, message: `The name "${handle}" is used by two ${what}s. Every name must be different.` });
      return;
    }
    const id = typeof explicit === "string" && explicit ? explicit : handle;
    const other = usedIds.get(id);
    if (other !== undefined) {
      problems.push({ place: handle, message: `"${handle}" would have the same id (${id}) as "${other}".` });
      return;
    }
    idOf.set(handle, id);
    usedIds.set(id, handle);
  };
  for (const level of doc.levels) claim(level.handle, level.id, "storey");
  for (const piece of doc.pieces) claim(piece.handle, piece.id, "piece");

  const house = { ...doc.house } as Record<string, Json | undefined>;
  const levels = doc.levels.map((level) => {
    const out: Record<string, Json> = {};
    for (const [key, value] of Object.entries(level)) {
      if (key === "handle") continue;
      out[key] = key === "id" ? value : renameReferences(value, idOf, isReferenceKey(key));
    }
    out.id = idOf.get(level.handle) ?? level.handle;
    return out;
  });
  const elements: Record<string, Json> = {};
  for (const piece of doc.pieces) {
    const out: Record<string, Json> = {};
    for (const [key, value] of Object.entries(piece)) {
      if (key === "handle") continue;
      out[key] = key === "id" ? value : renameReferences(value, idOf, isReferenceKey(key));
    }
    const id = idOf.get(piece.handle) ?? piece.handle;
    out.id = id;
    if (out.systemId === undefined) {
      const system = defaultSystem(piece.kind);
      if (system === undefined) problems.push({ place: piece.handle, message: unknownKind(piece.kind) });
      else {
        out.systemId = system;
        onDefault?.(id, "systemId", system);
      }
    }
    Object.defineProperty(elements, id, { value: out, enumerable: true, writable: true, configurable: true });
  }
  if (problems.length) throw new DocError(problems);
  const model = { ...house, levels, elements } as Record<string, unknown>;
  if (doc.settings !== undefined) model.settings = doc.settings;
  return model as unknown as HouseModel;
}
