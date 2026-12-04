/**
 * The whole house as text, and back.
 *
 *   hearth-text 1
 *   house name="Willow Street" id=house_1 ...
 *   setting units "metric"
 *   level ground id="lvl_ground" name="Ground" elevationMm=0 heightMm=2700 order=0
 *
 *   # Ground
 *   wall ground_wall_7410 id="wall_7410442b54" levelId=ground a=(0, 0) b=(5000, 0) ...   # 5 m · Kitchen
 *   window kitchen_window levelId=ground wallId=ground_wall_7410 offsetMm=900 ...
 *
 * One piece per line, every field written out, every list complete. Everything after a `#` is a note the text
 * writes for the reader; it is ignored when reading, and written again, identically, when the house is written.
 */
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isRoom, isWall } from "@hearth/engine/src/core/model/guards";
import { roomAreaMm2, wallLengthOf } from "@hearth/engine/src/core/model/queries";
import { DocError, defaultSystem, docToModel, modelToDoc, type DocLevel, type DocPiece, type Fields, type HouseDoc } from "./doc";
import { LineReader, NAME, TextError, isReferenceKey, readFields, renderKey, renderValue, type Json, type RenderContext } from "./value";

export const TEXT_VERSION = 1;
const HEADER = `hearth-text ${TEXT_VERSION}`;

/** Fields that come first on a line, in this order; the rest follow alphabetically. */
const FIRST = ["name", "levelId", "hostId", "wallId", "roomId", "a", "b", "position", "polygon", "offsetMm", "widthMm", "heightMm"];

function compareKeys(a: string, b: string): number {
  const ia = FIRST.indexOf(a);
  const ib = FIRST.indexOf(b);
  if (ia !== ib) return (ia < 0 ? FIRST.length : ia) - (ib < 0 ? FIRST.length : ib);
  return a < b ? -1 : a > b ? 1 : 0;
}

function renderLine(head: string, handle: string | null, fields: Fields, ctx: RenderContext, note?: string): string {
  const parts = [head];
  if (handle !== null) parts.push(handle);
  for (const key of Object.keys(fields).filter((k) => fields[k] !== undefined).sort(compareKeys)) {
    parts.push(`${/^[A-Za-z0-9_.-]+$/.test(key) ? key : JSON.stringify(key)}=${renderValue(fields[key]!, ctx, key !== "id" && isReferenceKey(key))}`);
  }
  return note ? `${parts.join(" ")}   # ${note}` : parts.join(" ");
}

function without(fields: Fields, ...drop: string[]): Fields {
  const out: Fields = {};
  for (const [key, value] of Object.entries(fields)) if (!drop.includes(key)) Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
  return out;
}

/** How far a point is from a segment, in the units of the plan (millimetres). */
function distanceToSegment(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function metres(mm: number): string {
  const m = Math.round(mm / 10) / 100;
  return `${m} m`;
}

/** Notes the writer adds after a line: sizes, and the rooms a wall or opening bounds. Pure functions of the house. */
function notesFor(model: HouseModel) {
  const roomsByLevel = new Map<string, { name: string; polygon: { x: number; y: number }[] }[]>();
  for (const element of Object.values(model.elements)) {
    if (!isRoom(element) || !Array.isArray(element.polygon)) continue;
    const list = roomsByLevel.get(element.levelId) ?? [];
    list.push({ name: String(element.name ?? element.id).replace(/\s+/g, " ").trim(), polygon: element.polygon });
    roomsByLevel.set(element.levelId, list);
  }
  const bounds = (levelId: string, a: { x: number; y: number }, b: { x: number; y: number }, reach: number): string[] => {
    const samples = [0.2, 0.5, 0.8].map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }));
    const found: string[] = [];
    for (const room of roomsByLevel.get(levelId) ?? []) {
      const touches = room.polygon.some((p, i) => {
        const q = room.polygon[(i + 1) % room.polygon.length]!;
        return samples.some((s) => distanceToSegment(s, p, q) <= reach);
      });
      if (touches) found.push(room.name);
    }
    return found.sort();
  };
  const wallRooms = (wallId: unknown): string[] => {
    const wall = typeof wallId === "string" ? model.elements[wallId] : undefined;
    if (!wall || !isWall(wall) || !wall.a || !wall.b) return [];
    return bounds(wall.levelId, wall.a, wall.b, Math.max(wall.thicknessMm ?? 0, 100) + 150);
  };
  return (piece: DocPiece): string | undefined => {
    const source = typeof piece.id === "string" ? model.elements[piece.id] : undefined;
    if (!source) return undefined;
    if (isWall(source)) {
      if (!source.a || !source.b) return undefined;
      const rooms = bounds(source.levelId, source.a, source.b, Math.max(source.thicknessMm ?? 0, 100) + 150);
      return [metres(wallLengthOf(source)), ...(rooms.length ? [rooms.join(" | ")] : [])].join(" · ");
    }
    if (isRoom(source)) return Array.isArray(source.polygon) ? `${Math.round(roomAreaMm2(source) / 1e4) / 100} m²` : undefined;
    if (source.kind === "door" || source.kind === "window") {
      const rooms = wallRooms((source as { wallId?: unknown }).wallId);
      return rooms.length ? rooms.join(" | ") : undefined;
    }
    return undefined;
  };
}

