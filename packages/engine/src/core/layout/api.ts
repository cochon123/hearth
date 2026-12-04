import { z } from "zod";
import type { HouseElement } from "../model/elements";
import type {
  LayoutContext,
  Occurrence,
  Placement,
  PlacementMember,
} from "./types";
import { MAX_LAYOUT_OCCURRENCES } from "./types";

export const skip = Object.freeze({ __hearthSkip: true as const });

export function isSkip(value: unknown): boolean {
  return value === skip || (typeof value === "object" && value !== null && (value as { __hearthSkip?: unknown }).__hearthSkip === true);
}

export function stackAbove(ctx: LayoutContext, opts: { count: number; heightMm?: number }): Occurrence[] {
  const count = Math.max(0, Math.floor(opts.count));
  const heightMm = opts.heightMm ?? ctx.stack?.heightMm;
  return Array.from({ length: count }, (_, index) => ({
    index,
    create: { placement: "above" as const, heightMm },
    dxMm: 0,
    dyMm: 0,
    rotationDeg: 0,
  }));
}

export function stackBelow(ctx: LayoutContext, opts: { count: number; heightMm?: number }): Occurrence[] {
  const count = Math.max(0, Math.floor(opts.count));
  const heightMm = opts.heightMm ?? ctx.stack?.heightMm;
  return Array.from({ length: count }, (_, index) => ({
    index,
    create: { placement: "below" as const, heightMm },
    dxMm: 0,
    dyMm: 0,
    rotationDeg: 0,
  }));
}

export function ontoLevels(_ctx: LayoutContext, levelIds: readonly string[]): Occurrence[] {
  return levelIds.map((levelId, index) => ({
    index,
    levelId,
    dxMm: 0,
    dyMm: 0,
    rotationDeg: 0,
  }));
}

export function rotate(occ: Occurrence, rotationDeg: number): Occurrence {
  return { ...occ, rotationDeg: (occ.rotationDeg ?? 0) + rotationDeg };
}

export function mirrorX(occ: Occurrence, atMm?: number): Occurrence {
  return { ...occ, mirror: { axis: "x", atMm } };
}

