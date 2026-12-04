import { createId } from "../ids";
import type { Command } from "../commands/types";
import { DEFAULTS } from "../model/defaults";
import type { HouseElement } from "../model/elements";
import { isDoor, isWindow } from "../model/guards";
import { elementsOnLevel } from "../model/queries";
import type { HouseModel, Level } from "../model/types";
import { FORBIDDEN_LAYOUT_PATCH_FIELDS, PlacementSchema, hearthLayoutApi } from "./api";
import { compileLayoutProgram } from "./eval";
import { transformElement } from "./geometry";
import { remapElement, remapFailed } from "./remap";
import { resolveLayout, type ResolveFallback } from "./resolve";
import { addLayoutTag, layoutTag } from "./tags";
import type {
  LayoutContext,
  LayoutFacts,
  LayoutSourceInput,
  LayoutStackOpts,
  Occurrence,
  Placement,
  PlacementMember,
  ResolvedLayout,
} from "./types";
import { MAX_LAYOUT_ELEMENTS, MAX_LAYOUT_OCCURRENCES } from "./types";

interface PlanLayoutInput {
  source?: LayoutSourceInput;
  module?: string;
  stack?: LayoutStackOpts;
  ontoLevelIds?: string[];
  allowOccupied?: boolean;
}

type PlanLayoutResult =
  | { ok: true; commands: Command[]; facts: LayoutFacts; selectIds: string[]; layout: ResolvedLayout }
  | { ok: false; error: string; selectIds: string[] };

function idPrefix(kind: string): string {
  const cleaned = kind.replace(/[^a-z0-9]+/gi, "_").replace(/^_|_$/g, "");
  return cleaned.slice(0, 18) || "el";
}

function nextLevelNames(model: HouseModel, count: number): string[] {
  const used = new Set(model.levels.map((level) => level.name));
  const nums = model.levels.map((level) => {
    const match = /^(?:Level|Floor)\s+(\d+)$/i.exec(level.name);
    return match ? Number(match[1]) : 0;
  });
  let n = nums.length > 0 ? Math.max(0, ...nums) : 0;
  const names: string[] = [];
  while (names.length < count) {
    n += 1;
    const name = `Level ${n}`;
    if (!used.has(name)) names.push(name);
  }
  return names;
}

function topElevation(model: HouseModel): number {
  let top = 0;
  for (const level of model.levels) {
    top = Math.max(top, level.elevationMm + level.heightMm);
  }
  return top;
}

function bottomElevation(model: HouseModel): number {
  if (model.levels.length === 0) return 0;
  return Math.min(...model.levels.map((level) => level.elevationMm));
}

function sourceHeight(model: HouseModel, layout: ResolvedLayout, fallback?: number): number {
  if (fallback && fallback > 0) return fallback;
  const levelId = layout.source.levelId ?? layout.members[0]?.levelId;
  const level = model.levels.find((item) => item.id === levelId);
  return level?.heightMm ?? DEFAULTS.levelHeightMm;
}

function createLayoutContext(
  model: HouseModel,
  layout: ResolvedLayout,
  input: PlanLayoutInput,
): LayoutContext {
  return {
    members: layout.members,
    levels: model.levels.map((level) => ({
      id: level.id,
      name: level.name,
      elevationMm: level.elevationMm,
      heightMm: level.heightMm,
      order: level.order,
    })),
    source: layout.source,
    bounds: layout.bounds,
    stack: input.stack,
    targetLevelIds: input.ontoLevelIds,
    allowOccupied: input.allowOccupied === true,
    get(id) {
      const el = model.elements[id];
      return el ? (structuredClone(el) as HouseElement) : undefined;
    },
  };
}

function runModule(source: string | undefined, ctx: LayoutContext): Placement {
  const program = compileLayoutProgram(source);
  let raw = program(hearthLayoutApi, ctx);
  if (typeof raw === "function") raw = raw(ctx);
  const parsed = PlacementSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error("The layout program must return a placement.");
  }
  for (const member of parsed.data.members) {
    for (const key of Object.keys(member.patch ?? {})) {
      if (FORBIDDEN_LAYOUT_PATCH_FIELDS.has(key)) {
        throw new Error("The layout program tried to change a protected field.");
      }
    }
  }
  return parsed.data;
}

function occupiedPanelSlots(model: HouseModel): Map<string, Set<number>> {
  const occupied = new Map<string, Set<number>>();
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "electrical.circuit") continue;
    const circuit = el as HouseElement & { panelId?: string; slot?: number; poles?: number };
    if (typeof circuit.panelId !== "string" || typeof circuit.slot !== "number") continue;
    const slots = occupied.get(circuit.panelId) ?? new Set<number>();
    slots.add(circuit.slot);
    if (circuit.poles === 2) slots.add(circuit.slot + 1);
    occupied.set(circuit.panelId, slots);
  }
  return occupied;
}

function nextPanelSlot(occupied: ReadonlySet<number>, spaces: number, poles: number): number | null {
  if (poles === 2) {
    for (let slot = 1; slot < spaces; slot += 2) {
      if (!occupied.has(slot) && !occupied.has(slot + 1)) return slot;
    }
    return null;
  }
  for (let slot = 1; slot <= spaces; slot += 1) {
    if (occupied.has(slot)) continue;
    return slot;
  }
  return null;
}

