/**
 * Why a transaction is rejected, and what it did when accepted: DRAFT contract. Codes and numbers only; the UI owns the sentences.
 * A reason says which operation (by position) and which entity (`collection/id`), with the numbers needed to act on it.
 */

export const REASON_CODES = [
  // the transaction itself
  "tx.malformed",
  "tx.id-in-use",
  "tx.id-grammar",
  // references
  "ref.missing",
  "ref.exists",
  "ref.wrong-storey",
  "ref.retired",
  // the wall graph
  "wall.degenerate",
  "wall.too-short",
  "wall.duplicate",
  "wall.crosses",
  "wall.overlaps",
  "wall.node-on-wall",
  "wall.near-miss",
  "wall.has-openings",
  "wall.thickness",
  "wall.type-unchanged",
  "space.handle-missing",
  "space.clear-outline",
  "node.coincident",
  "node.in-use",
  "storey.in-use",
  "space.void-span",
  "void.span-order",
  "void.footprint-misaligned",
  "role.height",
  // openings
  "opening.outside-wall",
  "opening.too-narrow",
  "opening.overlap",
  "opening.host-role",
  "opening.height",
  "opening.lintel-size",
  "opening.unchanged",
  "opening.straddles-split",
  // storeys, stairs, roofs
  "storey.height",
  "stair.order",
  "stair.space-storey",
  "stair.space-use",
  "stair.footprint-misaligned",
  "roof.space",
  "roof.shared-space",
  "wall.height",
  "roof.pitch",
  "roof.overhang",
  // services
  "fixture.outside-space",
  "stack.order",
  "stack.in-use",
  "stack.unchanged",
  "run.port-type",
  "run.same-owner",
  "run.end-kind",
  "run.cycle",
  "run.no-storey",
  "run.in-use",
  "fixture.unchanged",
  "name.unchanged",
  "run.outside-stack",
  // structure (v1.4)
  "post.size",
  "post.order",
  "post.reach",
  "post.outside-storey",
  "post.unchanged",
  "beam.size",
  "beam.too-short",
  "beam.unchanged",
  "beam.end-unsupported",
  "beam.support-off",
  "beam.support-role",
  "beam.support-duplicate",
  "beam.cycle",
  "support.in-use",
  // finishes and furniture (v1.5)
  "finish.surface",
  "finish.height",
  "finish.unchanged",
  "furnishing.size",
  "furnishing.unchanged",
  "furnishing.outside-space",
  // services, the rest (v1.6)
  "fitting.size",
  "fitting.unchanged",
  "fitting.self-control",
  "line.path",
  "line.size",
  "circuit.panel",
  "circuit.unchanged",
  "zone.unchanged",
  "house.unchanged",
  "house.setback",
  "house.layer",
  // spaces
  "space.unattached",
  "space.shared-face",
  "space.sliver",
  // history
  "undo.conflict",
  "undo.nothing",
] as const;
// Merge stops (branch.ts) and file faults (file.ts) have their own closed code lists, in those files.
export type ReasonCode = (typeof REASON_CODES)[number];

export interface Reason {
  code: ReasonCode;
  /** Position of the operation in the transaction; null when the fault is in the result, not in one operation. */
  op: number | null;
  /** The entity concerned, `collection/id`. */
  at: string | null;
  params: Record<string, string | number>;
}

export const EFFECT_CODES = [
  "catalogue.unknown",
  "node.snapped",
  "node.created",
  "node.removed",
  "wall.split",
  "wall.healed",
  "space.created",
  "space.reshaped",
  "roof.followed",
  "roof.ended",
  "space.split",
  "space.joined",
  "space.retired",
  "opening.moved",
  "beam.support-followed",
  "zone.followed",
  "zone.ended",
] as const;
export type EffectCode = (typeof EFFECT_CODES)[number];

/** Something the engine did beyond the letter of the operations. Never silent: it is in the accepted result. */
export interface Effect {
  code: EffectCode;
  op: number | null;
  at: string | null;
  params: Record<string, string | number>;
}

export const reason = (code: ReasonCode, op: number | null, at: string | null, params: Reason["params"] = {}): Reason => ({ code, op, at, params });
export const effect = (code: EffectCode, op: number | null, at: string | null, params: Effect["params"] = {}): Effect => ({ code, op, at, params });