export function bboxOf(ctx: LayoutContext): { minX: number; minY: number; maxX: number; maxY: number; cx: number; cy: number } {
  const { minX, minY, maxX, maxY } = ctx.bounds;
  return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

export type PlaceMapper = (el: HouseElement, occ: Occurrence) => unknown;

export const FORBIDDEN_LAYOUT_PATCH_FIELDS = new Set([
  "id",
  "kind",
  "systemId",
  "levelId",
  "wallId",
  "hostId",
  "fromId",
  "toId",
  "circuitId",
  "panelId",
  "roomId",
  "roomIds",
  "zoneId",
  "equipmentId",
  "controlledByIds",
  "servesLevelIds",
  "a",
  "b",
  "polygon",
  "points",
  "position",
]);

function extractPatch(source: HouseElement, returned: unknown): Record<string, unknown> | undefined {
  if (!returned || typeof returned !== "object" || isSkip(returned)) return undefined;
  const rec = returned as Record<string, unknown>;
  const src = source as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_LAYOUT_PATCH_FIELDS.has(key)) continue;
    if (JSON.stringify(rec[key]) !== JSON.stringify(src[key])) patch[key] = rec[key];
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

export function place(ctx: LayoutContext, occs: Occurrence[], mapper?: PlaceMapper): Placement {
  const members: PlacementMember[] = [];
  for (const occ of occs) {
    for (const member of ctx.members) {
      const el = ctx.get(member.id);
      if (!el) continue;
      const returned = mapper ? mapper(el, occ) : el;
      if (isSkip(returned)) {
        members.push({ sourceId: member.id, occIndex: occ.index, skip: true });
        continue;
      }
      members.push({
        sourceId: member.id,
        occIndex: occ.index,
        patch: extractPatch(el, returned),
      });
    }
  }
  return { occurrences: occs, members, allowOccupied: ctx.allowOccupied };
}

export const hearthLayoutApi = {
  stackAbove,
  stackBelow,
  ontoLevels,
  rotate,
  mirrorX,
  bboxOf,
  place,
  skip,
};

export const OccurrenceSchema = z.object({
  index: z.number().int().nonnegative().optional(),
  levelId: z.string().optional(),
  create: z
    .object({
      placement: z.enum(["above", "below"]),
      heightMm: z.number().positive().optional(),
      name: z.string().optional(),
    })
    .optional(),
  dxMm: z.number().optional(),
  dyMm: z.number().optional(),
  rotationDeg: z.number().optional(),
  mirror: z
    .object({
      axis: z.enum(["x", "y"]),
      atMm: z.number().optional(),
    })
    .optional(),
});

export const PlacementSchema = z.object({
  occurrences: z
    .array(OccurrenceSchema)
    .min(1)
    .max(MAX_LAYOUT_OCCURRENCES)
    .transform((occs) => occs.map((occ, index) => ({ ...occ, index: occ.index ?? index }))),
  members: z.array(
    z.object({
      sourceId: z.string().min(1),
      occIndex: z.number().int().nonnegative(),
      skip: z.boolean().optional(),
      patch: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  allowOccupied: z.boolean().optional(),
});

export const LAYOUT_API_DTS = `declare module "hearth/layout" {
  export interface LayoutMember {
    id: string;
    kind: string;
    name?: string;
    levelId: string;
  }
  export interface LayoutContext {
    members: LayoutMember[];
    levels: { id: string; name: string; elevationMm: number; heightMm: number; order: number }[];
    source: { kind: string; levelId?: string };
    bounds: { minX: number; minY: number; maxX: number; maxY: number };
    stack?: { count: number; heightMm?: number };
    targetLevelIds?: string[];
    allowOccupied: boolean;
    get(id: string): { id: string; kind: string; name?: string; [key: string]: unknown } | undefined;
  }
  export interface Occurrence {
    index: number;
    levelId?: string;
    create?: { placement: "above" | "below"; heightMm?: number; name?: string };
    dxMm?: number;
    dyMm?: number;
    rotationDeg?: number;
    mirror?: { axis: "x" | "y"; atMm?: number };
  }
  export interface Placement {
    occurrences: Occurrence[];
    members: { sourceId: string; occIndex: number; skip?: boolean; patch?: Record<string, unknown> }[];
    allowOccupied?: boolean;
  }
  export const skip: { readonly __hearthSkip: true };
  export function stackAbove(ctx: LayoutContext, opts: { count: number; heightMm?: number }): Occurrence[];
  export function stackBelow(ctx: LayoutContext, opts: { count: number; heightMm?: number }): Occurrence[];
  export function ontoLevels(ctx: LayoutContext, levelIds: readonly string[]): Occurrence[];
  export function rotate(occ: Occurrence, rotationDeg: number): Occurrence;
  export function mirrorX(occ: Occurrence, atMm?: number): Occurrence;
  export function bboxOf(ctx: LayoutContext): { minX: number; minY: number; maxX: number; maxY: number; cx: number; cy: number };
  export function place(
    ctx: LayoutContext,
    occs: Occurrence[],
    mapper?: (el: { id: string; kind: string; name?: string; [key: string]: unknown }, occ: Occurrence) => unknown,
  ): Placement;
}
`;

export const DEFAULT_LAYOUT_MODULE = `
import { stackAbove, ontoLevels, place, skip } from "hearth/layout";
import type { LayoutContext, Placement } from "hearth/layout";

export default function (ctx: LayoutContext): Placement {
  const targets = ctx.targetLevelIds;
  const occs = targets && targets.length > 0
    ? ontoLevels(ctx, targets)
    : stackAbove(ctx, { count: (ctx.stack && ctx.stack.count) || 1, heightMm: ctx.stack && ctx.stack.heightMm });
  return place(ctx, occs, (el) => {
    if (el.kind === "roof") return skip;
    if (el.kind === "electrical.panel") return skip;
    return el;
  });
}
`.trim();
