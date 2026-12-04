/**
 * What the compiler's plan shows while a person is in the middle of something: a selection being dragged, a wall being drawn, a room about to be closed, a door about to be placed. React-free.
 *
 * The honest preview is the real thing: the commands the gesture would commit are applied to a copy of the history (`previewLive`: nothing is committed, the undo stack and the file are not
 * touched), the compiler makes only what those entries touched (`compileLive`, the same incremental compile an edit gets) and the plan is drawn from that building. So a dragged wall drags the
 * walls joined to it, a closed room is named and measured, a placed door is cut into its wall with its tag, and nothing is a picture of an approximation.
 *
 * That costs what an edit costs on the history, and on a large house that is more than a frame (`tools/plan-parity/drag-cost.ts`: the sample house 12 to 33 ms, the ten-storey 300 to 500 ms, most
 * of it the old shape of the house being derived again, which the step 4 switch removes). A preview that cannot keep up with the pointer is worse than none, so it is made only for a house small
 * enough (`PREVIEW_MAX_ELEMENTS`) and stops for a house that proved slow (`noteCost`): there the marks that follow the pointer (the outline of what is dragged, the line of the wall being drawn) are
 * the preview, and the drawing follows the drop.
 */
import type { Command } from "@/core/commands/types";
import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { openingCommand, roomCommand, wallCommand } from "@/systems/architecture/tools";
import { fixtureCommand, runCommand, type PlumbingChoice } from "@/systems/plumbing/tools";
import { specFor } from "@/systems/plumbing/catalog";
import { deviceCommand, wireCommand } from "@/systems/electrical/tools";
import { ductCommand, equipmentCommand, registerCommand, thermostatCommand, type HvacChoice } from "@/systems/hvac/tools";
import type { ElectricalDeviceType } from "@/systems/electrical/elements";
import type { ToolDraft } from "@/systems/contract";
import { compileLive, type CompiledHouse, type Parts } from "@/editor/compile-view";
import type { Live } from "@/editor/live-session";
import { moveCommandsForSelection } from "./preview-model";

/** Houses with more elements than this are not previewed by compiling (the ten-storey has 2,245; the sample house 65). */
export const PREVIEW_MAX_ELEMENTS = 600;
/** A preview frame that takes longer than this (milliseconds) turns the compiled preview off for that house: it would not keep up with the pointer. */
export const PREVIEW_BUDGET_MS = 60;

export interface Preview {
  /** What the gesture would commit, to be applied to a copy of the history. */
  commands: Command[];
  /** Equal for equal previews. */
  key: string;
  /** For a door or window about to be placed: where, for the mark that shows it even where the drawing cannot. */
  opening?: { wallId: string; offsetMm: number; widthMm: number };
  /** For a plumbing fixture about to be placed: where it would stand and how it would be turned (to its wall), for the mark that shows it even where the drawing cannot. */
  fixture?: { position: Point2; rotation: number; widthMm: number; depthMm: number };
  /** For an electrical device about to be placed: where it would stand. */
  device?: { position: Point2 };
}

export interface PreviewInput {
  /** The house as committed. */
  model: HouseModel;
  levelId: string;
  toolId: string | undefined;
  /** The selection being dragged and by how much. */
  drag: { ids: readonly string[]; dx: number; dy: number } | null;
  /** The wall or room being drawn. */
  draft: ToolDraft | null;
  /** The pointer, in the plan's millimetres, for a door or window about to be placed. */
  pointer: Point2 | null;
  /** The pointer snapped to the grid (what the tool would use), and whether Alt is down. */
  snapped?: Point2 | null;
  altKey?: boolean;
  /** What the plumbing palette has chosen, for the plumbing tools. */
  plumbing?: PlumbingChoice | null;
  /** The device the electrical palette has chosen, for the electrical tools. */
  electrical?: { deviceType: ElectricalDeviceType } | null;
  /** What the heating palette has chosen, for the heating tools. */
  hvac?: HvacChoice | null;
}

const made = (commands: Command[], extra: Pick<Preview, "opening" | "fixture" | "device"> = {}): Preview => ({ commands, key: JSON.stringify(commands), ...extra });

