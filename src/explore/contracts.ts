/**
 * Explore: walking through the house. Shared contracts between the scene
 * builders, the renderer, the x-ray layer, the overlay and the AI tools.
 *
 * React-free. `three` appears only as types so this file stays out of the
 * plan bundle.
 *
 * Coordinates
 * - The house model is plan millimetres, x right, y down.
 * - The 3D world is metres: world x = plan x / 1000, world z = plan y / 1000,
 *   world y = height (level elevation + height above that floor) / 1000.
 *   Use `planToWorld` from `src/three/geometry.ts`.
 * - Anything the AI writes (annotations, navigation targets) is plan
 *   millimetres plus a height in millimetres above a storey's floor, because
 *   that is how it reads the house.
 */
import type { BufferGeometry } from "three";
import type { Command } from "@/core/commands/types";
import type { HouseModel, Level } from "@/core/model/types";
import type { MaterialKey, Quality } from "@hearth/look/ids";
import type { FinishMaterialId, FinishPlacement } from "@/systems/finishes/catalog";
import type { FinishResolver, FinishSurface } from "@/systems/finishes/types";
import type { CompiledHouse } from "@/editor/compile-view";

export type ExploreQuality = Quality;

export const EXPLORE_QUALITY_LABEL: Record<ExploreQuality, string> = {
  smooth: "Smooth",
  beautiful: "Beautiful",
};

/**
 * A quality read back from storage, a saved panel or an older conversation.
 * "cinematic" looked no different from "beautiful" for far more work, so it
 * quietly becomes "beautiful".
 */
export function readExploreQuality(value: unknown): ExploreQuality | null {
  if (value === "smooth" || value === "beautiful") return value;
  return value === "cinematic" ? "beautiful" : null;
}

// (from the look's ids, not its barrel: the barrel reaches three.js, and the walkthrough's contracts are read by the studio's shell)
export { PROP_LOOK_IDS, materialKeyString, objectMaterial, type LookId, type PropLookId } from "@hearth/look/ids";
/** A material: the look plus an optional colour. `color` omitted: the look's natural colour. */
export type ExploreMaterialKey = MaterialKey;

/** What a piece is, for x-ray ghosting, hiding the storey above, and picking priority. */
export type ExplorePieceLayer =
  | "wall"
  | "floor"
  | "ceiling"
  | "roof"
  | "opening" // door leaves, window frames, casings
  | "glass"
  | "stair"
  | "trim" // skirting, cornices, sills
  | "furniture"
  | "fixture" // plumbing fixtures
  | "device" // electrical and HVAC devices
  | "site";

/**
 * One drawable piece. Builders return many; the renderer merges pieces that
 * share a material into one mesh per storey and keeps a triangle → piece
 * table so a click still finds the element and surface.
 *
 * Geometry rules (the renderer relies on them):
 * - World metres, transform already baked in (no per-piece matrix).
 * - Attributes: exactly `position`, `normal`, `uv`. Indexed or not.
 * - `uv` is in metres along the surface so textures tile at real size.
 *   `applyWorldUVs` in `src/explore/build/uv.ts` does this for any geometry.
 * - Outward-facing normals; front faces only (no double-sided materials).
 */
/** A door leaf built closed; the renderer moves the whole assembly around its hinge. */
export interface ExploreMotion {
  id: string;
  pivot: [number, number, number];
  yaw: number;
  slide: [number, number, number];
  /** Closed leaf's free end, used by the walking collision. */
  tip: [number, number, number];
}

