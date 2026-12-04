import { z } from "zod";
import { formatArea, formatLength } from "@/core/geometry/units";
import { DEFAULTS } from "@/core/model/defaults";
import { isRoom, isWall } from "@/core/model/guards";
import { roomAreaMm2, roomsOnLevel } from "@/core/model/queries";
import { houseClimate, houseUnits } from "@/core/model/settings";
import type { HouseModel } from "@/core/model/types";
import { finishMaterial, isFinishMaterialId } from "@/systems/finishes/catalog";
import { resolveWallFaceRoom } from "./finish-words";
import { getCommandCatalog, type CatalogCommand } from "@/ai/catalog";
import type { Command } from "@/core/commands/types";
import type { HouseElement } from "@/core/model/elements";
import type { HearthToolDef, ToolContext } from "./types";
import { offsetForRoom } from "./opening-place";
import { asCommand, CHANGE_ISSUES, DRAW_APPLY_CHUNK, issuesPayload, runMutating, runMutatingDrawn, yieldDrawFrame } from "./mutate";
import { asZodSchema, commandTypeToToolName, titleFromCommandType } from "./schema";
import { isElectricalDevice } from "@/systems/electrical/elements";
import {
  assignAddedReceptacles,
  autoCircuit,
  autoPlaceReceptacles,
  devicesForRoom,
  fillReceptacleGaps,
  placeDetectors,
} from "@/systems/electrical/auto";
import { devicesOnLevel, panelsIn } from "@/systems/electrical/geometry";
import { autoRegisters, returnRegistersForLevel, supplyRegistersForRoom } from "@/systems/hvac/auto";
import { isConditionedRoom, roomsOf } from "@/systems/hvac/helpers";
import { frameSummary, planFrame } from "@/systems/structure/auto";

async function applyAddsDrawn(ctx: ToolContext, add: HouseElement[], title: string): Promise<string[]> {
  if (add.length === 0) return [];
  const ids: string[] = [];
  for (let i = 0; i < add.length; i += DRAW_APPLY_CHUNK) {
    const slice = add.slice(i, i + DRAW_APPLY_CHUNK);
    const effect = ctx.apply([{ type: "elements.batch", payload: { add: slice } }], title);
    ids.push(...effect.addedIds);
    await yieldDrawFrame(ctx);
  }
  return ids;
}

async function assignDrawn(ctx: ToolContext, ids: string[], title: string): Promise<void> {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += DRAW_APPLY_CHUNK) {
    const slice = ids.slice(i, i + DRAW_APPLY_CHUNK);
    const placed = slice.map((id) => ctx.getModel().elements[id]).filter(isElectricalDevice);
    if (placed.length === 0) continue;
    const assigned = assignAddedReceptacles(ctx.getModel(), placed);
    if (!assigned.circuits.length && !assigned.devices.some((d) => d.circuitId)) continue;
    ctx.apply(
      [
        {
          type: "elements.batch",
          payload: {
            add: assigned.circuits,
            update: assigned.devices
              .filter((d) => d.circuitId)
              .map((d) => ({ id: d.id, patch: { circuitId: d.circuitId } })),
          },
        },
      ],
      title,
    );
    await yieldDrawFrame(ctx);
  }
}

const SKIP_TYPES = new Set([
  "house.setName",
  "house.setDescription",
  "house.updateSettings",
  "house.replace",
  "level.add",
  "level.update",
  "level.remove",
  "element.add",
  "element.update",
  "element.remove",
  "element.move",
  "elements.batch",
]);

const NAMESPACES = new Set([
  "architecture",
  "finishes",
  "furnishings",
  "structure",
  "plumbing",
  "electrical",
  "hvac",
]);

function summarizeCommand(command: CatalogCommand, args: Record<string, unknown>, resultText?: string): string {
  if (resultText) return resultText;
  const title = titleFromCommandType(command.type);
  if (typeof args.name === "string" && args.name.trim()) return `${title} · ${args.name}`;
  return title;
}

