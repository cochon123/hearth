import type { HouseModel } from "../model/types";
import type { HouseElement } from "../model/elements";
import type { Level } from "../model/types";
import type { Point2 } from "../geometry/points";
import type { RoomType } from "../model/defaults";
import type { HouseSettings } from "../model/settings";

/**
 * Every mutation is a `{ type, payload }` command.
 *
 * Extend from a system folder:
 *
 * ```ts
 * declare module "@/core/commands/types" {
 *   interface CommandTypeMap {
 *     "plumbing.addPipe": { levelId: string; a: Point2; b: Point2 };
 *   }
 * }
 * ```
 *
 * Then handle it in your `SystemModule.commands`. Do not add cases to the
 * core reducer for system-specific types.
 */
export interface CommandTypeMap {
  "house.setName": { name: string };
  "house.setDescription": { description: string };
  "house.updateSettings": { settings: HouseSettings };
  "house.replace": { model: HouseModel };
  "level.add": { level: Level };
  "level.update": { id: string; patch: Partial<Omit<Level, "id">> };
  "level.remove": { id: string };
  "element.add": { element: HouseElement };
  "element.update": { id: string; patch: Record<string, unknown> };
  "element.remove": { id: string };
  /**
   * Joined walls and rooms on a moved wall follow it (see `moveElementsInModel`).
   * `detach: true` relocates the element alone.
   */
  "element.move": { id: string; dx: number; dy: number; detach?: boolean };
  /** Move several elements together as one change; prefer over a run of `element.move`. */
  "elements.move": { ids: string[]; dx: number; dy: number; detach?: boolean };
  "elements.batch": {
    add?: HouseElement[];
    update?: { id: string; patch: Record<string, unknown> }[];
    remove?: string[];
  };
  "architecture.addWall": {
    id?: string;
    levelId: string;
    a: Point2;
    b: Point2;
    thicknessMm?: number;
    heightMm?: number;
    isLoadBearing?: boolean;
    wallRole?: "external" | "internal" | "partition";
    name?: string;
  };
  "architecture.addDoor": {
    id?: string;
    levelId: string;
    wallId: string;
    offsetMm: number;
    widthMm?: number;
    heightMm?: number;
    swing?: "left" | "right";
    doorType?: "single" | "double" | "sliding" | "opening";
    lintel?: import("../model/elements").Lintel;
    name?: string;
  };
  "architecture.addWindow": {
    id?: string;
    levelId: string;
    wallId: string;
    offsetMm: number;
    widthMm?: number;
    heightMm?: number;
    sillHeightMm?: number;
    lintel?: import("../model/elements").Lintel;
    name?: string;
  };
  "architecture.addRoom": {
    id?: string;
    levelId: string;
    polygon: Point2[];
    name: string;
    roomType?: RoomType;
    tags?: string[];
  };
  "architecture.addRoof": {
    id?: string;
    levelId: string;
    polygon?: Point2[];
    fitToExteriorWalls?: boolean;
    pitchDeg?: number;
    roofType?: "gable" | "hip" | "flat" | "shed";
    name?: string;
  };
  "structure.addBeam": {
    id?: string;
    levelId: string;
    a: Point2;
    b: Point2;
    widthMm?: number;
    depthMm?: number;
    material?: "timber" | "steel" | "lvl";
    name?: string;
  };
  "structure.addPost": {
    id?: string;
    levelId: string;
    position: Point2;
    sizeMm?: number;
    heightMm?: number;
    material?: "timber" | "steel";
    name?: string;
  };
  "structure.setLoadBearing": { wallId: string; isLoadBearing: boolean };
  "structure.autoFrame": { levelId?: string };
}

export type Command = {
  [K in keyof CommandTypeMap]: { type: K; payload: CommandTypeMap[K] };
}[keyof CommandTypeMap];

export type CommandHandler<P = unknown> = (model: HouseModel, payload: P) => HouseModel;

export type CommandHandlerMap = {
  [K in string]?: CommandHandler<unknown>;
};
