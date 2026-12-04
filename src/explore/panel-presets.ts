import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import {
  resolveWallFaceRoom,
} from "@/agent/tools/finish-words";
import {
  FINISH_MATERIALS,
  finishMaterial,
  finishesFor,
  isFinishMaterialId,
  type FinishMaterialId,
  type FinishPlacement,
} from "@/systems/finishes/catalog";
import { finishHostKind, objectTypeKey } from "@/systems/finishes/hosts";
import { finishesForSurface, surfacePlacement } from "@/systems/finishes/parts";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { FinishSurface, WallSide, ResolvedFinish } from "@/systems/finishes/types";
import type { ExplorePanel, PanelControl } from "./contracts";

/**
 * Preset panels for a clicked surface.
 *
 * A wall face gets two controls when a room sits on that side:
 * - this face, bound to `finishes.set` with `surface` `left` or `right`
 * - the whole room, bound to `finishes.set` on that room with `surface: "walls"`
 *   (faces without their own finish inherit it)
 *
 * Other hits bind the one surface: room floor / ceiling / walls, door leaf or
 * frame, window frame, roof covering, furniture body or accent.
 * `createdBy` is "person" — these are the quick panels in the view. The
 * design partner's own panels are marked "ai" when it shows them.
 */

const COLOUR_SWATCHES = ["#f4f1ea", "#87ceeb", "#8fa58a", "#c4785a", "#2c2a28"];

export interface PanelHit {
  elementId: string;
  surface?: FinishSurface;
  point?: [number, number, number];
}

interface BoundSurface {
  hostId: string;
  surface: FinishSurface;
  /** Wall faces only: the room on that side, for the whole-room control. */
  wholeRoomId?: string;
}

/**
 * What a surface can be finished in, and the catalogue placement those finishes come from.
 * Furniture and fittings narrow by the part: a bed's bedding offers cloth, a mirror only glass.
 */
export function surfaceFinishChoices(model: HouseModel, hostId: string, surface: FinishSurface, at?: Point2): { placement: FinishPlacement; options: FinishMaterialId[] } {
  const host = model.elements[hostId];
  const kind = host ? finishHostKind(host) : null;
  const outside = !!host && isWall(host) && (surface === "left" || surface === "right") && host.wallRole === "external" && !resolveWallFaceRoom(model, hostId, surface, at);
  const objectKey = host ? objectTypeKey(host) : null;
  const placement = (kind && surfacePlacement(kind, surface, outside, objectKey)) || (outside ? "exterior-wall" : "interior-wall");
  const options = kind ? finishesForSurface(kind, surface, outside, objectKey) : finishesFor(placement);
  return { placement, options: options.length ? options : finishesFor(placement) };
}

function tintableFor(options: readonly FinishMaterialId[], current?: FinishMaterialId): FinishMaterialId {
  if (current && isFinishMaterialId(current) && finishMaterial(current).tintable && options.includes(current)) return current;
  const fit = options.filter((id) => FINISH_MATERIALS[id].tintable);
  const preferred = fit.find((id) => id.startsWith("paint-")) ?? fit[0];
  return preferred ?? "paint-matte";
}

function surfaceTitle(model: HouseModel, hostId: string, surface: FinishSurface, at?: Point2): string {
  const el = model.elements[hostId];
  if (el && isWall(el) && (surface === "left" || surface === "right")) {
    const roomId = resolveWallFaceRoom(model, hostId, surface, at);
    const room = roomId ? model.elements[roomId] : undefined;
    if (room && isRoom(room) && room.name) return `${room.name} wall`;
    if (!roomId) return "Outside wall";
    return "Wall";
  }
  if (el && isRoom(el)) {
    const name = el.name ?? "Room";
    if (surface === "floor") return `${name} floor`;
    if (surface === "ceiling") return `${name} ceiling`;
    if (surface === "walls") return `${name} walls`;
    return name;
  }
  const name = el?.name ?? "This surface";
  if (surface === "leaf") return `${name}`;
  if (surface === "frame") return `${name} frame`;
  if (surface === "covering") return name;
  if (surface === "accent") return `${name} trim`;
  return name;
}

