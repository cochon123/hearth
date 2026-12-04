import { z } from "zod";
import type { HearthToolDef } from "./types";
import { VIEW_HELD_STEP, viewHeld, wasViewHeld } from "./view-held";

function viewSwitchText(view: "plan" | "three" | "split" | "explore"): string {
  if (view === "three") return "Switched to 3D view";
  if (view === "split") return "Switched to split view";
  if (view === "explore") return "Walking through the house";
  return "Switched to plan view";
}

export const editorTools: HearthToolDef[] = [
  {
    name: "editor_select",
    namespace: "editor",
    title: "Select",
    description: "Select elements on the canvas so the user can see what you are talking about.",
    schema: z.object({
      ids: z.array(z.string()).min(1),
      reason: z.string().optional(),
    }),
    mutates: false,
    run(ctx, args) {
      ctx.select(args.ids);
      ctx.highlight(args.ids, "pulse");
      const n = args.ids.length;
      return {
        ok: true,
        text: n === 1 ? "Looking at 1 item" : `Looking at ${n} items`,
        effect: { selectedIds: args.ids },
      };
    },
    summarize: (_args, result) => result?.text || "Looking at the plan",
  },
  {
    name: "editor_highlight",
    namespace: "editor",
    title: "Highlight",
    description: "Pulse or hold attention on elements without changing selection permanently.",
    schema: z.object({
      ids: z.array(z.string()).min(1),
      kind: z.enum(["pulse", "attention"]),
    }),
    mutates: false,
    run(ctx, args) {
      ctx.highlight(args.ids, args.kind);
      return {
        ok: true,
        text: args.kind === "attention" ? "Holding attention" : "Highlighted on the plan",
        effect: { selectedIds: args.ids },
      };
    },
    summarize: (args) =>
      args.kind === "attention" ? "Holding attention" : "Highlighted on the plan",
  },
  {
    name: "editor_focus",
    namespace: "editor",
    title: "Focus camera",
    description: "Pan and zoom the canvas to elements, a level, or the whole house.",
    schema: z.object({
      ids: z.array(z.string()).optional(),
      levelId: z.string().optional(),
      all: z.boolean().optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const held = viewHeld(ctx);
      if (held) {
        // Still marked, for when the person looks that way.
        if (args.ids?.length) ctx.highlight(args.ids, "pulse");
        return held;
      }
      if (args.all) ctx.focus({ all: true });
      else if (args.levelId && !args.ids?.length) {
        const level = ctx.getModel().levels.find((l) => l.id === args.levelId);
        if (!level) return { ok: false, text: "That storey is not on the current plan." };
        ctx.focus({ levelId: args.levelId });
      } else ctx.focus(args.ids ?? []);
      return {
        ok: true,
        text: "Showing it on the plan",
        effect: {
          focusIds: args.ids,
          levelId: args.levelId,
        },
      };
    },
    summarize: (_args, result) => (wasViewHeld(result) ? VIEW_HELD_STEP : "Showing it on the plan"),
  },
  {
    name: "editor_set_level",
    namespace: "editor",
    title: "Switch level",
    description: "Switch the active storey.",
    schema: z.object({ levelId: z.string() }),
    mutates: false,
    run(ctx, args) {
      const level = ctx.getModel().levels.find((l) => l.id === args.levelId);
      if (!level) return { ok: false, text: "That storey is not on the current plan." };
      const held = viewHeld(ctx);
      if (held) return held;
      ctx.setLevel(args.levelId);
      return { ok: true, text: `Switched to ${level.name}`, effect: { levelId: args.levelId } };
    },
    summarize: (_args, result) => (wasViewHeld(result) ? VIEW_HELD_STEP : result?.text || "Switched level"),
  },
  {
    name: "editor_set_view",
    namespace: "editor",
    title: "Switch view",
    description:
      "Switch between plan, 3D, split, and explore views. Explore is the walkthrough: a lifelike, textured, first-person visit of the house with finishes, light and furniture. Split is an Architect view; in Simple mode it shows 3D instead.",
    schema: z.object({ view: z.enum(["plan", "three", "split", "explore"]) }),
    mutates: false,
    run(ctx, args) {
      const held = viewHeld(ctx);
      if (held) return held;
      ctx.setView(args.view);
      return { ok: true, text: viewSwitchText(args.view), effect: { view: args.view } };
    },
    summarize: (args, result) => (wasViewHeld(result) ? VIEW_HELD_STEP : viewSwitchText(args.view)),
  },
  {
    name: "editor_set_see_through",
    namespace: "editor",
    title: "See a single floor",
    description:
      "In 3D, pick a floor to show only that storey (lids off, other floors hidden). Pass seeThrough true to isolate the active floor, or false to show the whole house (All).",
    schema: z.object({ seeThrough: z.boolean() }),
    mutates: false,
    run(ctx, args) {
      const held = viewHeld(ctx);
      if (held) return held;
      ctx.setShowAllLevels(!args.seeThrough);
      return {
        ok: true,
        text: args.seeThrough ? "Showing only this floor" : "Showing the whole house",
      };
    },
    summarize: (args, result) =>
      wasViewHeld(result) ? VIEW_HELD_STEP : args.seeThrough ? "Showing only this floor" : "Showing the whole house",
  },
  {
    name: "editor_set_system",
    namespace: "editor",
    title: "Switch system",
    description: "Focus a building system (architecture, furnishings, structure, plumbing, electrical, hvac).",
    schema: z.object({ systemId: z.string() }),
    mutates: false,
    run(ctx, args) {
      const held = viewHeld(ctx);
      if (held) return held;
      ctx.setSystem(args.systemId);
      return {
        ok: true,
        text: `Showing ${args.systemId}`,
        effect: { systemId: args.systemId },
      };
    },
    summarize: (args, result) => (wasViewHeld(result) ? VIEW_HELD_STEP : `Showing ${args.systemId}`),
  },
  {
    name: "editor_clear_selection",
    namespace: "editor",
    title: "Clear selection",
    description: "Clear the current selection.",
    schema: z.object({}),
    mutates: false,
    run(ctx) {
      ctx.select([]);
      return { ok: true, text: "Cleared the selection", effect: { selectedIds: [] } };
    },
    summarize: () => "Cleared the selection",
  },
];