function mutatingText(command: CatalogCommand, args: Record<string, unknown>, ctxUnits: "metric" | "imperial"): string {
  const title = titleFromCommandType(command.type);
  if (command.type === "architecture.addRoom" && typeof args.name === "string") {
    const polygon = args.polygon as { x: number; y: number }[] | undefined;
    if (polygon && polygon.length >= 3) {
      const fakeRoom = { kind: "room" as const, polygon };
      try {
        const area = formatArea(roomAreaMm2(fakeRoom as never), ctxUnits);
        return `Added ${args.name} · ${area}`;
      } catch {
        return `Added ${args.name}`;
      }
    }
    return `Added ${args.name}`;
  }
  if (command.type === "architecture.addWall") {
    const a = args.a as { x: number; y: number } | undefined;
    const b = args.b as { x: number; y: number } | undefined;
    if (a && b) {
      const len = formatLength(Math.hypot(b.x - a.x, b.y - a.y), ctxUnits);
      const name = typeof args.name === "string" ? args.name : "wall";
      return `Added ${name} · ${len}`;
    }
  }
  if (typeof args.name === "string" && args.name.trim()) return `${title} · ${args.name}`;
  return title;
}

const COLOUR_NAMES: readonly [string, string][] = [
  ["#87ceeb", "sky blue"],
  ["#87cefa", "light sky blue"],
  ["#add8e6", "light blue"],
  ["#f4f1ea", "warm white"],
  ["#f1eee8", "warm white"],
  ["#ffffff", "white"],
  ["#000000", "black"],
  ["#2c2a28", "charcoal"],
  ["#8fa58a", "sage"],
  ["#c4785a", "clay"],
  ["#8b4513", "brown"],
  ["#b5653f", "terracotta"],
];