function inferSurface(model: HouseModel, hit: PanelHit): BoundSurface | null {
  const el = model.elements[hit.elementId];
  if (!el) return null;
  if (hit.surface) {
    const wholeRoomId =
      isWall(el) && (hit.surface === "left" || hit.surface === "right")
        ? resolveWallFaceRoom(model, el.id, hit.surface, hit.point ? { x: hit.point[0] * 1000, y: hit.point[2] * 1000 } : undefined) ?? undefined
        : undefined;
    return { hostId: el.id, surface: hit.surface, wholeRoomId };
  }
  if (isWall(el)) {
    const left = resolveWallFaceRoom(model, el.id, "left");
    const side: WallSide = left ? "left" : "right";
    return {
      hostId: el.id,
      surface: side,
      wholeRoomId: resolveWallFaceRoom(model, el.id, side) ?? undefined,
    };
  }
  if (isRoom(el)) return { hostId: el.id, surface: "floor" };
  if (isDoor(el)) return { hostId: el.id, surface: "leaf" };
  if (isWindow(el)) return { hostId: el.id, surface: "frame" };
  if (el.kind === "roof") return { hostId: el.id, surface: "covering" };
  if (el.kind === "furnishings.object") return { hostId: el.id, surface: "body" };
  return { hostId: el.id, surface: "body" };
}

function currentColor(model: HouseModel, hostId: string, surface: FinishSurface): string {
  return createFinishResolver(model).surface(hostId, surface)[0]?.color ?? "#f4f1ea";
}

function currentMaterial(model: HouseModel, hostId: string, surface: FinishSurface): FinishMaterialId | undefined {
  const id = createFinishResolver(model).surface(hostId, surface)[0]?.materialId;
  return id && isFinishMaterialId(id) ? id : undefined;
}

export interface ColorPanelInput {
  hostId: string;
  surface?: FinishSurface;
  towardRoomId?: string;
  title: string;
  value?: string;
  /** Used to pick a tintable material when `materialId` is omitted. */
  placement?: FinishPlacement;
  materialId?: FinishMaterialId;
  id?: string;
  upToMm?: number;
  rotationDeg?: number;
  /** Second colour control for every wall of this room. */
  wholeRoom?: { roomId: string; title?: string; value?: string };
}

/** A colour control bound to `finishes.set`. */
export function colorPanel(input: ColorPanelInput): ExplorePanel {
  const placement = input.placement ?? (input.surface === "floor" ? "floor" : input.surface === "ceiling" ? "ceiling" : "interior-wall");
  const materialId = input.materialId ?? tintableFor(finishesFor(placement));
  const controls: PanelControl[] = [
    {
      id: "colour",
      type: "color",
      label: "Colour",
      value: input.value ?? "#f4f1ea",
      swatches: COLOUR_SWATCHES,
      bind: {
        kind: "commands",
        label: input.title,
        commands: [
          {
            type: "finishes.set",
            payload: {
              hostId: input.hostId,
              ...(input.surface ? { surface: input.surface } : {}),
              ...(input.towardRoomId ? { towardRoomId: input.towardRoomId } : {}),
              materialId,
              ...(input.upToMm !== undefined ? { upToMm: input.upToMm } : {}),
              ...(input.rotationDeg !== undefined ? { rotationDeg: input.rotationDeg } : {}),
              color: "$value",
            },
          },
        ],
      },
    },
  ];
  if (input.wholeRoom) {
    const roomMaterial = tintableFor(finishesFor("interior-wall"), materialId);
    controls.push({
      id: "whole-room",
      type: "color",
      label: "Whole room",
      value: input.wholeRoom.value ?? input.value ?? "#f4f1ea",
      swatches: COLOUR_SWATCHES,
      bind: {
        kind: "commands",
        label: input.wholeRoom.title ?? "Whole room",
        commands: [
          {
            type: "finishes.set",
            payload: {
              hostId: input.wholeRoom.roomId,
              surface: "walls",
              materialId: roomMaterial,
              color: "$value",
            },
          },
        ],
      },
    });
  }
  return {
    id: input.id ?? `colour-${input.hostId}-${input.surface ?? "surface"}`,
    title: input.title,
    anchorId: input.hostId,
    controls,
    createdBy: "person",
  };
}

export interface FinishPanelInput {
  hostId: string;
  surface: FinishSurface;
  placement: FinishPlacement;
  title: string;
  value?: FinishMaterialId;
  id?: string;
  upToMm?: number;
  rotationDeg?: number;
  wholeRoom?: { roomId: string; title?: string; value?: FinishMaterialId };
  /** Narrower than the placement, such as the part of a piece of furniture. Omitted: everything made for the placement. */
  options?: FinishMaterialId[];
}