function skipSetForOcc(members: PlacementMember[], occIndex: number, layout: ResolvedLayout, model: HouseModel): Set<string> {
  const skip = new Set<string>();
  const rows = members.filter((row) => row.occIndex === occIndex);
  for (const row of rows) {
    if (row.skip) skip.add(row.sourceId);
  }
  for (const id of layout.memberIds) {
    if (skip.has(id)) continue;
    const el = model.elements[id];
    if (!el) continue;
    if (!(isDoor(el) || isWindow(el))) continue;
    if (skip.has(el.wallId)) skip.add(id);
  }
  return skip;
}

function patchesForOcc(members: PlacementMember[], occIndex: number): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const row of members) {
    if (row.occIndex !== occIndex || row.skip || !row.patch) continue;
    map.set(row.sourceId, row.patch);
  }
  return map;
}

function originOf(layout: ResolvedLayout): { x: number; y: number } {
  return {
    x: (layout.bounds.minX + layout.bounds.maxX) / 2,
    y: (layout.bounds.minY + layout.bounds.maxY) / 2,
  };
}

function notesFrom(occs: Occurrence[]): string[] {
  const notes: string[] = [];
  const rotated = occs.filter((occ) => (occ.rotationDeg ?? 0) % 360 !== 0);
  if (rotated.length === 0) return notes;
  const odd = occs.length > 1 && occs.every((occ, i) => (i % 2 === 1) === ((occ.rotationDeg ?? 0) % 360 !== 0));
  notes.push(odd ? "odd floors turned around" : "some floors turned");
  return notes;
}