/** The house as text. Nothing is left out. */
export function houseToText(model: HouseModel): string {
  const doc = modelToDoc(model);
  return docToText(doc, model);
}

export function docToText(doc: HouseDoc, model?: HouseModel): string {
  const handles = new Set<string>([...doc.levels.map((l) => l.handle), ...doc.pieces.map((p) => p.handle)]);
  const ctx: RenderContext = { isName: (text) => handles.has(text), compareKeys };
  const note = model ? notesFor(model) : () => undefined;
  const lines: string[] = [HEADER];

  lines.push(renderLine("house", null, doc.house, ctx));
  if (doc.settings !== undefined) {
    const keys = Object.keys(doc.settings).sort();
    if (keys.length === 0) lines.push("settings {}");
    for (const key of keys) lines.push(`setting ${renderKey(key)} ${renderValue(doc.settings[key]!, ctx)}`);
  }
  lines.push("");
  for (const level of doc.levels) lines.push(renderLine("level", level.handle, idIfDifferent(level, without(level, "handle")), ctx));

  let section: string | null = null;
  const levelNames = new Map(doc.levels.map((l) => [l.handle, typeof l.name === "string" ? l.name : l.handle] as const));
  for (const piece of doc.pieces) {
    const where = typeof piece.levelId === "string" && levelNames.has(piece.levelId) ? levelNames.get(piece.levelId)! : typeof piece.levelId === "string" ? `(unknown storey ${piece.levelId})` : "(no storey)";
    if (where !== section) {
      section = where;
      lines.push("", `# ${where}`);
    }
    const fields = idIfDifferent(piece, without(piece, "handle", "kind"));
    if (fields.systemId === defaultSystem(piece.kind)) delete fields.systemId;
    lines.push(renderLine(piece.kind, piece.handle, fields, ctx, note(piece)));
  }
  return `${lines.join("\n")}\n`;
}

function idIfDifferent(item: { handle: string; id?: Json }, fields: Fields): Fields {
  if (item.id === item.handle || item.id === undefined) delete fields.id;
  return fields;
}

const HEAD = /^[A-Za-z][A-Za-z0-9_.-]*$/;

/** Read house text into a document. Says exactly which line is wrong and why. */
export function textToDoc(text: string): HouseDoc {
  const doc: HouseDoc = { house: {}, levels: [], pieces: [] };
  const lines = text.replace(/^﻿/, "").split("\n");
  let sawHeader = false;
  let sawHouse = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!.replace(/\r$/, "");
    const reader = new LineReader(raw, i + 1);
    if (reader.atEnd()) continue;
    const head = reader.word();
    if (!HEAD.test(head)) reader.fail(`"${head}" cannot start a line`, 0);
    if (head === "hearth-text") {
      const version = reader.value();
      if (version !== TEXT_VERSION) reader.fail(`this is version ${String(version)} of the house text; only version ${TEXT_VERSION} can be read`);
      sawHeader = true;
      continue;
    }
    if (head === "house") {
      if (sawHouse) reader.fail("the house is described twice", 0);
      sawHouse = true;
      for (const [key, value] of readFields(reader)) doc.house[key] = value;
      continue;
    }
    if (head === "settings") {
      const value = reader.value();
      if (!value || typeof value !== "object" || Array.isArray(value)) reader.fail("settings must be a record such as {}");
      doc.settings = { ...(doc.settings ?? {}), ...(value as Fields) };
      continue;
    }
    if (head === "setting") {
      reader.skipSpace();
      const key = reader.peek() === '"' ? String(reader.value()) : reader.word();
      doc.settings ??= {};
      if (Object.prototype.hasOwnProperty.call(doc.settings, key)) reader.fail(`setting "${key}" is written twice`, 0);
      Object.defineProperty(doc.settings, key, { value: reader.value(), enumerable: true, writable: true, configurable: true });
      continue;
    }
    const handle = reader.word();
    if (!NAME.test(handle)) reader.fail(`"${handle}" is not a usable name; use letters, digits and underscores, starting with a letter`);
    const item = { handle } as DocPiece;
    for (const [key, value] of readFields(reader)) {
      if (key === "handle") reader.fail('"handle" is the name of the piece; write it right after the kind');
      Object.defineProperty(item, key, { value, enumerable: true, writable: true, configurable: true });
    }
    if (head === "level") doc.levels.push(item as unknown as DocLevel);
    else {
      item.kind = head;
      doc.pieces.push(item);
    }
  }
  if (!sawHeader && lines.every((l) => l.trim() === "" || l.trim().startsWith("#"))) throw new TextError("There is no house in this text.");
  return doc;
}

/** Read house text into a house. */
export function textToHouse(text: string): HouseModel {
  return docToModel(textToDoc(text));
}

export { DocError };
export type { Json };
