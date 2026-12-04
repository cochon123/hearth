import { z } from "zod";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";
import type { HouseElement } from "@/core/model/elements";
import { isDoor, isRoom, isRoof, isWall, isWindow } from "@/core/model/guards";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import type { CommandDescriptor } from "@/systems/domain";
import { FINISH_MATERIAL_IDS, finishMaterial, type FinishMaterialId } from "./catalog";
import { isFinish } from "./elements";
import { surfaceWord } from "./hosts";
import { createFinishResolver, wallFaceLabel } from "./resolve";
import { FINISH_SURFACES, type FinishStack, type FinishSurface, type ResolvedFinish } from "./types";

const MATERIAL_ENUM = z.enum(FINISH_MATERIAL_IDS as [FinishMaterialId, ...FinishMaterialId[]]);

/**
 * Compact finish schedule for the design partner. Chosen finishes come first,
 * then one line per room (floor, walls, ceiling).
 */
export function describeFinishes(model: HouseModel, opts?: { maxLines?: number }): string {
  const resolver = createFinishResolver(model);
  const chosen = Object.values(model.elements).filter(isFinish);
  const lines: string[] = [];
  for (const finish of chosen) {
    const host = model.elements[finish.hostId];
    const where = host ? hostTitle(model, host, finish.surface) : "Missing piece";
    lines.push(`${where} — ${describeStack(resolver.surface(finish.hostId, finish.surface))}`);
  }
  const rooms = Object.values(model.elements).filter(isRoom);
  const levelOrder = new Map(sortedLevels(model).map((level, index) => [level.id, index]));
  rooms.sort((a, b) => {
    const chosenDelta = Number(roomHasChoice(b.id, chosen)) - Number(roomHasChoice(a.id, chosen));
    if (chosenDelta !== 0) return chosenDelta;
    const levelDelta = (levelOrder.get(a.levelId) ?? 0) - (levelOrder.get(b.levelId) ?? 0);
    if (levelDelta !== 0) return levelDelta;
    return roomTitle(a).localeCompare(roomTitle(b));
  });
  for (const room of rooms) {
    const floor = schedulePhrase(resolver.surface(room.id, "floor"));
    const walls = schedulePhrase(resolver.surface(room.id, "walls"));
    const ceiling = schedulePhrase(resolver.surface(room.id, "ceiling"));
    lines.push(`${roomTitle(room)} — floor: ${floor}; walls: ${walls}; ceiling: ${ceiling}`);
  }
  return limitLines(lines, opts?.maxLines);
}

/** One line for a single surface: "Matte paint #87ceeb, chosen". */
export function describeSurface(model: HouseModel, hostId: string, surface: FinishSurface): string {
  if (!model.elements[hostId]) return "Nothing there yet.";
  return describeStack(createFinishResolver(model).surface(hostId, surface));
}

export function describeFinishesCommands(): CommandDescriptor[] {
  return [
    {
      type: "finishes.set",
      summary:
        "Set the finish on one surface, replacing any finish already there. Walls take surface left or right, or towardRoomId for the face that looks into that room. Rooms take floor, ceiling, or walls. Doors take leaf or frame, windows take frame, roofs take covering, and furniture and fittings take body (the main part) or accent (legs, handles, frame, worktop). Colour is #rrggbb and only for paint, glaze, lacquer, or fabric. upToMm is a wall band from the floor up, such as tile to 1200. rotationDeg lays a floor.",
      payloadSchema: z.object({
        hostId: z.string(),
        surface: z.enum(FINISH_SURFACES).optional(),
        towardRoomId: z.string().optional(),
        materialId: MATERIAL_ENUM,
        color: z.string().optional(),
        upToMm: z.number().positive().optional(),
        rotationDeg: z.number().optional(),
      }),
      example: {
        hostId: "room_kitchen",
        surface: "walls",
        materialId: "paint-matte",
        color: "#87ceeb",
      },
    },
    {
      type: "finishes.clear",
      summary: "Take a chosen finish off, so the surface goes back to Hearth's pick. Leave surface out to clear every finish on that part of the house.",
      payloadSchema: z.object({
        hostId: z.string(),
        surface: z.enum(FINISH_SURFACES).optional(),
      }),
      example: { hostId: "room_kitchen", surface: "walls" },
    },
    {
      type: "finishes.copy",
      summary:
        "Copy a chosen finish onto other parts of the house, for example the same floor in the other bedroom. toSurface defaults to the surface it was copied from.",
      payloadSchema: z.object({
        fromHostId: z.string(),
        fromSurface: z.enum(FINISH_SURFACES),
        toHostIds: z.array(z.string()).min(1),
        toSurface: z.enum(FINISH_SURFACES).optional(),
      }),
      example: {
        fromHostId: "room_bedroom",
        fromSurface: "floor",
        toHostIds: ["room_bedroom_2"],
      },
    },
  ];
}

