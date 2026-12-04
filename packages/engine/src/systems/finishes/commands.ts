import { createId } from "@/core/ids";
import type { CommandHandlerMap, CommandTypeMap } from "@/core/commands/types";
import { reduceCore as core } from "@/core/commands/reducer";
import type { HouseElement } from "@/core/model/elements";
import { isRoom, isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { finishMaterial, isFinishMaterialId, type FinishMaterial, type FinishMaterialId } from "./catalog";
import { isFinish } from "./elements";
import { finishHostKind, objectTypeKey, placementsFor, surfaceAllowed, surfaceWord, type FinishHostKind } from "./hosts";
import { finishesForSurface, partWord } from "./parts";
import { resolveWallFaceRoom, wallFaceSpans } from "./resolve";
import type { FinishElement, FinishSurface, WallSide } from "./types";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";

declare module "@/core/commands/types" {
  interface CommandTypeMap {
    "finishes.set": {
      hostId: string;
      surface?: FinishSurface;
      towardRoomId?: string;
      materialId: string;
      color?: string;
      upToMm?: number;
      rotationDeg?: number;
    };
    "finishes.clear": {
      hostId: string;
      surface?: FinishSurface;
    };
    "finishes.copy": {
      fromHostId: string;
      fromSurface: FinishSurface;
      toHostIds: string[];
      toSurface?: FinishSurface;
    };
  }
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const finishesCommands: CommandHandlerMap = {
  "finishes.set": (model, raw) => {
    const payload = raw as CommandTypeMap["finishes.set"];
    const host = requireHost(model, payload.hostId);
    const surface = resolveRequestedSurface(model, host, payload.surface, payload.towardRoomId);
    const material = requireMaterial(payload.materialId);
    assertPlacement(model, host, surface, material);
    const color = normalizeColor(payload.color, material);
    const upToMm = normalizeHeight(payload.upToMm, surface);
    const rotationDeg = normalizeRotation(payload.rotationDeg);
    const next: FinishElement = {
      id: existingFinish(model, host.id, surface)?.id ?? createId("finish"),
      kind: "finishes.finish",
      systemId: "finishes",
      levelId: host.levelId,
      hostId: host.id,
      surface,
      materialId: material.id as FinishElement["materialId"],
      ...(color ? { color } : {}),
      ...(upToMm !== undefined ? { upToMm } : {}),
      ...(rotationDeg !== undefined ? { rotationDeg } : {}),
    };
    return replaceFinish(model, host.id, surface, next);
  },
  "finishes.clear": (model, raw) => {
    const payload = raw as CommandTypeMap["finishes.clear"];
    requireHost(model, payload.hostId);
    if (payload.surface !== undefined && !isFinishSurface(payload.surface)) {
      throw new Error("That surface is not one this house uses.");
    }
    const ids = finishIds(model, payload.hostId, payload.surface);
    if (ids.length === 0) return model;
    return core(model, { type: "elements.batch", payload: { remove: ids } });
  },
  "finishes.copy": (model, raw) => {
    const payload = raw as CommandTypeMap["finishes.copy"];
    const sourceHost = requireHost(model, payload.fromHostId);
    if (!isFinishSurface(payload.fromSurface) || !surfaceAllowed(requireKind(sourceHost), payload.fromSurface)) {
      throw new Error(`${nameOf(sourceHost)} has no ${surfaceWord(isFinishSurface(payload.fromSurface) ? payload.fromSurface : "floor")} to copy.`);
    }
    const source = existingFinish(model, sourceHost.id, payload.fromSurface);
    if (!source) {
      throw new Error(`${nameOf(sourceHost)} still has Hearth's pick there. Choose a finish before copying it.`);
    }
    if (!Array.isArray(payload.toHostIds) || payload.toHostIds.length === 0) {
      throw new Error("Choose somewhere to copy the finish to.");
    }
    const toSurface = payload.toSurface ?? payload.fromSurface;
    if (!isFinishSurface(toSurface)) throw new Error("That surface is not one this house uses.");
    let next = model;
    for (const hostId of payload.toHostIds) {
      const host = requireHost(next, hostId);
      const kind = requireKind(host);
      if (!surfaceAllowed(kind, toSurface)) {
        throw new Error(`${nameOf(host)} has no ${surfaceWord(toSurface)} to finish.`);
      }
      const material = finishMaterial(source.materialId);
      assertPlacement(next, host, toSurface, material);
      if (source.color && !material.tintable) {
        throw new Error(naturalColourMessage(material));
      }
      if (source.upToMm !== undefined && !heightSurface(toSurface)) {
        throw new Error(heightMessage());
      }
      const element: FinishElement = {
        id: existingFinish(next, host.id, toSurface)?.id ?? createId("finish"),
        kind: "finishes.finish",
        systemId: "finishes",
        levelId: host.levelId,
        hostId: host.id,
        surface: toSurface,
        materialId: source.materialId,
        ...(source.color ? { color: source.color } : {}),
        ...(source.upToMm !== undefined && heightSurface(toSurface) ? { upToMm: source.upToMm } : {}),
        ...(source.rotationDeg !== undefined ? { rotationDeg: source.rotationDeg } : {}),
      };
      next = replaceFinish(next, host.id, toSurface, element);
    }
    return next;
  },
};

function replaceFinish(model: HouseModel, hostId: string, surface: FinishSurface, element: FinishElement): HouseModel {
  // Remove then add so a dropped colour or height does not linger on the old element.
  // Doing both in one batch would delete the element just added when the id is reused.
  const remove = finishIds(model, hostId, surface);
  const cleared = remove.length
    ? core(model, { type: "elements.batch", payload: { remove } })
    : model;
  return core(cleared, { type: "element.add", payload: { element } });
}

function finishIds(model: HouseModel, hostId: string, surface?: FinishSurface): string[] {
  const ids: string[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isFinish(el) || el.hostId !== hostId) continue;
    if (surface && el.surface !== surface) continue;
    ids.push(el.id);
  }
  return ids;
}

function existingFinish(model: HouseModel, hostId: string, surface: FinishSurface): FinishElement | undefined {
  for (const el of Object.values(model.elements)) {
    if (isFinish(el) && el.hostId === hostId && el.surface === surface) return el;
  }
  return undefined;
}

function requireHost(model: HouseModel, hostId: string): HouseElement {
  if (!hostId || typeof hostId !== "string") throw new Error("Say which part of the house to finish.");
  const host = model.elements[hostId];
  if (!host) throw new Error("That part of the house is not there.");
  return host;
}

function requireKind(host: HouseElement): FinishHostKind {
  const kind = finishHostKind(host);
  if (!kind) throw new Error(`${nameOf(host)} does not take a finish.`);
  return kind;
}

function requireMaterial(materialId: string): FinishMaterial {
  if (!isFinishMaterialId(materialId)) throw new Error("That finish is not in the collection.");
  return finishMaterial(materialId);
}

function resolveRequestedSurface(
  model: HouseModel,
  host: HouseElement,
  surface: FinishSurface | undefined,
  towardRoomId: string | undefined,
): FinishSurface {
  const kind = requireKind(host);
  if (towardRoomId) {
    if (!isWall(host)) throw new Error("Only a wall can be finished toward a room.");
    const side = sideTowardRoom(model, host, towardRoomId);
    if (surface && surface !== side) {
      throw new Error(`That face looks the other way. The side toward ${roomLabel(model, towardRoomId)} is the ${side} face.`);
    }
    return side;
  }
  if (!surface || !isFinishSurface(surface)) {
    throw new Error(kind === "wall" ? "Say which face of the wall, or which room it faces." : "Say which surface to finish.");
  }
  if (!surfaceAllowed(kind, surface)) throw new Error(surfaceMismatch(host, kind, surface));
  return surface;
}

function sideTowardRoom(model: HouseModel, wall: HouseElement, roomId: string): WallSide {
  if (!isWall(wall)) throw new Error("Only a wall can be finished toward a room.");
  const room = model.elements[roomId];
  if (!room || !isRoom(room)) throw new Error("That room is not there.");
  const left = resolveWallFaceRoom(model, wall.id, "left");
  const right = resolveWallFaceRoom(model, wall.id, "right");
  if (left === roomId || wallFaceSpans(model, wall, "left").some(span => span.roomId === roomId)) return "left";
  if (right === roomId || wallFaceSpans(model, wall, "right").some(span => span.roomId === roomId)) return "right";
  throw new Error(`This wall does not face ${roomLabel(model, roomId)}.`);
}

function assertPlacement(model: HouseModel, host: HouseElement, surface: FinishSurface, material: FinishMaterial): void {
  const kind = requireKind(host);
  const outside = faceIsOutside(model, host, surface);
  if (!placementsFor(kind, surface, outside)) throw new Error(surfaceMismatch(host, kind, surface));
  const objectKey = objectTypeKey(host);
  const fitting = finishesForSurface(kind, surface, outside, objectKey);
  if (fitting.includes(material.id as FinishMaterialId)) return;
  const part = partWord(objectKey, surface);
  const instead = kind === "object" ? ` ${capitalise(part)} can be ${listWords(fitting.map((id) => finishMaterial(id).label.toLowerCase()))}.` : "";
  throw new Error(`${material.label} does not belong on ${part}.${instead}`);
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function listWords(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;
}

function faceIsOutside(model: HouseModel, host: HouseElement, surface: FinishSurface): boolean {
  if (!isWall(host) || (surface !== "left" && surface !== "right")) return false;
  if (host.wallRole !== "external") return false;
  return resolveWallFaceRoom(model, host.id, surface) === null;
}

function normalizeColor(color: string | undefined, material: FinishMaterial): string | undefined {
  if (color === undefined || color === "") return undefined;
  if (!material.tintable) throw new Error(naturalColourMessage(material));
  const trimmed = color.trim();
  if (!COLOR_RE.test(trimmed)) throw new Error("Colours look like #87ceeb.");
  return trimmed.toLowerCase();
}

function normalizeHeight(upToMm: number | undefined, surface: FinishSurface): number | undefined {
  if (upToMm === undefined) return undefined;
  if (!heightSurface(surface)) throw new Error(heightMessage());
  if (typeof upToMm !== "number" || !Number.isFinite(upToMm) || upToMm <= 0) {
    throw new Error("A wall band needs a height above the floor.");
  }
  return upToMm;
}

function normalizeRotation(rotationDeg: number | undefined): number | undefined {
  if (rotationDeg === undefined) return undefined;
  if (typeof rotationDeg !== "number" || !Number.isFinite(rotationDeg)) {
    throw new Error("The lay direction needs to be a number of degrees.");
  }
  return rotationDeg;
}

function heightSurface(surface: FinishSurface): boolean {
  return surface === "left" || surface === "right" || surface === "walls";
}

function naturalColourMessage(material: FinishMaterial): string {
  return `${material.label} keeps its natural colour. Choose a painted or lacquered finish to pick a colour.`;
}

function heightMessage(): string {
  return "A height only applies to a wall. Floors, ceilings, and everything else run the whole surface.";
}

function surfaceMismatch(host: HouseElement, kind: FinishHostKind, surface: FinishSurface): string {
  if (kind === "wall" && surface === "walls") {
    return "A single wall face is the left or the right side. Set the whole room's walls on the room.";
  }
  return `${nameOf(host)} has no ${surfaceWord(surface)} to finish.`;
}

function nameOf(el: HouseElement): string {
  if (el.name?.trim()) return el.name.trim();
  if (isRoom(el)) return ROOM_TYPE_LABELS[el.roomType];
  if (isWall(el)) return "This wall";
  if (el.kind === "door") return "This door";
  if (el.kind === "window") return "This window";
  if (el.kind === "roof") return "This roof";
  return "This";
}

function roomLabel(model: HouseModel, roomId: string): string {
  const room = model.elements[roomId];
  if (room && isRoom(room)) return room.name?.trim() || ROOM_TYPE_LABELS[room.roomType];
  return "that room";
}

function isFinishSurface(value: unknown): value is FinishSurface {
  return (
    value === "left" ||
    value === "right" ||
    value === "floor" ||
    value === "ceiling" ||
    value === "walls" ||
    value === "leaf" ||
    value === "frame" ||
    value === "covering" ||
    value === "body" ||
    value === "accent"
  );
}