export interface ExplorePiece {
  motion?: ExploreMotion;
  /** Owning element id. Site pieces use `site:<name>`. */
  elementId: string;
  /** The finish surface this geometry shows, when it shows one. */
  surface?: FinishSurface;
  /** Storey, or null for the site and anything not on a storey. */
  levelId: string | null;
  layer: ExplorePieceLayer;
  geometry: BufferGeometry;
  material: ExploreMaterialKey;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface ExploreLight {
  /** Fixture or lamp element that emits it, when there is one. */
  elementId?: string;
  levelId: string;
  roomId?: string;
  kind: "point" | "spot";
  /** World metres. */
  position: [number, number, number];
  /** Spot lights: a world point the cone aims at. */
  target?: [number, number, number];
  color: string;
  /** Relative strength; 1 is a typical 800 lm ceiling light. */
  intensity: number;
  /** Falloff range, metres. */
  distance: number;
}

export interface ExploreBuildContext {
  model: HouseModel;
  level: Level;
  finishes: FinishResolver;
  quality: ExploreQuality;
  /** Drawn by the CPU: furniture and fixtures are built with the fewest triangles, and small devices are left out. */
  lite?: boolean;
}

/**
 * What the shell of a storey (walls, roofs) is built from: the building context and the compiler's building of this very house version (`src/editor/compiled-house.ts`, the one the 3D view reads).
 * The old house says which wall or roof each solid stands for (its id, the finishes the person chose) and where the rooms are.
 */
export interface ExploreShellContext extends ExploreBuildContext {
  compiled: CompiledHouse;
}

/** Walls, floors, ceilings, openings, roofs, stairs of one storey. */
export type ExploreArchitectureBuilder = (ctx: ExploreShellContext) => ExplorePiece[];

/** Furniture, fixtures, devices of one storey, plus the light they give. */
export type ExplorePropBuilder = (ctx: ExploreBuildContext) => {
  pieces: ExplorePiece[];
  lights: ExploreLight[];
};

/** Ground, lot, paths, planting. Not tied to a storey. */

/**
 * A walkable stair flight: the builder draws it, the walker climbs it.
 * Implemented once in `src/explore/build/stairs.ts` (`exploreStairFlights`).
 */
export interface ExploreStairFlight {
  /** The stair room the flight sits in. */
  roomId: string;
  fromLevelId: string;
  toLevelId: string;
  /** Plan mm outline of everything walkable on the flight, landings included. */
  footprint: { x: number; y: number }[];
  /** Absolute walking height (mm above ground zero) at a plan point on the flight, or null off it. */
  heightAt(point: { x: number; y: number }): number | null;
}


// ---------------------------------------------------------------------------
// Runtime state shared with the overlay and the AI.

export interface ExplorePose {
  /** Eye position, world metres. */
  position: [number, number, number];
  /** Radians. 0 looks toward world -z (plan up); positive turns left. */
  yaw: number;
  /** Radians. Positive looks up. */
  pitch: number;
  /** Storey whose floor the person stands on; null outside on the ground. */
  levelId: string | null;
  /** Room the person stands in, if any. */
  roomId: string | null;
}

/** Walk keeps you on the floors and out of the walls; fly is a free camera for overviews. */
export type ExploreNavMode = "walk" | "fly";

export interface ExploreHit {
  elementId: string;
  surface?: FinishSurface;
  layer?: ExplorePieceLayer;
  /** World metres. */
  point: [number, number, number];
  /** World-space normal of the face that was hit. */
  normal?: [number, number, number];
  distanceM: number;
}

/** A point the AI or the overlay names: plan mm plus height above a storey's floor. */
export interface PlanPoint {
  x: number;
  y: number;
  /** Above the storey floor, mm. Defaults to eye height. */
  heightMm?: number;
  /** Default: the storey the person is on. */
  levelId?: string;
}

export type ExploreNavTarget =
  | { kind: "entrance" }
  | { kind: "overview" }
  | { kind: "room"; roomId: string }
  | { kind: "element"; elementId: string }
  | { kind: "point"; at: PlanPoint; lookAt?: PlanPoint };

/**
 * What a picture is of. The AI frames it; the person's own view never moves.
 * `angleDeg` is where the camera stands around the subject, clockwise on the
 * plan from its top edge; left out, the subject's best side is chosen.
 */
export type ExploreShotSubject =
  | { kind: "view" }
  | { kind: "room"; roomId: string; angleDeg?: number }
  | { kind: "element"; elementId: string; angleDeg?: number }
  | { kind: "point"; at: PlanPoint; lookAt: PlanPoint }
  | { kind: "outside"; angleDeg?: number }
  | { kind: "overview"; angleDeg?: number };

/** Lens of a picture: wide takes in a room, close picks out a detail. */
export type ExploreLens = "wide" | "normal" | "close";

export interface ExploreShot {
  subject: ExploreShotSubject;
  lens?: ExploreLens;
  /** Keep the x-ray, notes and highlights as they are on screen. Default: the plain house. */
  xray?: boolean;
}

/** A picture, or why it could not be taken. */
export type ExploreShotResult =
  | { ok: true; image: string; width: number; height: number; roomId: string | null; levelId: string | null }
  | { ok: false; reason: string };

export const XRAY_LAYERS = [
  "dimensions", // wall lengths, room widths and depths, ceiling heights
  "rooms", // room names and areas
  "openings", // door and window sizes, sill heights
  "levels", // storey elevations
  "structure", // load-bearing walls, beams, posts, foundations
  "plumbing",
  "electrical",
  "hvac",
] as const;

export type XrayLayer = (typeof XRAY_LAYERS)[number];

export interface XraySpec {
  on: boolean;
  layers: XrayLayer[];
  /** Opacity of walls, ceilings and roofs while x-ray is on, 0–1. */
  wallOpacity: number;
  /** Apply X-ray to this storey or every storey; other storeys stay solid. */
  scope: "level" | "all";
  /** When set, only these elements get labels and stay solid. */
  focusIds?: string[];
}

export const DEFAULT_XRAY: XraySpec = {
  on: false,
  layers: ["dimensions", "rooms", "openings", "structure"],
  wallOpacity: 0.16,
  scope: "level",
};

export type ExploreAnnotation =
  | { id: string; type: "label"; at: PlanPoint | { elementId: string }; text: string; tone?: "info" | "good" | "warn" }
  | { id: string; type: "measure"; from: PlanPoint; to: PlanPoint; label?: string }
  | { id: string; type: "highlight"; elementIds: string[]; color?: string; label?: string }
  | { id: string; type: "zone"; levelId: string; polygon: { x: number; y: number }[]; heightMm?: number; color?: string; label?: string };

// ---------------------------------------------------------------------------
// Panels: small control surfaces the person or the AI puts in the view.
// Declarative only: Hearth components interpret them. Nothing here runs code.

export type PanelValue = string | number | boolean;

/**
 * A house command with `"$value"` placeholders. A string field that is
 * exactly `"$value"` becomes the control's value with its own type; inside a
 * longer string it is interpolated as text.
 */
export interface PanelCommandTemplate {
  type: Command["type"] | (string & {});
  payload: unknown;
}

export type PanelBinding =
  /** Change the house: one undo step per committed change. */
  | { kind: "commands"; commands: PanelCommandTemplate[]; label?: string }
  /** Change how the view looks, not the house. */
  | { kind: "scene"; setting: "timeOfDay" | "exposure" | "xrayOpacity" | "quality" }
  /** Ask the design partner in the chat; `$value` is interpolated. */
  | { kind: "ask"; prompt: string };

interface PanelControlBase {
  id: string;
  label: string;
}

export type PanelControl =
  | (PanelControlBase & { type: "color"; value?: string; swatches?: string[]; bind: PanelBinding })
  | (PanelControlBase & { type: "finish"; placement: FinishPlacement; value?: FinishMaterialId; options?: FinishMaterialId[]; bind: PanelBinding })
  | (PanelControlBase & { type: "slider"; min: number; max: number; step?: number; unit?: "mm" | "deg" | "%" | "h" | "m2"; value?: number; bind: PanelBinding })
  | (PanelControlBase & { type: "choice"; options: { label: string; value: string }[]; value?: string; bind: PanelBinding })
  | (PanelControlBase & { type: "toggle"; value?: boolean; bind: PanelBinding })
  | (PanelControlBase & { type: "button"; tone?: "default" | "primary"; bind: PanelBinding })
  | { id: string; type: "note"; text: string };

export interface ExplorePanel {
  id: string;
  title: string;
  /** Float next to this element in the view; omitted: docked with the others. */
  anchorId?: string;
  controls: PanelControl[];
  createdBy: "person" | "ai";
}

/** House-free view settings remembered between visits. */
export interface ExploreViewPrefs {
  quality: ExploreQuality;
  /** Hours, 0–24. */
  timeOfDay: number;
  /** Exposure offset in stops. */
  exposure: number;
}

export const DEFAULT_EXPLORE_PREFS: ExploreViewPrefs = {
  quality: "beautiful",
  timeOfDay: 15.5,
  exposure: 0,
};
