import { z } from "zod";
import type { HouseElement } from "./elements";
import type { HouseModel } from "./types";
import { ROOM_TYPES } from "./defaults";
import { BUILDING_CODES, CLIMATE_PRESETS, DISPLAY_UNITS } from "./settings";
import { FOUNDATION_TYPES, SOIL_TYPES, WASTE_OUTLETS, WATER_SOURCES } from "../site/site";
import { ASSEMBLY_PRESET_IDS, GLAZING_TYPES } from "../envelope/assemblies";
import { MATERIAL_IDS } from "../envelope/materials";

export const Point2Schema = z.object({
  x: z.number(),
  y: z.number(),
});

export const LevelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  elevationMm: z.number(),
  heightMm: z.number().positive(),
  order: z.number(),
});

const BaseFields = {
  id: z.string().min(1),
  systemId: z.string().min(1),
  levelId: z.string().min(1),
  name: z.string().optional(),
  hostId: z.string().optional(),
  tags: z.array(z.string()).optional(),
};

const WallSchema = z.object({
  ...BaseFields,
  kind: z.literal("wall"),
  systemId: z.literal("architecture"),
  a: Point2Schema,
  b: Point2Schema,
  thicknessMm: z.number().positive(),
  heightMm: z.number().positive(),
  isLoadBearing: z.boolean(),
  wallRole: z.enum(["external", "internal", "partition"]),
});

export const LintelSchema = z.object({
  material: z.enum(["timber", "lvl", "steel", "concrete"]),
  depthMm: z.number().positive(),
  bearingMm: z.number().nonnegative(),
});

const DoorSchema = z.object({
  ...BaseFields,
  kind: z.literal("door"),
  systemId: z.literal("architecture"),
  wallId: z.string().min(1),
  offsetMm: z.number(),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  swing: z.enum(["left", "right"]),
  doorType: z.enum(["single", "double", "sliding", "opening"]),
  lintel: LintelSchema.optional(),
});

const WindowSchema = z.object({
  ...BaseFields,
  kind: z.literal("window"),
  systemId: z.literal("architecture"),
  wallId: z.string().min(1),
  offsetMm: z.number(),
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  sillHeightMm: z.number().nonnegative(),
  lintel: LintelSchema.optional(),
});

const DressingExclusionsSchema = z.strictObject({
  all: z.boolean().optional(),
  kinds: z.array(z.string().min(1)).optional(),
  pieces: z.array(z.string().min(1)).optional(),
});

const RoomSchema = z.object({
  ...BaseFields,
  kind: z.literal("room"),
  systemId: z.literal("architecture"),
  polygon: z.array(Point2Schema).min(3),
  roomType: z.enum(ROOM_TYPES),
  dressing: DressingExclusionsSchema.optional(),
});

const RoofSchema = z.object({
  ...BaseFields,
  kind: z.literal("roof"),
  systemId: z.literal("architecture"),
  polygon: z.array(Point2Schema).min(3),
  pitchDeg: z.number().nonnegative(),
  roofType: z.enum(["gable", "hip", "flat", "shed"]),
});

const BeamSchema = z.object({
  ...BaseFields,
  kind: z.literal("beam"),
  systemId: z.literal("structure"),
  a: Point2Schema,
  b: Point2Schema,
  widthMm: z.number().positive(),
  depthMm: z.number().positive(),
  material: z.enum(["timber", "steel", "lvl"]),
});

const PostSchema = z.object({
  ...BaseFields,
  kind: z.literal("post"),
  systemId: z.literal("structure"),
  position: Point2Schema,
  sizeMm: z.number().positive(),
  heightMm: z.number().positive(),
  material: z.enum(["timber", "steel"]),
});

