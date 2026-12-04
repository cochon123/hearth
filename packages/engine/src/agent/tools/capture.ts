import { z } from "zod";
import type { ToolResult } from "@/agent/tools/result";
import type { HearthToolDef, ToolContext } from "./types";
import { VIEW_HELD_STEP, viewHeld, wasViewHeld } from "./view-held";

/** Downscaled picture kept in the chat timeline. JPEG keeps multi-shot threads small. */
export interface ViewScreenshot {
  kind: "screenshot";
  /** data URL (`data:image/jpeg;base64,…`) rendered inline in chat. */
  image: string;
  mime: "image/jpeg";
  /** Human label, e.g. "Plan picture". Never coding vocabulary. */
  name: string;
  view: "plan" | "three" | "explore";
  width: number;
  height: number;
  label: string;
  /** The design partner asked to look at this picture itself, not only to show it. */
  seenByAgent?: boolean;
}

export function isViewScreenshot(data: unknown): data is ViewScreenshot {
  if (!data || typeof data !== "object") return false;
  const shot = data as Partial<ViewScreenshot>;
  return (
    shot.kind === "screenshot" &&
    typeof shot.image === "string" &&
    shot.image.startsWith("data:image/") &&
    (shot.view === "plan" || shot.view === "three" || shot.view === "explore")
  );
}

/** Every picture carried by a tool result, in chat order. */
export function screenshotsFromResult(result?: ToolResult): ViewScreenshot[] {
  const data = result?.data;
  if (!data || typeof data !== "object") return [];
  if (isViewScreenshot(data)) return [data];
  const out: ViewScreenshot[] = [];
  const record = data as Record<string, unknown>;
  if (isViewScreenshot(record.screenshot)) out.push(record.screenshot);
  if (Array.isArray(record.screenshots)) {
    for (const item of record.screenshots) {
      if (isViewScreenshot(item)) out.push(item);
    }
  }
  return out;
}

/** Pictures the design partner looks at itself, as image data URLs, in chat order. */
export function picturesForModel(result: ToolResult): string[] {
  return screenshotsFromResult(result).filter((shot) => shot.seenByAgent).map((shot) => shot.image);
}

const SANITIZE_DEPTH = 5;

function containsScreenshot(data: unknown): boolean {
  if (isViewScreenshot(data)) return true;
  if (Array.isArray(data)) return data.some(containsScreenshot);
  if (data && typeof data === "object") return Object.values(data).some(containsScreenshot);
  return false;
}

/**
 * Pictures stay in the chat timeline; the design partner only needs to know
 * one exists. A raw data URL in model-facing tool output would flood the
 * context, so image bytes are replaced with a short marker before the result
 * leaves the studio (app-server and MCP paths).
 */