function roomHasChoice(roomId: string, finishes: { hostId: string }[]): boolean {
  return finishes.some((finish) => finish.hostId === roomId);
}

function roomTitle(room: { name?: string; roomType: keyof typeof ROOM_TYPE_LABELS }): string {
  return room.name?.trim() || ROOM_TYPE_LABELS[room.roomType];
}

function hostTitle(model: HouseModel, host: HouseElement, surface: FinishSurface): string {
  if (isRoom(host)) return `${roomTitle(host)} ${surface === "walls" ? "walls" : surface}`;
  if (isWall(host)) {
    const side = surface === "left" || surface === "right" ? surface : null;
    const facing = side ? wallFaceLabel(model, host.id, side) : surfaceWord(surface);
    return `${host.name?.trim() || "Wall"} (${facing})`;
  }
  if (isDoor(host)) return `${host.name?.trim() || "Door"} ${surface}`;
  if (isWindow(host)) return `${host.name?.trim() || "Window"} ${surface}`;
  if (isRoof(host)) return `${host.name?.trim() || "Roof"} ${surface}`;
  return `${host.name?.trim() || "Piece"} ${surface}`;
}

function schedulePhrase(stack: FinishStack): string {
  const phrase = bandsPhrase(stack, true);
  const source = stackSource(stack);
  if (source === "chosen") return `${phrase} (chosen)`;
  if (source === "room") return `${phrase} (from the room)`;
  if (source === "envelope") return `${phrase} (from the outside of the house)`;
  return phrase;
}

function describeStack(stack: FinishStack): string {
  return `${bandsPhrase(stack, true)}, ${sourceWord(stackSource(stack))}`;
}

function stackSource(stack: FinishStack): ResolvedFinish["source"] {
  const first = stack[0]?.source ?? "default";
  if (stack.every((band) => band.source === first)) return first;
  if (stack.some((band) => band.source === "chosen")) return "chosen";
  if (stack.some((band) => band.source === "default")) return "default";
  return first;
}

function sourceWord(source: ResolvedFinish["source"]): string {
  switch (source) {
    case "chosen":
      return "chosen";
    case "room":
      return "from the room";
    case "envelope":
      return "from the outside of the house";
    default:
      return "Hearth's pick";
  }
}

function bandsPhrase(stack: FinishStack, colorOnChosen: boolean): string {
  if (stack.length === 1) return bandLabel(stack[0]!, colorOnChosen);
  if (stack.length === 2 && stack[0]?.upToMm !== undefined && stack[1]?.upToMm === undefined) {
    const top = bandLabel(stack[1]!, colorOnChosen);
    const bottom = bandLabel(stack[0]!, colorOnChosen).toLowerCase();
    return `${top} over ${bottom} to ${Math.round(stack[0]!.upToMm!)} mm`;
  }
  return stack
    .map((band, index) => {
      const label = bandLabel(band, colorOnChosen);
      const prev = index > 0 ? stack[index - 1]?.upToMm : undefined;
      if (index === 0 && band.upToMm !== undefined) return `${label} to ${Math.round(band.upToMm)} mm`;
      if (band.upToMm !== undefined && prev !== undefined) {
        return `${label} from ${Math.round(prev)} to ${Math.round(band.upToMm)} mm`;
      }
      if (band.upToMm === undefined && prev !== undefined) return `${label} above ${Math.round(prev)} mm`;
      return label;
    })
    .join(", ");
}

function bandLabel(band: ResolvedFinish, colorOnChosen: boolean): string {
  const name = finishMaterial(band.materialId).label;
  if (colorOnChosen && band.source === "chosen") return `${name} ${band.color}`;
  return name;
}

function limitLines(lines: string[], maxLines: number | undefined): string {
  if (maxLines === undefined) return lines.join("\n");
  if (maxLines <= 0) return "";
  if (lines.length <= maxLines) return lines.join("\n");
  if (maxLines === 1) return lines[0] ?? "";
  const shown = lines.slice(0, maxLines - 1);
  shown.push(`… and ${lines.length - shown.length} more`);
  return shown.join("\n");
}
