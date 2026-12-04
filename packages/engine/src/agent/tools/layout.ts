import { z } from "zod";
import { LAYOUT_API_DTS, layoutPlaceText, planLayout, resolveLayout } from "@/core/layout";
import type { HearthToolDef } from "./types";
import { runMutatingDrawn } from "./mutate";

const SourceSchema = z.object({
  kind: z.enum(["level", "rooms", "elements", "selection"]).optional(),
  levelId: z.string().optional(),
  roomIds: z.array(z.string()).optional(),
  elementIds: z.array(z.string()).optional(),
});

function fallback(ctx: { selection: () => string[]; activeLevelId: () => string }) {
  return { selection: ctx.selection(), activeLevelId: ctx.activeLevelId() };
}

function resolveText(count: number, kind: string): string {
  if (kind === "level") return `Resolved a typical layout · ${count} pieces on this storey`;
  if (kind === "rooms") return `Resolved a typical layout · ${count} pieces in the named rooms`;
  return `Resolved a typical layout · ${count} pieces`;
}

export const layoutTools: HearthToolDef[] = [
  {
    name: "layout_resolve",
    namespace: "layout",
    title: "Resolve layout",
    description:
      "Resolve which pieces belong to a layout from a storey, named rooms, ids, or the current selection. Selects them. Does not change the house. Call this before layout_place when the set is not obvious.",
    schema: z.object({
      source: SourceSchema.optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const result = resolveLayout(ctx.getModel(), args.source ?? {}, fallback(ctx));
      if (!result.ok) return { ok: false, text: result.error };
      const ids = result.layout.memberIds;
      ctx.select(ids);
      ctx.highlight(ids, "attention");
      const byKind: Record<string, number> = {};
      for (const member of result.layout.members) {
        byKind[member.kind] = (byKind[member.kind] ?? 0) + 1;
      }
      return {
        ok: true,
        text: resolveText(ids.length, result.layout.source.kind),
        data: {
          count: ids.length,
          byKind,
          bounds: result.layout.bounds,
          source: result.layout.source,
        },
        effect: { addedIds: [], changedIds: [], removedIds: [], selectedIds: ids },
      };
    },
    summarize: (_args, result) => result?.text || "Resolved a typical layout",
  },
  {
    name: "layout_place",
    namespace: "layout",
    title: "Place layout",
    description:
      "Place a layout onto new or existing storeys in one step. Pass a TypeScript module that imports stackAbove, ontoLevels, rotate, place, skip from hearth/layout and export default (ctx) => Placement. Speak in source ids and poses — do not mint ids or host fields. Omit module to stack the layout and skip roof and the main panel. Optional stack.count or ontoLevelIds. Do not redraw the same rooms wall by wall or use house_batch for this.",
    schema: z.object({
      source: SourceSchema.optional(),
      module: z.string().optional(),
      stack: z
        .object({
          count: z.number().int().positive().max(20),
          heightMm: z.number().positive().optional(),
        })
        .optional(),
      ontoLevelIds: z.array(z.string()).optional(),
      allowOccupied: z.boolean().optional(),
    }),
    mutates: true,
    async run(ctx, args) {
      const planned = planLayout(
        ctx.getModel(),
        {
          source: args.source,
          module: args.module?.trim() || undefined,
          stack: args.stack,
          ontoLevelIds: args.ontoLevelIds,
          allowOccupied: args.allowOccupied,
        },
        fallback(ctx),
      );
      if (planned.selectIds.length > 0) {
        ctx.select(planned.selectIds);
        ctx.highlight(planned.selectIds, "attention");
      }
      if (!planned.ok) return { ok: false, text: planned.error };
      if (planned.facts.createdLevels.length > 0) ctx.setShowAllLevels(true);
      const text = layoutPlaceText(planned.facts);
      const result = await runMutatingDrawn(ctx, planned.commands, "Place layout", text);
      return {
        ...result,
        data: {
          createdLevels: planned.facts.createdLevels,
          occurrenceCount: planned.facts.occurrenceCount,
          copied: planned.facts.copied,
          skipped: planned.facts.skipped,
          notes: planned.facts.notes,
        },
      };
    },
    summarize: (_args, result) => result?.text || "Placed the typical layout",
  },
  {
    name: "layout_api",
    namespace: "layout",
    title: "Layout helpers",
    description:
      "Return the hearth/layout TypeScript declarations. Call when you need a refresher on stackAbove, rotate, place, and skip. Does not change the house.",
    schema: z.object({}),
    mutates: false,
    run() {
      return {
        ok: true,
        text: "Layout helpers: stack above, onto levels, rotate, place, and skip.",
        data: { api: LAYOUT_API_DTS },
      };
    },
    summarize: () => "Looked up layout helpers",
  },
];
