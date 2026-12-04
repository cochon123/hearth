import { z } from "zod";
import { getCommandCatalog } from "@/ai/catalog";
import { createReduce } from "@/core/commands/reducer";
import { acceptPatchedElement, incomingCommandError } from "@/core/commands/incoming";
import type { Command } from "@/core/commands/types";
import { mergeCommandHandlers } from "@/core/registry";
import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { SYSTEM_MODULES } from "@/systems/registry";
import { finishMaterial, finishesFor, isFinishMaterialId } from "@/systems/finishes/catalog";
import {
  XRAY_LAYERS,
  readExploreQuality,
  type ExploreAnnotation,
  type ExploreNavTarget,
  type ExploreShot,
  type ExplorePanel,
  type PanelControl,
  type PanelValue,
  type XrayLayer,
} from "@/explore/contracts";
import { commandsFor } from "@/explore/panel-actions";
import { controlSchema, panelValueError, sceneValueError } from "@/explore/panel-schema";
import { takeExploreShots, useExploreStore } from "@/explore/store";
import { roomName } from "@/explore/ui/labels";
import { elementLabel } from "@/core/model/element-labels";
import type { ToolResult } from "@/agent/contracts";
import type { ViewScreenshot } from "@/agent/tools/capture";
import type { HearthToolDef, ToolContext } from "@/agent/tools/types";
import { VIEW_HELD_STEP, viewHeld, wasViewHeld } from "@/agent/tools/view-held";

/**
 * Walkthrough tools. They move the view, the x-ray, notes and panels.
 * None of them change the house — a panel only describes a change, and the
 * person commits it. Outside the studio there is no view to drive.
 */

const STUDIO_ONLY = "The walkthrough is only available in the studio.";

const planPointSchema = z.object({
  x: z.number().describe("Plan millimetres, to the right."),
  y: z.number().describe("Plan millimetres, downward."),
  heightMm: z.number().optional().describe("Height above that storey's floor, millimetres. Defaults to eye height."),
  levelId: z.string().optional().describe("Storey. Defaults to the storey the person is on."),
});

const navTargetSchema = z.object({
  kind: z.enum(["entrance", "overview", "room", "element", "point"]),
  roomId: z.string().optional(),
  elementId: z.string().optional(),
  at: planPointSchema.optional(),
  lookAt: planPointSchema.optional(),
});

/** Most characters in a label the AI puts in the walkthrough. */
const LABEL_MAX_CHARS = 60;

const annotationSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1).optional(),
    type: z.literal("label"),
    at: z.union([planPointSchema, z.object({ elementId: z.string().min(1) })]),
    // A label names a place in the room; anything longer belongs in the reply, not across a ceiling.
    text: z.string().min(1).max(LABEL_MAX_CHARS),
    tone: z.enum(["info", "good", "warn"]).optional(),
  }),
  z.object({
    id: z.string().min(1).optional(),
    type: z.literal("measure"),
    from: planPointSchema,
    to: planPointSchema,
    label: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1).optional(),
    type: z.literal("highlight"),
    elementIds: z.array(z.string().min(1)).min(1),
    color: z.string().optional(),
    label: z.string().optional(),
  }),
  z.object({
    id: z.string().min(1).optional(),
    type: z.literal("zone"),
    levelId: z.string().min(1),
    polygon: z.array(z.object({ x: z.number(), y: z.number() })).min(3),
    heightMm: z.number().optional(),
    color: z.string().optional(),
    label: z.string().optional(),
  }),
]);

function studio(ctx: ToolContext): ToolResult | null {
  if (ctx.supportsCapture()) return null;
  return { ok: false, text: ctx.captureRefusal?.() ?? STUDIO_ONLY };
}