const GenericElementSchema = z.looseObject({
  id: z.string().min(1),
  kind: z.string().min(1),
  systemId: z.string().min(1),
  levelId: z.string().min(1),
  name: z.string().optional(),
  hostId: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

const elementSchemas: Record<string, z.ZodType> = {
  wall: WallSchema,
  door: DoorSchema,
  window: WindowSchema,
  room: RoomSchema,
  roof: RoofSchema,
  beam: BeamSchema,
  post: PostSchema,
};

/**
 * Systems register extra element schemas from their own folder.
 * Do not edit the map above — call this on module load.
 */
export function registerElementSchema(kind: string, schema: z.ZodType): void {
  elementSchemas[kind] = schema;
}

type ElementUpgrade = (element: Record<string, unknown>) => Record<string, unknown>;
const elementUpgrades: Record<string, ElementUpgrade> = {};

/**
 * Systems register how to read their elements from houses saved by older
 * builds (a kind or option that no longer exists). Applied when a whole
 * house is opened, never to new edits.
 */
export function registerElementUpgrade(kind: string, upgrade: ElementUpgrade): void {
  elementUpgrades[kind] = upgrade;
}

export const INCOMPLETE_ELEMENT_MESSAGE = "That item is not complete enough to put on the plan.";

function valueAt(data: unknown, path: readonly PropertyKey[]): unknown {
  let value = data;
  for (const key of path) {
    if (!value || typeof value !== "object") return undefined;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return value;
}

function describeElementIssue(kind: string, error?: z.ZodError, data?: unknown): string {
  const lead =
    kind === "wall"
      ? "That wall is not complete enough to put on the plan"
      : kind === "door" || kind === "window"
        ? "That opening is not complete enough to put on the plan"
        : kind === "room"
          ? "That room is not complete enough to put on the plan"
          : INCOMPLETE_ELEMENT_MESSAGE.slice(0, -1);
  // Name the fields that are missing or wrong so the next attempt can fix them.
  const issues = (error?.issues ?? []).filter((issue) => issue.path.length).slice(0, 3);
  if (!issues.length) return `${lead}.`;
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const issue of issues) {
    const field = issue.path.join(".");
    const value = valueAt(data, issue.path);
    if (value === undefined || value === null) missing.push(field);
    else wrong.push(`${field} ${issue.message.charAt(0).toLowerCase()}${issue.message.slice(1).replace(/\.$/, "")}`);
  }
  const parts = [
    missing.length ? `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} missing` : "",
    ...wrong,
  ].filter(Boolean);
  return `${lead}: ${parts.join("; ")}.`;
}

export function safeParseElement(
  data: unknown,
): { ok: true; data: HouseElement } | { ok: false; message: string } {
  const peek = z.looseObject({ kind: z.string() }).safeParse(data);
  if (!peek.success) {
    return { ok: false, message: INCOMPLETE_ELEMENT_MESSAGE };
  }
  const schema = elementSchemas[peek.data.kind] ?? GenericElementSchema;
  const result = schema.safeParse(data);
  if (!result.success) {
    return { ok: false, message: describeElementIssue(peek.data.kind, result.error, data) };
  }
  return { ok: true, data: result.data as HouseElement };
}

export const SiteSchema = z.object({
  boundary: z.array(Point2Schema).optional(),
  streetEdge: z.number().int().min(0).optional(),
  northDeg: z.number().optional(),
  setbacks: z
    .object({
      frontMm: z.number().min(0).optional(),
      sideMm: z.number().min(0).optional(),
      rearMm: z.number().min(0).optional(),
    })
    .optional(),
  soil: z.enum(SOIL_TYPES).optional(),
  foundation: z.enum(FOUNDATION_TYPES).optional(),
  water: z.enum(WATER_SOURCES).optional(),
  waste: z.enum(WASTE_OUTLETS).optional(),
  /** Town, as named in the climate table. Optional: a house without one still opens. */
  locality: z.string().min(1).optional().describe("Town, spelled as in the Alberta climate table, for example Calgary"),
});

const AssemblySchema = z.object({
  preset: z.enum(ASSEMBLY_PRESET_IDS as [string, ...string[]]).optional(),
  layers: z
    .array(
      z.object({
        material: z.enum(MATERIAL_IDS as [string, ...string[]]),
        thicknessMm: z.number().min(0).max(2000),
      }),
    )
    .min(1),
});

export const EnvelopeSchema = z.object({
  wall: AssemblySchema.optional(),
  roof: AssemblySchema.optional(),
  floor: AssemblySchema.optional(),
  glazing: z.enum(GLAZING_TYPES).optional(),
});

export const HouseSettingsSchema = z.object({
  entranceDressing: DressingExclusionsSchema.optional(),
  climate: z.enum(CLIMATE_PRESETS).optional(),
  // Lenient: older houses may hold a half-typed code. houseCurrency() normalises.
  currency: z.string().optional(),
  units: z.enum(DISPLAY_UNITS).optional(),
  location: z
    .object({
      country: z.string().min(1),
      region: z.string().optional(),
    })
    .optional(),
  buildingCode: z.enum(BUILDING_CODES).optional(),
  site: SiteSchema.optional(),
  envelope: EnvelopeSchema.optional(),
  // Read back from saved houses only. Patches and replacements never change
  // them: see `house.recordSignOff` in core/commands/sign-off.
  engineering: z
    .object({
      confirmedFor: z.string().optional(),
      confirmedOn: z.string().optional(),
      engineer: z.string().optional(),
    })
    .optional(),
  approval: z
    .object({
      approvedFor: z.string().optional(),
      approvedOn: z.string().optional(),
      reference: z.string().optional(),
    })
    .optional(),
});

const HouseModelShape = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  levels: z.array(LevelSchema).min(1),
  elements: z.record(z.string(), z.unknown()),
  settings: HouseSettingsSchema.optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

const OPEN_AIR_ROOM = /\b(outdoor|outside|patio|terrace|courtyard|deck|porch|balcony|garden|yard)\b/i;

/**
 * Houses saved by older builds may carry room kinds Hearth no longer uses.
 * Read them as the nearest current kind instead of refusing to open the house:
 * an outdoor space stays open to the sky, anything else becomes a plain room.
 */
function upgradeLegacyElement(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const el = value as Record<string, unknown>;
  const upgrade = typeof el.kind === "string" ? elementUpgrades[el.kind] : undefined;
  if (upgrade) return upgrade(el);
  if (el.kind !== "room" || typeof el.roomType !== "string") return value;
  if ((ROOM_TYPES as readonly string[]).includes(el.roomType)) return value;
  const outdoor = OPEN_AIR_ROOM.test(el.roomType) || OPEN_AIR_ROOM.test(String(el.name ?? ""));
  const tags = Array.isArray(el.tags) ? (el.tags as string[]) : [];
  return {
    ...el,
    roomType: "other",
    ...(outdoor && !tags.includes("envelope:open-to-sky") ? { tags: [...tags, "envelope:open-to-sky"] } : {}),
  };
}

const HouseModelSchema = HouseModelShape.transform((raw) => {
  const elements: Record<string, HouseElement> = {};
  for (const [key, original] of Object.entries(raw.elements)) {
    const value = upgradeLegacyElement(original);
    const parsed = safeParseElement(value);
    if (!parsed.ok) throw new Error(parsed.message);
    if (parsed.data.id !== key) {
      throw new Error(`Element record key "${key}" does not match id "${parsed.data.id}"`);
    }
    elements[key] = parsed.data;
  }
  const levelIds = new Set(raw.levels.map((l) => l.id));
  for (const el of Object.values(elements)) {
    if (!levelIds.has(el.levelId)) {
      throw new Error(unknownLevelReference(el.id, el.levelId));
    }
  }
  return { ...raw, elements };
});

/** The save/load refusal for an element whose storey is not on the house. */
export function unknownLevelReference(elementId: string, levelId: string): string {
  return `Element "${elementId}" references unknown level "${levelId}"`;
}

export function parseHouseModel(data: unknown): HouseModel {
  return HouseModelSchema.parse(data) as HouseModel;
}

export function safeParseHouseModel(data: unknown): {
  success: true;
  data: HouseModel;
} | {
  success: false;
  error: z.ZodError;
  message: string;
} {
  try {
    const result = HouseModelSchema.safeParse(data);
    if (result.success) return { success: true, data: result.data as HouseModel };
    return {
      success: false,
      error: result.error,
      message: result.error.issues.map((i) => i.message).join("; ") || "That house could not be read.",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "That house could not be read.";
    return {
      success: false,
      error: new z.ZodError([{ code: "custom", message, path: [] }]),
      message,
    };
  }
}
