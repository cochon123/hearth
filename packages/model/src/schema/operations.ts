/**
 * Operations and transactions: DRAFT contract. An operation is a request, never a result; the history stores what each
 * transaction did (its patch), so replaying never depends on the operations being re-run.
 */
import { z } from "zod";
import {
  ID_GRAMMAR,
  BEAM_MATERIALS,
  BeamId,
  DatumId,
  DressingExclusions,
  FixtureId,
  FurnishingId,
  FittingId,
  CircuitId,
  LineId,
  ZoneId,
  System,
  Numbers,
  LineEnd,
  PROTECTIONS,
  Site,
  Envelope,
  Location,
  CatalogueId,
  FixtureKind,
  Intent,
  Len,
  NAMED,
  EngineeringCheck,
  LocalApproval,
  Lintel,
  NodeId,
  OPENING_KINDS,
  OPENING_STYLES,
  OpeningId,
  Permille,
  Point,
  POST_MATERIALS,
  PostId,
  RunEnd,
  Role,
  RoofId,
  RunId,
  SpaceId,
  StackId,
  StairId,
  StoreyId,
  Support,
  TxId,
  Use,
  WallId,
  WallTypeId,
} from "./shapes";

/** A corner named either by id, or by place. A place within `identity.samePoint` of a corner is that corner; a place on a wall splits it. */
/** What a fixture leaves to the house (v1.7): names and values, each a catalogue id. */
export const Traits = z.record(z.string().regex(ID_GRAMMAR, "id"), z.string().regex(ID_GRAMMAR, "id")).refine((o) => Object.keys(o).length <= 8, "at most 8 traits");

export const PointRef = z.union([
  z.strictObject({ node: NodeId }),
  // `as` names the corner if one is made here. It is not a reference, so the two shapes cannot be mistaken for each other.
  z.strictObject({ at: Point, as: NodeId.optional() }),
]);
export type PointRef = z.infer<typeof PointRef>;

/**
 * Version 1.2. A space is named by the place it stands, for a space that this very transaction makes (spaces exist once all the operations have run): "the space standing at this point
 * of this storey when they have". The point can be any point inside the face; the answer is the same for all of them, and a place where no space stands is `space.handle-missing`.
 */
export const SpaceAt = z.strictObject({ storey: StoreyId, at: Point });
export type SpaceAt = z.infer<typeof SpaceAt>;

/** Version 1.5. What a finish is put on: a space, a wall, an opening, a roof, a fixture or a piece of furniture. */
export const FinishHost = z.union([
  z.strictObject({ space: SpaceId }),
  /** (a space this transaction makes, named by the place it stands, as in v1.2: applied once the spaces are there) */
  z.strictObject({ spaceAt: SpaceAt }),
  z.strictObject({ wall: WallId }),
  z.strictObject({ opening: OpeningId }),
  z.strictObject({ roof: RoofId }),
  z.strictObject({ fixture: FixtureId }),
  z.strictObject({ furnishing: FurnishingId }),
]);
export type FinishHost = z.infer<typeof FinishHost>;
export const FINISH_SURFACE_NAMES = ["floor", "ceiling", "walls", "left", "right", "leaf", "frame", "covering", "body", "accent"] as const;


// Strict: a field the operation does not know is refused, never dropped. A typo must not become a quiet no-op.
const op = <T extends string, S extends z.ZodRawShape>(name: T, shape: S) => z.strictObject({ op: z.literal(name), ...shape });