function mint(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${body}`;
}

function levelKnown(model: HouseModel, levelId: string | undefined): boolean {
  if (!levelId) return true;
  return model.levels.some((level) => level.id === levelId);
}

function navTargetError(model: HouseModel, target: ExploreNavTarget): string | null {
  if (target.kind === "room") {
    const room = model.elements[target.roomId];
    if (!room || !isRoom(room)) return "That room is not in this house.";
    return null;
  }
  if (target.kind === "element") {
    if (!model.elements[target.elementId]) return "That part of the house is not on the plan.";
    return null;
  }
  if (target.kind === "point") {
    if (!levelKnown(model, target.at.levelId) || !levelKnown(model, target.lookAt?.levelId)) {
      return "That storey is not in this house.";
    }
  }
  return null;
}

function asNavTarget(raw: z.infer<typeof navTargetSchema>): ExploreNavTarget | string {
  if (raw.kind === "entrance") return { kind: "entrance" };
  if (raw.kind === "overview") return { kind: "overview" };
  if (raw.kind === "room") {
    if (!raw.roomId) return "Say which room to walk to.";
    return { kind: "room", roomId: raw.roomId };
  }
  if (raw.kind === "element") {
    if (!raw.elementId) return "Say which part of the house to walk to.";
    return { kind: "element", elementId: raw.elementId };
  }
  if (!raw.at) return "Say the plan point to walk to, in millimetres.";
  return { kind: "point", at: raw.at, ...(raw.lookAt ? { lookAt: raw.lookAt } : {}) };
}

function openWalkthrough(ctx: ToolContext, target?: ExploreNavTarget): ToolResult {
  const blocked = studio(ctx);
  if (blocked) return blocked;
  if (target) {
    const problem = navTargetError(ctx.getModel(), target);
    if (problem) return { ok: false, text: problem };
  }
  const held = viewHeld(ctx, "explore_take_pictures shows them a place without moving their view.");
  if (held) return held;
  ctx.setView("explore");
  if (target) useExploreStore.getState().requestNav(target);
  const ready = useExploreStore.getState().status === "ready";
  const lead = ready
    ? "You're in the walkthrough."
    : "Opening the walkthrough. The first time takes a few seconds to prepare the house.";
  return { ok: true, text: target ? `${lead} Moving there now.` : lead };
}

function catalogTypes(): Set<string> {
  return new Set(getCommandCatalog().commands.map((command) => command.type));
}

/**
 * Panels may only bind published actions that do not remove or replace the
 * house. `finishes.set` joins this list as soon as the finishes catalogue
 * publishes it. Removals are refused by name rather than by trying them.
 */
function panelActionError(type: string, payload: unknown, catalog: Set<string>): string | null {
  if (!catalog.has(type)) return "That action is not available in the house.";
  if (type === "house.replace" || type === "level.remove" || type === "element.remove") {
    return "That would remove or replace part of the house, so it cannot sit on a panel.";
  }
  if (type === "elements.batch") {
    const remove = payload && typeof payload === "object" ? (payload as { remove?: unknown }).remove : undefined;
    if (Array.isArray(remove) && remove.length > 0) {
      return "That would remove part of the house, so it cannot sit on a panel.";
    }
  }
  if (type !== "finishes.clear" && /remove|delete/i.test(type)) {
    return "That would remove part of the house, so it cannot sit on a panel.";
  }
  return null;
}

function samplesFor(control: PanelControl): PanelValue[] {
  if (control.type === "note") return [];
  if (control.type === "slider") {
    return [...new Set([control.min, control.max, ...(control.value !== undefined ? [control.value] : [])])];
  }
  if (control.type === "color") return [control.value ?? control.swatches?.[0] ?? "#87ceeb"];
  if (control.type === "finish") {
    const options = control.options ?? finishesFor(control.placement);
    return [...new Set([...options, ...(control.value ? [control.value] : [])])];
  }
  if (control.type === "choice") return control.options.map(option => option.value);
  if (control.type === "toggle") return [true, false];
  return [true];
}

function unchangedReason(model: HouseModel, command: Command): string | null {
  if (command.type !== "element.update") return null;
  const existing = model.elements[command.payload.id];
  if (!existing) return "Nothing in the house matches that control.";
  const accepted = acceptPatchedElement(existing, command.payload.patch);
  if (!accepted.ok) return accepted.message;
  return null;
}

function dryRunCommands(model: HouseModel, commands: readonly Command[]): string | null {
  const reduce = createReduce(mergeCommandHandlers(SYSTEM_MODULES));
  let cursor = structuredClone(model);
  try {
    for (const command of commands) {
      const problem = incomingCommandError(cursor, command);
      if (problem) return problem;
      const next = reduce(cursor, command);
      if (next === cursor) {
        const reason = unchangedReason(cursor, command);
        if (reason) return reason;
      } else {
        cursor = next;
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message.trim() : "";
    return message || "That change could not be made to the house.";
  }
  return null;
}

function finishControlError(control: Extract<PanelControl, { type: "finish" }>): string | null {
  const fitting = new Set(finishesFor(control.placement));
  const ids = [...(control.options ?? []), ...(control.value ? [control.value] : [])];
  for (const id of ids) {
    if (!isFinishMaterialId(id)) return "That material is not in the catalogue.";
    if (!fitting.has(id)) {
      return `${finishMaterial(id).label} does not suit this surface.`;
    }
  }
  return null;
}

function controlError(model: HouseModel, control: PanelControl, catalog: Set<string>): string | null {
  if (control.type === "note") return null;
  if (control.type === "slider" && control.min > control.max) return "The slider's low end is above its high end.";
  if ("value" in control && control.value !== undefined) {
    const problem = panelValueError(control, control.value);
    if (problem) return problem;
  }
  if (control.type === "color" && control.value && !/^#[0-9a-fA-F]{6}$/.test(control.value)) {
    return "Colours are written like #87ceeb.";
  }
  if (control.type === "color" && control.swatches?.some(value => panelValueError(control, value))) return "Colours are written like #87ceeb.";
  if (control.type === "finish") {
    const finishError = finishControlError(control);
    if (finishError) return finishError;
  }
  const bind = control.bind;
  if (bind.kind === "ask") {
    if (!bind.prompt.trim()) return "The question on that control is empty.";
    return null;
  }
  if (bind.kind === "scene") {
    for (const value of samplesFor(control)) {
      const problem = sceneValueError(control, value);
      if (problem) return problem;
    }
    return null;
  }
  for (const template of bind.commands) {
    const refused = panelActionError(template.type, template.payload, catalog);
    if (refused) return refused;
  }
  for (const sample of samplesFor(control)) {
    const failure = dryRunCommands(model, commandsFor(bind.commands, sample));
    if (failure) return failure;
  }
  return null;
}

function panelSpecError(model: HouseModel, controls: readonly PanelControl[]): string | null {
  const seen = new Set<string>();
  const catalog = catalogTypes();
  for (const control of controls) {
    if (seen.has(control.id)) return "Two controls in this panel use the same id. Give each one its own.";
    seen.add(control.id);
    const problem = controlError(model, control, catalog);
    if (problem) return problem;
  }
  return null;
}

function annotationError(model: HouseModel, item: ExploreAnnotation): string | null {
  if (item.type === "label" && "elementId" in item.at) {
    if (!model.elements[item.at.elementId]) return "A note points at something that is not in the house.";
    return null;
  }
  if (item.type === "label" && "levelId" in item.at && !levelKnown(model, item.at.levelId)) {
    return "A note uses a storey that is not in the house.";
  }
  if (item.type === "measure") {
    if (!levelKnown(model, item.from.levelId) || !levelKnown(model, item.to.levelId)) {
      return "A measurement uses a storey that is not in the house.";
    }
  }
  if (item.type === "highlight") {
    const missing = item.elementIds.find((id) => !model.elements[id]);
    if (missing) return "A highlight points at something that is not in the house.";
  }
  if (item.type === "zone" && !levelKnown(model, item.levelId)) {
    return "A marked area uses a storey that is not in the house.";
  }
  return null;
}

function withIds(items: z.infer<typeof annotationSchema>[]): ExploreAnnotation[] {
  return items.map((item) => ({ ...item, id: item.id ?? mint("note") })) as ExploreAnnotation[];
}

const xrayLayers = z.enum(XRAY_LAYERS);

const MAX_PICTURES = 6;

const shotSchema = z.object({
  of: z.enum(["room", "element", "outside", "overview", "point", "view"]),
  roomId: z.string().optional(),
  elementId: z.string().optional(),
  at: planPointSchema.optional().describe("Point shots: where the camera stands."),
  lookAt: planPointSchema.optional().describe("Point shots: what it looks at."),
  angleDeg: z.number().min(0).max(360).optional().describe("Which side the camera stands on, clockwise on the plan from its top edge."),
  lens: z.enum(["wide", "normal", "close"]).optional(),
  xray: z.boolean().optional().describe("Keep the x-ray and notes as they are on screen. Default: the plain house."),
  caption: z.string().max(80).optional(),
});

type ShotArgs = z.infer<typeof shotSchema>;

function asShot(model: HouseModel, raw: ShotArgs): ExploreShot | string {
  const common = { ...(raw.lens ? { lens: raw.lens } : {}), ...(raw.xray ? { xray: true } : {}) };
  const angle = raw.angleDeg !== undefined ? { angleDeg: raw.angleDeg } : {};
  if (raw.of === "room") {
    const room = raw.roomId ? model.elements[raw.roomId] : undefined;
    if (!room || !isRoom(room)) return "A picture names a room that is not in this house.";
    return { subject: { kind: "room", roomId: room.id, ...angle }, ...common };
  }
  if (raw.of === "element") {
    if (!raw.elementId || !model.elements[raw.elementId]) return "A picture names a part that is not in this house.";
    return { subject: { kind: "element", elementId: raw.elementId, ...angle }, ...common };
  }
  if (raw.of === "point") {
    if (!raw.at || !raw.lookAt) return "A point picture needs where the camera stands (at) and what it looks at (lookAt).";
    if (!levelKnown(model, raw.at.levelId) || !levelKnown(model, raw.lookAt.levelId)) return "A picture uses a storey that is not in this house.";
    return { subject: { kind: "point", at: raw.at, lookAt: raw.lookAt }, ...common };
  }
  if (raw.of === "outside") return { subject: { kind: "outside", ...angle }, ...common };
  if (raw.of === "overview") return { subject: { kind: "overview", ...angle }, ...common };
  return { subject: { kind: "view" }, ...common };
}

/** How a picture is named in chat when the AI gave it no caption. */
function shotName(model: HouseModel, raw: ShotArgs): string {
  if (raw.caption?.trim()) return raw.caption.trim();
  if (raw.of === "room") {
    const room = raw.roomId ? model.elements[raw.roomId] : undefined;
    return room && isRoom(room) ? roomName(room) : "Room";
  }
  if (raw.of === "element") return elementLabel(raw.elementId ? model.elements[raw.elementId] : undefined);
  if (raw.of === "outside") return "Outside";
  if (raw.of === "overview") return "From above";
  if (raw.of === "point") return "Walkthrough picture";
  return "Your view";
}

export const exploreTools: HearthToolDef[] = [
  {
    name: "explore_open",
    namespace: "explore",
    title: "Open walkthrough",
    description:
      "Switch to the lifelike walkthrough. Optional at: where to stand. Example: at kind room with the kitchen roomId. The first time takes a few seconds to prepare the house. Distances in at are plan millimetres.",
    schema: z.object({ at: navTargetSchema.optional() }),
    mutates: false,
    run(ctx, args) {
      if (!args.at) return openWalkthrough(ctx);
      const target = asNavTarget(args.at);
      if (typeof target === "string") return { ok: false, text: target };
      return openWalkthrough(ctx, target);
    },
    summarize: (_args, result) =>
      !result ? "Opening the walkthrough" : result.ok ? "Opening the walkthrough" : wasViewHeld(result) ? VIEW_HELD_STEP : "Couldn't open the walkthrough",
  },
  {
    name: "explore_go_to",
    namespace: "explore",
    title: "Move through the house",
    description:
      "Move the person in the walkthrough and open it if needed. target.kind is entrance, overview, room (roomId), element (elementId), or point (at, optional lookAt). Example: kind room, roomId of the kitchen, to stand in the kitchen. Points are plan millimetres, height above the storey floor.",
    schema: z.object({ target: navTargetSchema }),
    mutates: false,
    run(ctx, args) {
      const target = asNavTarget(args.target);
      if (typeof target === "string") return { ok: false, text: target };
      const opened = openWalkthrough(ctx, target);
      if (!opened.ok) return opened;
      const pause =
        useExploreStore.getState().status === "ready"
          ? ""
          : " The first time takes a few seconds to prepare the house.";
      if (target.kind === "entrance") return { ok: true, text: `Walking to the entrance.${pause}` };
      if (target.kind === "overview") return { ok: true, text: `Showing the whole house.${pause}` };
      if (target.kind === "room") {
        const room = ctx.getModel().elements[target.roomId];
        const name = room && isRoom(room) ? room.name ?? "that room" : "that room";
        return { ok: true, text: `Walking into ${name}.${pause}` };
      }
      return { ok: true, text: `Moving there in the walkthrough.${pause}` };
    },
    summarize: (_args, result) =>
      !result ? "Moving through the house" : result.ok ? "Moved through the house" : wasViewHeld(result) ? VIEW_HELD_STEP : "Couldn't move there",
  },
  {
    name: "explore_take_pictures",
    namespace: "explore",
    title: "Walkthrough pictures",
    description:
      `Take up to ${MAX_PICTURES} lifelike pictures, each from a camera you place. The person's own view does not move, and they do not need to be in the walkthrough. You see the pictures, in order, and so does the person. of: room (roomId) is shot from a corner across the room; element (elementId) frames that part with some room around it; outside stands in front of the house at eye level; overview looks down from the air; point puts the camera at at, looking at lookAt (plan millimetres); view is exactly what the person sees. angleDeg picks the side the camera stands on around the subject or the house (0 is the top of the plan, 90 its right); left out, the front or the best side is used. lens: wide (default for rooms), normal, close. Example: the kitchen from two corners and the island close up. Nothing here changes the house.`,
    schema: z.object({ shots: z.array(shotSchema).min(1).max(MAX_PICTURES) }),
    mutates: false,
    async run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      const model = ctx.getModel();
      const shots: ExploreShot[] = [];
      for (const raw of args.shots) {
        const shot = asShot(model, raw);
        if (typeof shot === "string") return { ok: false, text: shot };
        shots.push(shot);
      }
      const results = await takeExploreShots(shots);
      const screenshots: ViewScreenshot[] = [];
      const missed: string[] = [];
      results.forEach((result, index) => {
        const name = shotName(model, args.shots[index]!);
        if (!result.ok) { missed.push(`${name}: ${result.reason}`); return; }
        screenshots.push({ kind: "screenshot", image: result.image, mime: "image/jpeg", name, view: "explore", width: result.width, height: result.height, label: name, seenByAgent: true });
      });
      if (!screenshots.length) return { ok: false, text: missed.join(" ") || "No picture came out." };
      const taken = screenshots.length === 1 ? "Took 1 picture" : `Took ${screenshots.length} pictures`;
      const order = screenshots.map((shot, index) => `${index + 1}. ${shot.name}`).join("; ");
      const misses = missed.length ? ` Not taken: ${missed.join(" ")}` : "";
      return { ok: true, text: `${taken}, attached in order: ${order}.${misses}`, data: { screenshots } };
    },
    summarize: (args, result) => {
      const many = (args.shots?.length ?? 1) > 1;
      if (!result) return many ? "Taking pictures of the house" : "Taking a picture of the house";
      if (!result.ok) return many ? "Couldn't take the pictures" : "Couldn't take the picture";
      return many ? "Took pictures of the house" : "Took a picture of the house";
    },
  },
  {
    name: "explore_set_xray",
    namespace: "explore",
    title: "X-ray",
    description:
      "Turn the architect x-ray on or off. layers: dimensions, rooms, openings, levels, structure, plumbing, electrical, hvac. wallOpacity is 0 to 1. scope is level (this storey) or all. A few measurements sit on the surfaces near where the person stands and looks. focusIds pins measurements to those parts within the same small limit. Example: on true, layers dimensions and structure, to explain the frame. Nothing here changes the house.",
    schema: z.object({
      on: z.boolean(),
      layers: z.array(xrayLayers).optional(),
      wallOpacity: z.number().min(0).max(1).optional(),
      scope: z.enum(["level", "all"]).optional(),
      focusIds: z.array(z.string()).optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      const model = ctx.getModel();
      const missing = args.focusIds?.find((id: string) => !model.elements[id]);
      if (missing) return { ok: false, text: "The x-ray was asked to focus on something that is not in the house." };
      useExploreStore.getState().setXray({
        on: args.on,
        ...(args.layers ? { layers: args.layers as XrayLayer[] } : {}),
        ...(args.wallOpacity !== undefined ? { wallOpacity: args.wallOpacity } : {}),
        ...(args.scope ? { scope: args.scope } : {}),
        ...(args.focusIds ? { focusIds: args.focusIds } : {}),
      });
      return { ok: true, text: args.on ? "X-ray is on." : "X-ray is off." };
    },
    summarize: (args, result) => {
      if (!result) return args.on ? "Turning x-ray on" : "Turning x-ray off";
      return result.ok ? (args.on ? "Turned x-ray on" : "Turned x-ray off") : "Couldn't change the x-ray";
    },
  },
  {
    name: "explore_annotate",
    namespace: "explore",
    title: "Notes in the view",
    description:
      "Put notes in the walkthrough. Each item is a label (at a plan point or an elementId), a measure (from, to, plan millimetres), a highlight (elementIds), or a zone (levelId and a plan polygon). A label is a few words (at most 60 characters) naming what is there; say anything longer, and every explanation or problem, in your reply instead. id is optional. replace true clears previous notes first. Example: a label on the kitchen island reading 'Keep 1000 mm clear'. Nothing here changes the house.",
    schema: z.object({
      items: z.array(annotationSchema).min(1),
      replace: z.boolean().optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      const items = withIds(args.items);
      for (const item of items) {
        const problem = annotationError(ctx.getModel(), item);
        if (problem) return { ok: false, text: problem };
      }
      const store = useExploreStore.getState();
      if (args.replace) store.setAnnotations(items);
      else store.addAnnotations(items);
      const n = items.length;
      return {
        ok: true,
        text: n === 1 ? "Added a note in the view." : `Added ${n} notes in the view.`,
        data: { ids: items.map((item) => item.id) },
      };
    },
    summarize: (_args, result) =>
      !result ? "Adding notes in the view" : result.ok ? "Added notes in the view" : "Couldn't add the notes",
  },
  {
    name: "explore_clear_annotations",
    namespace: "explore",
    title: "Clear notes",
    description:
      "Remove notes from the walkthrough. Omit ids to clear every note. Example: ids of the two notes you just added. Nothing here changes the house.",
    schema: z.object({ ids: z.array(z.string()).optional() }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      useExploreStore.getState().removeAnnotations(args.ids);
      return { ok: true, text: args.ids?.length ? "Cleared those notes." : "Cleared the notes in the view." };
    },
    summarize: () => "Cleared the notes",
  },
  {
    name: "explore_show_panel",
    namespace: "explore",
    title: "Show a panel",
    description:
      "Show a small control panel in the walkthrough. id is optional. anchorId floats it beside that part of the house. controls: color, finish (placement must match the surface), slider (min max, unit mm deg % h or m2), choice, toggle, button, or note. Bindings are commands (a house action with $value), scene (timeOfDay, exposure, xrayOpacity, quality), or ask (a question, $value filled in). Example control: {\"type\":\"color\",\"id\":\"wall\",\"label\":\"Wall colour\",\"bind\":{\"kind\":\"commands\",\"commands\":[{\"type\":\"finishes.set\",\"payload\":{\"hostId\":\"<wall id>\",\"surface\":\"left\",\"materialId\":\"paint-matte\",\"color\":\"$value\"}}]}}. A slider labelled Width, min 600 max 2400 unit mm, binds to element.update with widthMm $value the same way. Keep panels to 6 controls or fewer. Only one panel shows at a time: a new one replaces the panel on screen. The panel does not change the house until the person uses it.",
    schema: z.object({
      id: z.string().min(1).optional(),
      title: z.string().min(1),
      anchorId: z.string().optional(),
      controls: z.array(controlSchema).min(1),
    }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      const controls = args.controls as PanelControl[];
      const problem = panelSpecError(ctx.getModel(), controls);
      if (problem) return { ok: false, text: problem };
      const id = args.id ?? mint("panel");
      const panel: ExplorePanel = {
        id,
        title: args.title,
        ...(args.anchorId ? { anchorId: args.anchorId } : {}),
        controls,
        createdBy: "ai",
      };
      useExploreStore.getState().upsertPanel(panel);
      const bulky = controls.length > 6 ? " Fewer than 6 controls is easier to use." : "";
      return { ok: true, text: `Showing “${args.title}”.${bulky}`, data: { panelId: id } };
    },
    summarize: (_args, result) =>
      !result ? "Showing a panel" : result.ok ? "Showing a panel" : "Couldn't show the panel",
  },
  {
    name: "explore_update_panel",
    namespace: "explore",
    title: "Update a panel",
    description:
      "Change an open panel's title, controls, or the values the person sees. Example: id of the width panel, values one entry for the width control set to 900. Does not change the house by itself.",
    schema: z.object({
      id: z.string().min(1),
      title: z.string().min(1).optional(),
      anchorId: z.string().nullable().optional(),
      controls: z.array(controlSchema).min(1).optional(),
      values: z
        .array(z.object({ id: z.string().min(1), value: z.union([z.string(), z.number(), z.boolean()]) }))
        .optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      const current = useExploreStore.getState().panels.find((panel) => panel.id === args.id);
      if (!current) return { ok: false, text: "That panel is not open." };
      const controls = (args.controls as PanelControl[] | undefined) ?? current.controls;
      const problem = panelSpecError(ctx.getModel(), controls);
      if (problem) return { ok: false, text: problem };
      for (const entry of args.values ?? []) {
        const control = controls.find((item) => item.id === entry.id);
        if (!control || control.type === "note" || control.type === "button") {
          return { ok: false, text: "That control cannot take a value." };
        }
        const valueProblem = panelValueError(control, entry.value);
        if (valueProblem) return { ok: false, text: valueProblem };
        if (control.bind.kind === "commands") {
          const failed = dryRunCommands(ctx.getModel(), commandsFor(control.bind.commands, entry.value));
          if (failed) return { ok: false, text: failed };
        }
      }
      const anchorId = args.anchorId === null ? undefined : (args.anchorId ?? current.anchorId);
      const next: ExplorePanel = {
        id: current.id,
        title: args.title ?? current.title,
        controls,
        createdBy: current.createdBy,
        ...(anchorId ? { anchorId } : {}),
      };
      useExploreStore.getState().upsertPanel(next);
      for (const entry of args.values ?? []) {
        useExploreStore.getState().setPanelValue(next.id, entry.id, entry.value);
      }
      return { ok: true, text: `Updated “${next.title}”.` };
    },
    summarize: () => "Updated a panel",
  },
  {
    name: "explore_close_panel",
    namespace: "explore",
    title: "Close a panel",
    description: "Close one panel in the walkthrough. Example: id of the colour panel you opened. Does not change the house.",
    schema: z.object({ id: z.string().min(1) }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      const open = useExploreStore.getState().panels.some((panel) => panel.id === args.id);
      if (!open) return { ok: false, text: "That panel is not open." };
      useExploreStore.getState().removePanel(args.id);
      return { ok: true, text: "Closed the panel." };
    },
    summarize: () => "Closed a panel",
  },
  {
    name: "explore_set_scene",
    namespace: "explore",
    title: "Light and quality",
    description:
      "Change the walkthrough's light and quality, not the house. timeOfDay is hours from 0 to 24 (15.5 is mid-afternoon). exposure is stops from -3 to 3. quality is smooth or beautiful. Example: timeOfDay 7 to show morning light.",
    schema: z.object({
      timeOfDay: z.number().min(0).max(24).optional(),
      exposure: z.number().min(-3).max(3).optional(),
      // An older conversation may still ask for "cinematic", which is "beautiful" now.
      quality: z.preprocess((value) => readExploreQuality(value) ?? value, z.enum(["smooth", "beautiful"])).optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const blocked = studio(ctx);
      if (blocked) return blocked;
      if (args.timeOfDay === undefined && args.exposure === undefined && args.quality === undefined) {
        return { ok: false, text: "Say what to change: time of day, exposure, or quality." };
      }
      const store = useExploreStore.getState();
      if (args.timeOfDay !== undefined) store.setTimeOfDay(args.timeOfDay);
      if (args.exposure !== undefined) store.setExposure(args.exposure);
      if (args.quality) store.setQuality(args.quality);
      return { ok: true, text: "Updated the light in the walkthrough." };
    },
    summarize: () => "Updated the light",
  },
];