export function planLayout(model: HouseModel, input: PlanLayoutInput, fallback: ResolveFallback): PlanLayoutResult {
  const resolved = resolveLayout(model, input.source ?? {}, fallback);
  if (!resolved.ok) return { ok: false, error: resolved.error, selectIds: [] };
  const layout = resolved.layout;
  const selectIds = layout.memberIds;

  let placement: Placement;
  try {
    placement = runModule(input.module, createLayoutContext(model, layout, input));
  } catch (err) {
    const message = err instanceof Error ? err.message : "That layout program could not run.";
    return { ok: false, error: message, selectIds };
  }

  const occs = placement.occurrences.map((occ, index) => ({ ...occ, index: occ.index ?? index }));
  if (occs.length === 0) return { ok: false, error: "The layout program did not place anything.", selectIds };
  if (occs.length > MAX_LAYOUT_OCCURRENCES) {
    return { ok: false, error: "That is too many floors to place at once.", selectIds };
  }

  const allowOccupied = input.allowOccupied === true || placement.allowOccupied === true;
  const creates = occs.filter((occ) => occ.create && !occ.levelId);
  const names = nextLevelNames(model, creates.length);
  const height = sourceHeight(model, layout, input.stack?.heightMm);
  let nextTop = topElevation(model);
  let nextBottom = bottomElevation(model);
  const maxOrder = model.levels.reduce((max, level) => Math.max(max, level.order), -1);
  const minOrder = model.levels.reduce((min, level) => Math.min(min, level.order), Number.POSITIVE_INFINITY);
  let nextAboveOrder = maxOrder + 1;
  let nextBelowOrder = minOrder - 1;
  const createdLevels: Level[] = [];
  const occLevels: string[] = [];

  let createIndex = 0;
  for (const occ of occs) {
    if (occ.levelId) {
      const existing = model.levels.find((level) => level.id === occ.levelId);
      if (!existing) return { ok: false, error: "I could not find a storey to place onto.", selectIds };
      if (!allowOccupied && elementsOnLevel(model, existing.id).length > 0) {
        return { ok: false, error: `${existing.name} already has rooms. I will not stack over them.`, selectIds };
      }
      occLevels.push(existing.id);
      continue;
    }
    if (!occ.create) {
      return { ok: false, error: "The layout program must say where each copy goes.", selectIds };
    }
    const occHeight = occ.create.heightMm ?? height;
    const name = occ.create.name?.trim() || names[createIndex] || `Level ${createIndex + 1}`;
    const id = createId("lvl");
    let elevationMm: number;
    let order: number;
    if (occ.create.placement === "below") {
      nextBottom -= occHeight;
      elevationMm = nextBottom;
      order = nextBelowOrder;
      nextBelowOrder -= 1;
    } else {
      elevationMm = nextTop;
      nextTop += occHeight;
      order = nextAboveOrder;
      nextAboveOrder += 1;
    }
    createdLevels.push({ id, name, elevationMm, heightMm: occHeight, order });
    occLevels.push(id);
    createIndex += 1;
  }

  const origin = originOf(layout);
  const setId = createId("lyt");
  const added: HouseElement[] = [];
  const sourceUpdates = new Map<string, string[]>();
  const panelSpaces = new Map<string, number>();
  const panelSlots = occupiedPanelSlots(model);
  for (const el of Object.values(model.elements)) {
    if (el.kind !== "electrical.panel") continue;
    const panel = el as HouseElement & { spaces?: number };
    if (typeof panel.spaces === "number") panelSpaces.set(panel.id, panel.spaces);
  }
  let copied = 0;
  let skipped = 0;

  for (let i = 0; i < occs.length; i += 1) {
    const occ = occs[i]!;
    const targetLevelId = occLevels[i]!;
    const skip = skipSetForOcc(placement.members, occ.index, layout, model);
    const patches = patchesForOcc(placement.members, occ.index);
    const idMap = new Map<string, string>();
    const toCopy: string[] = [];
    for (const sourceId of layout.memberIds) {
      if (skip.has(sourceId)) {
        skipped += 1;
        continue;
      }
      toCopy.push(sourceId);
      idMap.set(sourceId, createId(idPrefix(model.elements[sourceId]?.kind ?? "el")));
    }
    for (const sourceId of toCopy) {
      const source = model.elements[sourceId];
      if (source?.kind !== "electrical.panel") continue;
      const spaces = (source as HouseElement & { spaces?: number }).spaces;
      if (typeof spaces !== "number") continue;
      const panelId = idMap.get(sourceId)!;
      panelSpaces.set(panelId, spaces);
      panelSlots.set(panelId, new Set<number>());
    }
    if (copied + toCopy.length > MAX_LAYOUT_ELEMENTS) {
      return { ok: false, error: "That layout is too large to place at once.", selectIds };
    }
    for (const sourceId of toCopy) {
      const source = model.elements[sourceId];
      if (!source) continue;
      const newId = idMap.get(sourceId)!;
      let next = structuredClone(source) as HouseElement;
      next.id = newId;
      next.levelId = targetLevelId;
      next = transformElement(next, occ, origin);
      next = remapElement(next, idMap);
      if (remapFailed(source, next, idMap)) {
        return {
          ok: false,
          error: "A copied piece still points at something that should have moved with the layout.",
          selectIds,
        };
      }
      const patch = patches.get(sourceId);
      if (patch) {
        const rec = next as unknown as Record<string, unknown>;
        for (const [key, value] of Object.entries(patch)) rec[key] = value;
        next = rec as unknown as HouseElement;
      }
      if (remapFailed(source, next, idMap)) {
        return {
          ok: false,
          error: "A copied piece changed a protected reference.",
          selectIds,
        };
      }
      if (next.kind === "electrical.circuit") {
        const circuit = next as HouseElement & { panelId?: string; slot?: number; poles?: number };
        const spaces = typeof circuit.panelId === "string" ? panelSpaces.get(circuit.panelId) : undefined;
        if (typeof circuit.panelId === "string" && typeof circuit.slot === "number" && spaces !== undefined) {
          const occupied = panelSlots.get(circuit.panelId) ?? new Set<number>();
          const poles = circuit.poles === 2 ? 2 : 1;
          const requestedFree =
            !occupied.has(circuit.slot) &&
            (poles === 1 || (circuit.slot < spaces && !occupied.has(circuit.slot + 1)));
          const slot = requestedFree ? circuit.slot : nextPanelSlot(occupied, spaces, poles);
          if (slot === null) {
            return {
              ok: false,
              error: `The electrical panel has ${spaces} spaces and the copied circuits do not fit. Give the panel more spaces first, or skip the copied circuits in the layout program (return skip for electrical.circuit) and circuit each copy afterwards.`,
              selectIds,
            };
          }
          circuit.slot = slot;
          occupied.add(slot);
          if (poles === 2) occupied.add(slot + 1);
          panelSlots.set(circuit.panelId, occupied);
        }
      }
      next.tags = addLayoutTag(next.tags, layoutTag(setId, sourceId, "instance"));
      added.push(next);
      copied += 1;
      sourceUpdates.set(sourceId, addLayoutTag(source.tags, layoutTag(setId, sourceId, "source")));
    }
  }

  if (copied === 0 && createdLevels.length === 0) {
    return { ok: false, error: "The layout program skipped everything.", selectIds };
  }

  const commands: Command[] = [];
  for (const level of createdLevels) {
    commands.push({ type: "level.add", payload: { level } });
  }
  const update = [...sourceUpdates.entries()].map(([id, tags]) => ({ id, patch: { tags } }));
  if (added.length > 0 || update.length > 0) {
    commands.push({ type: "elements.batch", payload: { add: added, update } });
  }

  return {
    ok: true,
    commands,
    selectIds,
    layout,
    facts: {
      setId,
      createdLevels: createdLevels.map((level) => ({ id: level.id, name: level.name })),
      targetLevelIds: occLevels,
      occurrenceCount: occs.length,
      copied,
      skipped,
      notes: notesFrom(occs),
    },
  };
}

export function layoutPlaceText(facts: LayoutFacts): string {
  const n = facts.occurrenceCount;
  const floors = n === 1 ? "1 floor" : `${n} floors`;
  const note = facts.notes[0] ? ` · ${facts.notes[0]}` : "";
  return `Placed the typical layout on ${floors}${note}`;
}