/** A material control bound to `finishes.set`, offering only finishes that fit the placement. */
export function finishPanel(input: FinishPanelInput): ExplorePanel {
  const options = input.options ?? finishesFor(input.placement);
  const controls: PanelControl[] = [
    {
      id: "material",
      type: "finish",
      label: "Material",
      placement: input.placement,
      // A saved finish that no longer fits (a glass bed from before) shows no pick, rather than a pick that is not what the house has.
      value: input.value === undefined ? options[0] : options.includes(input.value) ? input.value : undefined,
      options,
      bind: {
        kind: "commands",
        label: input.title,
        commands: [
          {
            type: "finishes.set",
            payload: {
              hostId: input.hostId,
              surface: input.surface,
              materialId: "$value",
              ...(input.upToMm !== undefined ? { upToMm: input.upToMm } : {}),
              ...(input.rotationDeg !== undefined ? { rotationDeg: input.rotationDeg } : {}),
            },
          },
        ],
      },
    },
  ];
  if (input.wholeRoom) {
    const roomOptions = finishesFor("interior-wall");
    controls.push({
      id: "whole-room",
      type: "finish",
      label: "Whole room",
      placement: "interior-wall",
      value: input.wholeRoom.value && roomOptions.includes(input.wholeRoom.value) ? input.wholeRoom.value : roomOptions[0],
      options: roomOptions,
      bind: {
        kind: "commands",
        label: input.wholeRoom.title ?? "Whole room",
        commands: [
          {
            type: "finishes.set",
            payload: {
              hostId: input.wholeRoom.roomId,
              surface: "walls",
              materialId: "$value",
            },
          },
        ],
      },
    });
  }
  return {
    id: input.id ?? `finish-${input.hostId}-${input.surface}`,
    title: input.title,
    anchorId: input.hostId,
    controls,
    createdBy: "person",
  };
}

function panelFor(model: HouseModel, hit: PanelHit, kind: "color" | "finish"): ExplorePanel {
  const bound = inferSurface(model, hit);
  const hostId = bound?.hostId ?? hit.elementId;
  const surface = bound?.surface ?? "body";
  const at = hit.point ? { x: hit.point[0] * 1000, y: hit.point[2] * 1000 } : undefined;
  const title = surfaceTitle(model, hostId, surface, at);
  const { placement, options } = surfaceFinishChoices(model, hostId, surface, at);
  const host = model.elements[hostId];
  const level = model.levels.find(level => level.id === host?.levelId);
  const stack = createFinishResolver(model).surface(hostId, surface, at);
  const heightMm = hit.point ? hit.point[1] * 1000 - (level?.elevationMm ?? 0) : 0;
  const selected = stack.find(band => band.upToMm === undefined || heightMm <= band.upToMm) ?? stack[0];
  const materialId = tintableFor(options, selected?.materialId);
  const preserved: Pick<ResolvedFinish, "upToMm" | "rotationDeg"> = { upToMm: selected?.upToMm, rotationDeg: selected?.rotationDeg };
  const wholeRoom = bound?.wholeRoomId
    ? { roomId: bound.wholeRoomId, title: `${surfaceTitle(model, bound.wholeRoomId, "walls")}` }
    : undefined;
  const withScope = (panel: ExplorePanel) => {
    if (host && isWall(host) && hit.point && stack.length > 1 && selected?.upToMm === undefined) {
      panel.controls.push({ id: "surface-scope", type: "note", text: "Applies to the full wall face, including the finish below." });
    }
    return panel;
  };
  if (kind === "color") {
    return withScope(colorPanel({
      hostId,
      surface,
      placement,
      title,
      value: selected?.color,
      ...preserved,
      materialId,
      wholeRoom: wholeRoom
        ? { ...wholeRoom, value: currentColor(model, wholeRoom.roomId, "walls") }
        : undefined,
    }));
  }
  return withScope(finishPanel({
    hostId,
    surface,
    placement,
    options,
    title,
    value: selected?.materialId,
    ...preserved,
    wholeRoom: wholeRoom
      ? { ...wholeRoom, value: currentMaterial(model, wholeRoom.roomId, "walls") }
      : undefined,
  }));
}

/** Colour picker for the surface under a click, plus the whole room when a wall face has one. */
export function colorPanelFor(model: HouseModel, hit: PanelHit): ExplorePanel {
  return panelFor(model, hit, "color");
}

/** Material picker for the surface under a click, plus the whole room when a wall face has one. */
export function finishPanelFor(model: HouseModel, hit: PanelHit): ExplorePanel {
  return panelFor(model, hit, "finish");
}