export function sanitizeToolDataForModel(data: unknown, depth = 0): unknown {
  if (isViewScreenshot(data)) {
    return {
      kind: data.kind,
      mime: data.mime,
      name: data.name,
      view: data.view,
      width: data.width,
      height: data.height,
      label: data.label,
      image: "[picture kept in chat]",
    };
  }
  if (!data || typeof data !== "object") return data;
  if (depth >= SANITIZE_DEPTH) {
    // Past the walk budget a nested picture must still never reach the model.
    return containsScreenshot(data) ? "[picture kept in chat]" : data;
  }
  if (Array.isArray(data)) return data.map((item) => sanitizeToolDataForModel(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = sanitizeToolDataForModel(value, depth + 1);
  }
  return out;
}

export function toolResultTextForModel(result: ToolResult): string {
  const extra = JSON.stringify({
    effect: result.effect ?? null,
    issues: result.issues ?? null,
    // Pictures stay in the chat timeline; the model only needs the marker.
    data: sanitizeToolDataForModel(result.data) ?? null,
  });
  return `${result.text}\n${extra}`;
}

/** Orbit pose for the 3D camera. Angles are degrees. */
export interface ThreeCameraPose {
  /** Circles the house: 0 faces the front, 90 the side. */
  azimuthDeg: number;
  /** 0 looks straight down, 90 looks level with the horizon. */
  polarDeg: number;
  /** Metres from the target. Defaults to a framing fit of the target. */
  distanceM?: number;
  targetIds?: string[];
  levelId?: string;
  all?: boolean;
}

export const THREE_ANGLE_PRESETS = {
  iso: { azimuthDeg: 45, polarDeg: 58 },
  front: { azimuthDeg: 0, polarDeg: 88 },
  side: { azimuthDeg: 90, polarDeg: 88 },
  top: { azimuthDeg: 20, polarDeg: 4 },
} as const satisfies Record<string, Pick<ThreeCameraPose, "azimuthDeg" | "polarDeg">>;

type ThreeAngleName = keyof typeof THREE_ANGLE_PRESETS;

interface PoseTarget {
  targetIds?: string[];
  levelId?: string;
  all?: boolean;
}

/** One rule for "what is the camera about": explicit items, else a storey, else the house. */
export function resolvePoseTarget(input: {
  targetIds?: string[];
  levelId?: string;
  all?: boolean;
}): PoseTarget {
  if (input.targetIds?.length) return { targetIds: input.targetIds };
  if (input.levelId) return { levelId: input.levelId };
  if (input.all === false) return {};
  return { all: true };
}

/** Camera position on a sphere around the target (three.js convention: +y up). */
export function threeCameraPosition(
  target: readonly [number, number, number],
  azimuthDeg: number,
  polarDeg: number,
  distanceM: number,
): [number, number, number] {
  const azimuth = (azimuthDeg * Math.PI) / 180;
  const polar = Math.min(Math.PI, Math.max(0, (polarDeg * Math.PI) / 180));
  const distance = Math.max(0.1, distanceM);
  return [
    target[0] + distance * Math.sin(polar) * Math.sin(azimuth),
    target[1] + distance * Math.cos(polar),
    target[2] + distance * Math.sin(polar) * Math.cos(azimuth),
  ];
}

const NO_PICTURE_TEXT = "Pictures need the studio open, so nothing was captured.";
const PICTURES_WITHOUT_MOVING = "explore_take_pictures takes lifelike pictures without moving their view, and editor_capture_view pictures what they see.";

interface FrameArgs {
  ids?: string[];
  levelId?: string;
  all?: boolean;
}

function resolveFrame(
  ctx: ToolContext,
  args: FrameArgs,
): { ids?: string[]; focus: string[] | { levelId: string } | { all: boolean }; levelId?: string } | { error: string } {
  if (args.ids?.length) return { ids: args.ids, focus: args.ids };
  if (args.levelId) {
    const level = ctx.getModel().levels.find((l) => l.id === args.levelId);
    if (!level) return { error: "That storey is not on the current plan." };
    return { focus: { levelId: args.levelId }, levelId: args.levelId };
  }
  return { focus: { all: true } };
}

const frameSchema = z.object({
  ids: z.array(z.string()).optional(),
  levelId: z.string().optional(),
  all: z.boolean().optional(),
});

async function captureFramed(
  ctx: ToolContext,
  args: FrameArgs,
  view: "plan" | "three",
  pose: ThreeCameraPose | null,
  okText: string,
): Promise<ToolResult> {
  if (!ctx.supportsCapture()) return { ok: false, text: ctx.captureRefusal?.() ?? NO_PICTURE_TEXT };
  const framed = resolveFrame(ctx, args);
  if ("error" in framed) return { ok: false, text: framed.error };
  const held = viewHeld(ctx, PICTURES_WITHOUT_MOVING);
  if (held) return held;
  // Framing the viewport is not enough: the plan paints the active storey,
  // so a picture framed on another storey must switch to it first.
  if (framed.levelId) ctx.setLevel(framed.levelId);
  ctx.setView(view);
  ctx.focus(framed.focus);
  if (pose) ctx.placeThreeCamera(pose);
  await ctx.settleView?.(view);
  const shot = await ctx.captureView(view);
  if (!shot) return { ok: false, text: "The picture did not come out. Try again." };
  return {
    ok: true,
    text: okText,
    data: { screenshot: shot },
    effect: {
      focusIds: args.ids,
      levelId: framed.levelId,
      view,
    },
  };
}

const REVIEW_LAYER_WORDS: Record<string, string> = {
  architecture: "floor",
  furnishings: "furniture",
  structure: "structure",
  plumbing: "plumbing",
  electrical: "electrical",
  hvac: "heating and cooling",
};

export const captureTools: HearthToolDef[] = [
  {
    name: "editor_review_plan",
    namespace: "editor",
    title: "Independent review",
    description: "Independent review by a separate agent. It looks only at plan pictures of one layer on every storey that holds it, drawn over architecture, and never sees the house data or your reasoning. Use this whenever the person asks for an independent review, a second opinion, a fresh pair of eyes, or a sub-agent review; your own sub-agents or helpers cannot see the house. Worth calling on a new house or a large redesign after finishing architecture and after finishing each other layer. Skip it for small edits. The person does not see these pictures.",
    schema: z.object({ systemId: z.enum(["architecture", "furnishings", "structure", "plumbing", "electrical", "hvac"]) }),
    mutates: false,
    async run(ctx, args) {
      if (!ctx.reviewVisual) return { ok: false, text: "The picture review is unavailable here." };
      return ctx.reviewVisual(args.systemId);
    },
    summarize: (args, result) => {
      const plan = `${REVIEW_LAYER_WORDS[args.systemId] ?? "floor"} plan`;
      if (!result) return `Getting an independent review of the ${plan}`;
      return result.ok ? `Independent review of the ${plan}` : `Couldn't get an independent review of the ${plan}`;
    },
  },
  {
    name: "editor_capture_plan",
    namespace: "editor",
    title: "Plan picture",
    description:
      "Take a picture of the 2D plan, framed on items, a storey, or the whole house. The person sees the picture in chat.",
    schema: frameSchema,
    mutates: false,
    run(ctx, args) {
      return captureFramed(ctx, args, "plan", null, "Saved a picture of the plan.");
    },
    summarize: (_args, result) =>
      !result ? "Taking a picture of the plan" : result.ok ? "Saved a picture of the plan" : wasViewHeld(result) ? VIEW_HELD_STEP : "Couldn't take the picture",
  },
  {
    name: "editor_capture_three",
    namespace: "editor",
    title: "3D picture",
    description:
      "Take a picture of the 3D view from an angle (iso, front, side, top), framed on items, a storey, or the whole house. orbitDeg overrides the angle's circling position. The person sees the picture in chat.",
    schema: frameSchema.extend({
      angle: z.enum(["iso", "front", "side", "top"]).optional(),
      orbitDeg: z.number().min(0).max(360).optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const angle = (args.angle ?? "iso") as ThreeAngleName;
      const preset = THREE_ANGLE_PRESETS[angle] ?? THREE_ANGLE_PRESETS.iso;
      const target = resolvePoseTarget({ targetIds: args.ids, levelId: args.levelId, all: args.all });
      return captureFramed(
        ctx,
        args,
        "three",
        {
          azimuthDeg: args.orbitDeg ?? preset.azimuthDeg,
          polarDeg: preset.polarDeg,
          ...target,
        },
        "Saved a picture of the 3D view.",
      );
    },
    summarize: (_args, result) =>
      !result ? "Taking a picture of the 3D view" : result.ok ? "Saved a picture of the 3D view" : wasViewHeld(result) ? VIEW_HELD_STEP : "Couldn't take the picture",
  },
  {
    name: "editor_capture_view",
    namespace: "editor",
    title: "View picture",
    description:
      "Take a picture of exactly what is on screen right now, without moving the view. The person sees the picture in chat.",
    schema: z.object({}),
    mutates: false,
    async run(ctx) {
      if (!ctx.supportsCapture()) return { ok: false, text: ctx.captureRefusal?.() ?? NO_PICTURE_TEXT };
      if (ctx.activeView?.() === "explore") {
        const shot = await ctx.captureView("explore");
        if (!shot) {
          return { ok: false, text: "The picture did not come out. The walkthrough may still be opening." };
        }
        return {
          ok: true,
          text: "Saved a picture of the walkthrough.",
          data: { screenshot: shot },
          effect: { view: "explore" },
        };
      }
      const shot = await ctx.captureView("active");
      if (!shot) return { ok: false, text: "The picture did not come out. Try again." };
      return {
        ok: true,
        text: "Saved a picture of the current view.",
        data: { screenshot: shot },
        effect: { view: shot.view },
      };
    },
    summarize: (_args, result) => {
      if (!result) return "Taking a picture of the current view";
      if (!result.ok) return "Couldn't take the picture";
      return result.effect?.view === "explore" ? "Saved a picture of the walkthrough" : "Saved a picture of the current view";
    },
  },
  {
    name: "editor_place_three_camera",
    namespace: "editor",
    title: "Move 3D view",
    description:
      "Move the 3D camera to an orbit angle around items, a storey, or the whole house. azimuthDeg circles the house (0 faces the front, 90 the side); polarDeg sets how high the view looks from (0 looks straight down, 90 looks level).",
    schema: z.object({
      azimuthDeg: z.number().min(0).max(360),
      polarDeg: z.number().min(0).max(180),
      distanceM: z.number().positive().max(3000).optional(),
      targetIds: z.array(z.string()).optional(),
      levelId: z.string().optional(),
      all: z.boolean().optional(),
    }),
    mutates: false,
    run(ctx, args) {
      if (args.levelId && !ctx.getModel().levels.some((l) => l.id === args.levelId)) {
        return { ok: false, text: "That storey is not on the current plan." };
      }
      const held = viewHeld(ctx);
      if (held) return held;
      if (args.levelId) ctx.setLevel(args.levelId);
      ctx.setView("three");
      if (args.targetIds?.length) ctx.focus(args.targetIds);
      else if (args.levelId) ctx.focus({ levelId: args.levelId });
      else ctx.focus({ all: true });
      ctx.placeThreeCamera({
        azimuthDeg: args.azimuthDeg,
        polarDeg: args.polarDeg,
        distanceM: args.distanceM,
        ...resolvePoseTarget({ targetIds: args.targetIds, levelId: args.levelId, all: args.all }),
      });
      return {
        ok: true,
        text: "Moved the 3D view.",
        effect: { focusIds: args.targetIds, levelId: args.levelId, view: "three" as const },
      };
    },
    summarize: (_args, result) => (wasViewHeld(result) ? VIEW_HELD_STEP : "Moved the 3D view"),
  },
];