function colourName(hex: string): string {
  const rgb = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!rgb) return "a new colour";
  const n = parseInt(rgb[1]!, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  let best = "a new colour";
  let bestD = 45 * 45;
  for (const [sample, name] of COLOUR_NAMES) {
    const other = parseInt(sample.slice(1), 16);
    const dr = r - ((other >> 16) & 255);
    const dg = g - ((other >> 8) & 255);
    const db = b - (other & 255);
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}

function finishTargetPhrase(model: HouseModel, args: Record<string, unknown>): string {
  const hostId = typeof args.hostId === "string" ? args.hostId : "";
  const host = model.elements[hostId];
  const surface = typeof args.surface === "string" ? args.surface : "";
  const towardId = typeof args.towardRoomId === "string" ? args.towardRoomId : "";
  const toward = towardId ? model.elements[towardId] : undefined;
  if (toward && isRoom(toward)) return `the ${toward.name ?? "room"} wall`;
  if (host && isWall(host) && (surface === "left" || surface === "right")) {
    const roomId = resolveWallFaceRoom(model, host.id, surface);
    const room = roomId ? model.elements[roomId] : undefined;
    if (room && isRoom(room) && room.name) return `the ${room.name} wall`;
    return "that wall";
  }
  if (host && isRoom(host)) {
    const name = host.name ?? "room";
    if (surface === "floor") return `the ${name} floor`;
    if (surface === "ceiling") return `the ${name} ceiling`;
    if (surface === "walls") return `the ${name} walls`;
    return `the ${name}`;
  }
  if (host?.name) return `the ${host.name}`;
  return "that surface";
}

/** Timeline sentence for a finishes action. Null for every other action. */
export function finishesTimelineText(
  model: HouseModel,
  type: string,
  args: Record<string, unknown>,
): string | null {
  if (!type.startsWith("finishes.")) return null;
  const target = finishTargetPhrase(model, args);
  if (type === "finishes.clear") return `Cleared the finish on ${target}`;
  if (type === "finishes.copy") return "Matched that finish on the other surfaces";
  if (type !== "finishes.set") return `Updated the finish on ${target}`;
  const material = isFinishMaterialId(args.materialId) ? finishMaterial(args.materialId) : null;
  const color = typeof args.color === "string" ? colourName(args.color) : null;
  if (material?.family === "paint" && color) return `Painted ${target} ${color}`;
  if (material) return `Finished ${target} in ${material.label.toLowerCase()}`;
  return `Updated the finish on ${target}`;
}

/** Doors and windows can be placed by room instead of by distance along the wall. */
const OPENING_TYPES = new Set(["architecture.addDoor", "architecture.addWindow"]);

function openingSchema(schema: z.ZodTypeAny): z.ZodTypeAny {
  if (!(schema instanceof z.ZodObject)) return schema;
  return schema
    .extend({
      offsetMm: z.number().optional().describe("Distance from the wall's point a to the opening's start. Omit it and give roomId to centre the opening on that room's stretch of the wall."),
      roomId: z.string().optional().describe("Centre the opening on the part of this wall that borders this room."),
      toRoomId: z.string().optional().describe("For a door between two rooms: the room on the other side. The door is centred where both rooms meet the wall."),
    })
    .refine((args) => typeof args.offsetMm === "number" || typeof args.roomId === "string", {
      message: "Give offsetMm or roomId",
      path: ["offsetMm"],
    });
}

export function toolsFromCatalog(catalog = getCommandCatalog()): HearthToolDef[] {
  const tools: HearthToolDef[] = [];
  for (const command of catalog.commands) {
    if (SKIP_TYPES.has(command.type)) continue;
    if (command.type.endsWith(".note")) continue;
    const ns = command.type.split(".")[0];
    if (!ns || !NAMESPACES.has(ns)) continue;
    const payloadSchema = asZodSchema(command.payloadSchema);
    if (!payloadSchema) continue;
    const schema = OPENING_TYPES.has(command.type) ? openingSchema(payloadSchema) : payloadSchema;
    const namespace = ns as HearthToolDef["namespace"];
    const name = commandTypeToToolName(command.type);
    tools.push({
      name,
      namespace,
      title: titleFromCommandType(command.type),
      description: command.summary,
      schema,
      mutates: true,
      run(ctx, args) {
        const units = houseUnits(ctx.getModel().settings);
        const payload = { ...(args as Record<string, unknown>) };
        if (OPENING_TYPES.has(command.type) && typeof payload.roomId === "string") {
          const width = typeof payload.widthMm === "number"
            ? payload.widthMm
            : command.type === "architecture.addDoor" ? DEFAULTS.doorWidthMm : DEFAULTS.windowWidthMm;
          const toRoomId = typeof payload.toRoomId === "string" ? payload.toRoomId : undefined;
          const placed = offsetForRoom(ctx.getModel(), String(payload.wallId), payload.roomId, width, toRoomId);
          if ("error" in placed) return { ok: false, text: placed.error, modelChanged: false };
          if (typeof payload.offsetMm !== "number") payload.offsetMm = placed.offsetMm;
          delete payload.roomId;
          delete payload.toRoomId;
        } else {
          delete payload.toRoomId;
        }
        const text = finishesTimelineText(ctx.getModel(), command.type, payload) ?? mutatingText(command, payload, units);
        const title = titleFromCommandType(command.type);
        if (command.type === "electrical.autoPlace") {
          const levelId = typeof payload.levelId === "string" ? payload.levelId : ctx.activeLevelId();
          const roomId = typeof payload.roomId === "string" ? payload.roomId : undefined;
          if (!ctx.drawsStepByStep?.()) {
            return (async () => {
              const placed = await runMutatingDrawn(
                ctx,
                autoPlaceReceptacles(ctx.getModel(), levelId, { roomId }),
                title,
                text,
              );
              const ids = placed.effect?.addedIds ?? [];
              if (!placed.ok || ids.length === 0) return placed;
              // Same as the drawn path: new devices join circuits on the panel
              // instead of being left as a page of unwired findings.
              const before = ctx.getModel();
              await assignDrawn(ctx, ids, title);
              if (ctx.getModel() === before) return placed;
              const issues = await ctx.validate();
              return { ...placed, issues: issuesPayload(issues, CHANGE_ISSUES) };
            })();
          }
          return (async () => {
            const rooms = roomsOnLevel(ctx.getModel(), levelId).filter((room) => !roomId || room.id === roomId);
            const addedIds: string[] = [];
            for (const room of rooms) {
              const model = ctx.getModel();
              const added = devicesForRoom(model, room, devicesOnLevel(model, levelId), {
                lighting: !roomId,
              });
              const ids = await applyAddsDrawn(ctx, added, title);
              addedIds.push(...ids);
              await assignDrawn(ctx, ids, title);
            }
            if (!roomId) {
              const model = ctx.getModel();
              const detectors = placeDetectors(model, levelId, devicesOnLevel(model, levelId));
              const detectorIds = await applyAddsDrawn(ctx, detectors, title);
              addedIds.push(...detectorIds);
              await assignDrawn(ctx, detectorIds, title);
              for (const room of rooms) {
                for (let n = 0; n < 24; n += 1) {
                  const gaps = fillReceptacleGaps(ctx.getModel(), [room], [], { maxAdds: DRAW_APPLY_CHUNK });
                  if (gaps.length === 0) break;
                  const gapIds = await applyAddsDrawn(ctx, gaps, title);
                  addedIds.push(...gapIds);
                  await assignDrawn(ctx, gapIds, title);
                }
              }
            }
            if (addedIds.length === 0) {
              return {
                ok: true,
                text: "No electrical devices were needed on this level; its rooms already have them, or it has no rooms yet.",
                modelChanged: false,
              };
            }
            return {
              ok: true,
              text,
              effect: { addedIds, changedIds: [], removedIds: [] },
            };
          })();
        }
        if (command.type === "electrical.autoCircuit") {
          const panelId =
            (typeof payload.panelId === "string" && payload.panelId) ||
            panelsIn(ctx.getModel())[0]?.id;
          if (!panelId) return { ok: false, text: "Add an electrical panel before creating circuits.", modelChanged: false };
          const levelId = typeof payload.levelId === "string" ? payload.levelId : undefined;
          return runMutatingDrawn(ctx, autoCircuit(ctx.getModel(), panelId, { levelId }), title, text);
        }
        if (command.type === "hvac.autoRegisters") {
          const levelId = typeof payload.levelId === "string" ? payload.levelId : ctx.activeLevelId();
          const climate =
            payload.climate === "cold" ||
            payload.climate === "mixed" ||
            payload.climate === "hot-humid" ||
            payload.climate === "hot-dry"
              ? payload.climate
              : houseClimate(ctx.getModel().settings);
          if (!ctx.drawsStepByStep?.()) {
            return runMutatingDrawn(ctx, autoRegisters(ctx.getModel(), levelId, climate), title, text);
          }
          return (async () => {
            const rooms = roomsOf(ctx.getModel(), levelId).filter(isConditionedRoom);
            const addedIds: string[] = [];
            for (const room of rooms) {
              const added = supplyRegistersForRoom(ctx.getModel(), room, climate);
              addedIds.push(...(await applyAddsDrawn(ctx, added, title)));
            }
            addedIds.push(
              ...(await applyAddsDrawn(ctx, returnRegistersForLevel(ctx.getModel(), levelId), title)),
            );
            if (addedIds.length === 0) {
              return {
                ok: true,
                text: "No air registers were needed on this level; its conditioned rooms already have them, or it has none yet.",
                modelChanged: false,
              };
            }
            return {
              ok: true,
              text,
              effect: { addedIds, changedIds: [], removedIds: [] },
            };
          })();
        }
        if (command.type === "structure.autoFrame") {
          // Whole house unless a level is named: framing is not a per-storey chore.
          const levelId = typeof payload.levelId === "string" ? payload.levelId : undefined;
          const plan = planFrame(ctx.getModel(), { levelId });
          const summary = frameSummary(plan.report);
          if (plan.commands.length === 0) return { ok: true, text: summary, modelChanged: false };
          return runMutatingDrawn(ctx, plan.commands, title, summary);
        }
        return runMutating(ctx, [asCommand(command.type, payload) as Command], title, text);
      },
      summarize(args, result) {
        return summarizeCommand(command, (args ?? {}) as Record<string, unknown>, result?.text);
      },
    });
  }
  return tools;
}