export const Operation = z.discriminatedUnion("op", [
  op("datum.add", { id: DatumId, name: z.string().max(80), elevation: Len }),
  /** Change a datum's name or height: every storey and stair on it follows, and the checks run again. */
  op("datum.set", { id: DatumId, name: z.string().max(80).optional(), elevation: Len.optional() }),
  op("storey.add", { id: StoreyId, name: z.string().max(80), floor: DatumId, top: DatumId }),
  /** Only a storey with nothing on it. */
  op("storey.remove", { id: StoreyId }),
  op("wallType.add", { id: WallTypeId, name: z.string().max(80), thickness: Len }),
  op("wallType.set", { id: WallTypeId, name: z.string().max(80).optional(), thickness: Len.optional() }),

  op("wall.add", {
    id: WallId,
    storey: StoreyId,
    a: PointRef,
    b: PointRef,
    type: WallTypeId,
    role: Role.optional(),
    /** When this wall splits a room: the piece holding this point keeps the room's id, name and finishes. */
    keepPieceAt: Point.optional(),
    /** The wall's own height, if it is not the storey's. Full walls only. */
    height: Len.optional(),
  }),
  op("wall.remove", {
    id: WallId,
    /** Remove the openings in it too. Without this a wall that has openings is not removed. */
    withOpenings: z.boolean().optional(),
    /** When this wall joins two rooms: the one that survives. */
    survivor: SpaceId.optional(),
  }),
  op("wall.setHeight", { id: WallId, height: Len.nullable() }),
  /** Version 1.1 (file version 3): change the type of one wall, and with it its thickness. `wallType.set` changes it for every wall of the type. */
  op("wall.setType", { id: WallId, type: WallTypeId }),
  op("wall.setRole", { id: WallId, role: Role, keepPieceAt: Point.optional(), survivor: SpaceId.optional() }),
  op("node.move", { id: NodeId, to: Point }),
  /** A corner that two walls run straight through (they become one wall), or one no wall ends in. Any other corner is in use. */
  op("node.remove", { id: NodeId }),

  op("opening.add", {
    id: OpeningId,
    wall: WallId,
    kind: z.enum(OPENING_KINDS),
    style: z.enum(OPENING_STYLES),
    from: Len,
    to: Len,
    sill: Len,
    head: Len,
    swing: z.enum(["left", "right"]).optional(),
    /** v1.9: the header over it. */
    lintel: Lintel.optional(),
  }),
  op("opening.move", { id: OpeningId, from: Len, to: Len }),
  /** v1.9: what holds up the wall over an opening; `null` takes the header away (nothing is specified). */
  /** v1.10: the name of a wall, door or window, fixture, stack, pipe, post, beam, roof, piece of furniture, duct or cable; `null` takes it away. */
  op("name.set", { of: z.enum(NAMED), id: z.string().regex(ID_GRAMMAR, "id"), name: z.string().max(80).nullable() }),
  op("opening.setLintel", { id: OpeningId, lintel: Lintel.nullable() }),
  op("opening.remove", { id: OpeningId }),

  /** v1.2: `id` names a space that stands, `where` one that this transaction makes (exactly one of them). */
  op("space.set", {
    id: SpaceId.optional(),
    where: SpaceAt.optional(),
    name: z.string().max(80).optional(),
    use: Use.optional(),
    intent: Intent.optional(),
    floorFinish: z.string().max(40).nullable().optional(),
    dressing: DressingExclusions.nullable().optional(),
    /** Make the space stand up through the storey above (a void), with `spanAt` a point inside its footprint there; `null` ends it. */
    span: StoreyId.nullable().optional(),
    spanAt: Point.nullable().optional(),
  }).refine((o) => (o.id === undefined) !== (o.where === undefined), { message: "exactly one of id and where", path: ["id"] }),

  op("stair.add", { id: StairId, lower: DatumId, upper: DatumId, lowerSpace: SpaceId, upperSpace: SpaceId }),
  op("stair.remove", { id: StairId }),

  /** `spaces` absent: the covered spaces of the storey that no other roof names (spaces open to the sky are left out), as they are when the operation runs. */
  op("roof.set", { id: RoofId, storey: StoreyId, form: z.enum(["gable", "hip", "shed", "flat"]), pitch: Permille, overhang: Len, spaces: z.array(z.union([SpaceId, SpaceAt])).min(1).max(512).optional() }),
  op("roof.remove", { id: RoofId }),

  op("fixture.add", { elevation: Len.optional(), id: FixtureId, storey: StoreyId, kind: FixtureKind, at: Point, rotation: z.number().int().min(0).max(359).optional(), traits: Traits.optional() }),
  /** Version 1.7. Change a fixture's kind or its traits (a water heater's fuel and venting): `traits` replaces them all. At least one, and a different one. */
  op("fixture.set", { id: FixtureId, kind: FixtureKind.optional(), traits: Traits.optional() }),
  op("fixture.move", { elevation: Len.optional(), id: FixtureId, at: Point, rotation: z.number().int().min(0).max(359).optional() }),
  op("fixture.remove", { id: FixtureId }),
  op("stack.add", { id: StackId, at: Point, from: DatumId, to: DatumId, diameter: Len }),
  /** Version 1.3: change where a stack stands, or how wide it is. At least one of the two, and a different one (no silent no-op). */
  op("stack.set", { id: StackId, at: Point.optional(), diameter: Len.optional() }),
  /** Version 1.3: take a stack away. Only one no run is joined to. */
  op("stack.remove", { id: StackId }),
  op("run.add", {
    id: RunId,
    from: RunEnd,
    to: RunEnd,
    path: z.array(Point).max(64),
    drop: Len,
    diameter: Len,
    system: CatalogueId.optional(),
    material: z.string().min(1).max(30).optional(),
    /** Version 1.7. */
    elevation: Len.optional(),
    storey: StoreyId.optional(),
  }),
  op("run.remove", { id: RunId }),

  /** Version 1.4. A post stands on the floor of `storey` and reaches `to` (default: the top of that storey; or the top of a storey above it, for a post that carries the next storey). */
  op("post.add", { id: PostId, storey: StoreyId, at: Point, size: Len, material: z.enum(POST_MATERIALS), to: DatumId.optional() }),
  /** Version 1.4. Move, resize or re-head a post. At least one field, and a different one (no silent no-op). */
  op("post.set", { id: PostId, at: Point.optional(), size: Len.optional(), material: z.enum(POST_MATERIALS).optional(), to: DatumId.optional() }),
  /** Version 1.4. Only a post no beam rests on. */
  op("post.remove", { id: PostId }),
  /** Version 1.4. A beam from `a` to `b` on `storey`, resting on `supports` (at least one under each end). */
  op("beam.add", { id: BeamId, storey: StoreyId, a: Point, b: Point, width: Len, depth: Len, material: z.enum(BEAM_MATERIALS), supports: z.array(Support).min(1).max(16) }),
  /** Version 1.4. Move an end, resize, change material, or change what it rests on (the whole list). At least one field, and a different one. */
  op("beam.set", { id: BeamId, a: Point.optional(), b: Point.optional(), width: Len.optional(), depth: Len.optional(), material: z.enum(BEAM_MATERIALS).optional(), supports: z.array(Support).min(1).max(16).optional() }),
  /** Version 1.4. Only a beam no other beam rests on. */
  op("beam.remove", { id: BeamId }),

  /** Version 1.5. Finish a surface of a thing (the surface has to be one that kind of thing has). A finish already there is replaced; one that is the same is refused (`finish.unchanged`). */
  op("finish.set", {
    on: FinishHost,
    surface: z.enum(FINISH_SURFACE_NAMES),
    material: CatalogueId,
    color: z.string().regex(/^#[0-9a-f]{6}$/).optional(),
    upTo: Len.optional(),
    rotation: z.number().int().min(0).max(359).optional(),
  }),
  /** Version 1.5. Take a finish off a surface, or (no surface) every finish of the thing. Nothing to take off is refused (`finish.unchanged`). */
  op("finish.clear", { on: FinishHost, surface: z.enum(FINISH_SURFACE_NAMES).optional() }),
  /** Version 1.5. A piece of furniture, placed. */
  op("furnishing.add", { openStorage: z.boolean().optional(), id: FurnishingId, storey: StoreyId, kind: CatalogueId, at: Point, rotation: z.number().int().min(0).max(359).optional(), width: Len, depth: Len, height: Len, elevation: Len.optional() }),
  /** Version 1.5. Move, turn, resize or re-kind a piece. At least one field, and a different one (no silent no-op). */
  op("furnishing.set", { openStorage: z.boolean().optional(), id: FurnishingId, kind: CatalogueId.optional(), at: Point.optional(), rotation: z.number().int().min(0).max(359).optional(), width: Len.optional(), depth: Len.optional(), height: Len.optional(), elevation: Len.optional() }),
  op("furnishing.remove", { id: FurnishingId }),
  /** Version 1.6. A fitting (an electrical device, a panel, a piece of HVAC equipment, a register, a thermostat), placed. */
  op("fitting.add", {
    id: FittingId,
    storey: StoreyId,
    system: System,
    kind: CatalogueId,
    at: Point,
    rotation: z.number().int().min(0).max(359).optional(),
    elevation: Len.optional(),
    width: Len.optional(),
    depth: Len.optional(),
    numbers: Numbers.optional(),
    label: z.string().max(80).optional(),
    circuit: CircuitId.optional(),
    controls: z.array(FittingId).max(64).optional(),
    zone: ZoneId.optional(),
    /** Version 1.7: the wall it is hung on, as a hint (see `Fitting.host`). */
    host: z.string().max(63).optional(),
  }),
  /** Version 1.6. Change a fitting: at least one field, and a different one. `numbers` replaces them all; `null` takes a label, a circuit, the fittings it controls or a zone off. */
  op("fitting.set", {
    id: FittingId,
    kind: CatalogueId.optional(),
    at: Point.optional(),
    rotation: z.number().int().min(0).max(359).optional(),
    elevation: Len.optional(),
    width: Len.optional(),
    depth: Len.optional(),
    numbers: Numbers.optional(),
    label: z.string().max(80).nullable().optional(),
    circuit: CircuitId.nullable().optional(),
    controls: z.array(FittingId).max(64).nullable().optional(),
    zone: ZoneId.nullable().optional(),
    host: z.string().max(63).nullable().optional(),
  }),
  /** Version 1.6. A fitting that a circuit, a line, a switch or a zone still names is not taken away (`ref.in-use`). */
  op("fitting.remove", { id: FittingId }),
  /** Version 1.6. A run of duct or cable. */
  op("line.add", {
    id: LineId,
    storey: StoreyId,
    system: System,
    kind: CatalogueId,
    path: z.array(Point).min(2).max(256),
    elevation: Len.optional(),
    width: Len,
    height: Len.optional(),
    material: z.string().min(1).max(30),
    numbers: Numbers.optional(),
    from: LineEnd.optional(),
    to: LineEnd.optional(),
    circuit: CircuitId.optional(),
  }),
  op("line.remove", { id: LineId }),
  /** Version 1.6. Make a circuit, or change it (every field is given). */
  op("circuit.set", { id: CircuitId, panel: FittingId, amps: z.number().int().min(1).max(1000), poles: z.union([z.literal(1), z.literal(2)]), gauge: z.number().int().min(1).max(40), protection: z.enum(PROTECTIONS), label: z.string().max(80), slot: z.number().int().min(0).max(1000) }),
  /** Version 1.6. A circuit that a fitting or a line still names is not taken away. */
  op("circuit.remove", { id: CircuitId }),
  /** Version 1.6. Make a zone, or change it. */
  op("zone.set", { id: ZoneId, name: z.string().max(80), spaces: z.array(SpaceId).min(1).max(512), equipment: FittingId.nullable().optional() }),
  op("zone.remove", { id: ZoneId }),
  /** Version 1.6. What is true of the house as a whole: each part given replaces the part; `null` takes it away. At least one, and a different one. */
  op("house.set", {
    entranceDressing: DressingExclusions.nullable().optional(),
    site: Site.nullable().optional(),
    envelope: Envelope.nullable().optional(),
    climate: CatalogueId.nullable().optional(),
    currency: z.string().max(8).nullable().optional(),
    units: CatalogueId.nullable().optional(),
    buildingCode: CatalogueId.nullable().optional(),
    /** v1.10: the engineer's check and the building office's approval, as the person recorded them. */
    engineering: EngineeringCheck.nullable().optional(),
    approval: LocalApproval.nullable().optional(),
    location: Location.nullable().optional(),
  }),
]);
export type Operation = z.infer<typeof Operation>;
export type OpName = Operation["op"];

/** Who made a transaction. A turn of the AI is a branch; its author names the turn. */
export const Author = z.union([z.strictObject({ person: z.string() }), z.strictObject({ ai: z.string() })]);
export type Author = z.infer<typeof Author>;

/**
 * A transaction: operations accepted whole or rejected whole. `id` and `at` are inputs, so the same transaction on the
 * same document always yields the same result. Things an operation makes without the author naming them (the pieces of a
 * split room, the second half of a split wall) are named `<tx id>.<kind>.<n>`, n counting up from 1 within the transaction:
 * a pure function of the transaction, so replaying it elsewhere gives the same names.
 */
export const Transaction = z.strictObject({
  id: TxId,
  at: z.string().datetime(),
  author: Author,
  note: z.string().max(200).optional(),
  ops: z.array(Operation).min(1).max(512),
});
export type Transaction = z.infer<typeof Transaction>;
export type TransactionInput = z.input<typeof Transaction>;