/** The preview of what the person is doing now, or null when they are not in the middle of anything that has a result to show. */
export function previewFor(input: PreviewInput): Preview | null {
  const { model, levelId, toolId, drag, draft, pointer, plumbing, electrical, hvac, snapped, altKey } = input;
  if (drag) {
    const commands = moveCommandsForSelection(model, drag.ids, drag.dx, drag.dy);
    return commands.length > 0 ? made(commands) : null;
  }
  if (toolId === "wall" && draft?.toolId === "wall" && draft.points.length >= 2) {
    const command = wallCommand(levelId, draft.points[0]!, draft.points[1]!);
    return command ? made([command]) : null;
  }
  if (toolId === "room" && draft?.toolId === "room" && draft.points.length >= 3) {
    const command = roomCommand(levelId, draft.points);
    return command ? made([command]) : null;
  }
  if ((toolId === "door" || toolId === "window") && pointer) {
    const placed = openingCommand(toolId, model, levelId, pointer);
    return placed ? made([placed.command], { opening: { wallId: placed.wallId, offsetMm: placed.offsetMm, widthMm: placed.widthMm } }) : null;
  }
  if (electrical && toolId === "electrical.device" && pointer) {
    const placed = deviceCommand(model, levelId, electrical.deviceType, { world: pointer, snapped: snapped ?? pointer, altKey: altKey ?? false });
    return made([placed.command], { device: { position: placed.position } });
  }
  if (hvac && pointer && (toolId === "equipment" || toolId === "register" || toolId === "thermostat")) {
    const at = snapped ?? pointer;
    const command = toolId === "equipment" ? equipmentCommand(model, levelId, hvac, { world: pointer, snapped: at }) : toolId === "register" ? registerCommand(levelId, hvac, at) : thermostatCommand(model, levelId, pointer, at);
    return made([command], { device: { position: at } });
  }
  if (hvac && toolId === "duct" && draft?.toolId === "duct" && draft.points.length >= 1) {
    const meta = (draft.meta ?? {}) as { hoverX?: number; hoverY?: number; fromId?: string; toId?: string };
    const pts = typeof meta.hoverX === "number" && typeof meta.hoverY === "number" ? [...draft.points, { x: meta.hoverX, y: meta.hoverY }] : draft.points;
    const command = ductCommand(levelId, pts, hvac, { fromId: meta.fromId, toId: meta.toId });
    return command ? made([command]) : null;
  }
  if (toolId === "electrical.wire" && draft?.toolId === "electrical.wire" && draft.points.length >= 1) {
    const meta = (draft.meta ?? {}) as { hoverX?: number; hoverY?: number };
    const pts = typeof meta.hoverX === "number" && typeof meta.hoverY === "number" ? [...draft.points, { x: meta.hoverX, y: meta.hoverY }] : draft.points;
    const command = wireCommand(levelId, pts, draft.meta ?? {});
    return command ? made([command]) : null;
  }
  if (plumbing && toolId === "run" && draft?.toolId === "run" && draft.points.length >= 1) {
    const hover = (draft.meta as { hover?: Point2 } | undefined)?.hover;
    const command = runCommand(levelId, hover ? [...draft.points, hover] : draft.points, plumbing);
    return command ? made([command]) : null;
  }
  if (plumbing && toolId === "fixture" && draft?.toolId === "fixture" && draft.points[0]) {
    const command = fixtureCommand(model, levelId, draft.points[0], plumbing);
    const p = (command as { payload: { position: Point2; rotation: number } }).payload;
    const spec = specFor(plumbing.fixtureType);
    return made([command], { fixture: { position: p.position, rotation: p.rotation, widthMm: spec.widthMm, depthMm: spec.depthMm } });
  }
  return null;
}

// What each house was seen to cost, so that a house that is too slow stops being previewed after the first frame that proved it.
const slow = new Set<string>();
/** Note how long a preview frame took for this house. */
export function noteCost(houseId: string, ms: number): void {
  if (ms > PREVIEW_BUDGET_MS) slow.add(houseId);
}
/** For tests: forget what was seen. */
export function forgetCosts(): void {
  slow.clear();
}

/** Can this building be previewed by compiling: it was made from the history (there is something to build on) and the house is small enough and has not proved slow. */
export function canPreview(base: CompiledHouse | null): base is CompiledHouse {
  if (!base?.compiled || base.tip === undefined) return false;
  if (slow.has(base.house.id)) return false;
  return Object.keys(base.house.elements).length <= PREVIEW_MAX_ELEMENTS;
}

/**
 * The building the preview's commands would make, from `base`: applied to a copy of the history, then compiled from the committed building (only what the entry touched). `apply` gives the
 * history with the commands applied and nothing committed (`previewLive` of the store). Null where the commands change nothing. Pure but for the clock.
 */
export function compilePreview(parts: Parts, base: CompiledHouse, apply: (commands: readonly Command[]) => Live | null, preview: Preview): { compiled: CompiledHouse; ms: number } | null {
  const t = performance.now();
  const applied = apply(preview.commands);
  if (!applied) return null;
  const compiled = compileLive(parts, applied.model, applied, base);
  return { compiled, ms: performance.now() - t };
}
