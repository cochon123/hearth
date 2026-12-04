import { z } from "zod";
import type { BaseElement } from "@/core/model/elements";
import type { Point2 } from "@/core/geometry/points";
import { registerElementSchema } from "@/core/model/schema";
import {
  FIXTURE_TYPES,
  HEATER_FUELS,
  HEATER_VENTS,
  PIPE_MATERIALS,
  RUN_TYPES,
  type FixtureType,
  type HeaterFuel,
  type HeaterVent,
  type PipeMaterial,
  type RunType,
} from "./types";

const Point2Schema = z.object({ x: z.number(), y: z.number() });

const BaseFields = {
  id: z.string().min(1),
  systemId: z.literal("plumbing"),
  levelId: z.string().min(1),
  name: z.string().optional(),
  hostId: z.string().optional(),
  tags: z.array(z.string()).optional(),
};

export interface PlumbingFixtureElement extends BaseElement {
  kind: "plumbing.fixture";
  systemId: "plumbing";
  fixtureType: FixtureType;
  position: Point2;
  rotation: number;
  wallId?: string;
  offsetMm?: number;
  dfu: number;
  sfu: number;
  hot: boolean;
  cold: boolean;
  heightMm: number;
  elevationMm: number;
  /** Water heaters only; a heater with no fuel recorded is taken as electric. */
  fuel?: HeaterFuel;
  /** Gas water heaters only. */
  venting?: HeaterVent;
}

export interface PlumbingRunElement extends BaseElement {
  kind: "plumbing.run";
  systemId: "plumbing";
  runType: RunType;
  points: Point2[];
  diameterMm: number;
  material: PipeMaterial;
  fromId?: string;
  toId?: string;
  slopePercent?: number;
  elevationMm: number;
}

export interface PlumbingStackElement extends BaseElement {
  kind: "plumbing.stack";
  systemId: "plumbing";
  position: Point2;
  diameterMm: number;
  servesLevelIds: string[];
  heightMm: number;
}

declare module "@/core/model/elements" {
  interface ElementKindMap {
    "plumbing.fixture": PlumbingFixtureElement;
    "plumbing.run": PlumbingRunElement;
    "plumbing.stack": PlumbingStackElement;
  }
}

const PlumbingFixtureSchema = z.object({
  ...BaseFields,
  kind: z.literal("plumbing.fixture"),
  fixtureType: z.enum(FIXTURE_TYPES),
  position: Point2Schema,
  rotation: z.number(),
  wallId: z.string().optional(),
  offsetMm: z.number().optional(),
  dfu: z.number().nonnegative(),
  sfu: z.number().nonnegative(),
  hot: z.boolean(),
  cold: z.boolean(),
  heightMm: z.number().nonnegative(),
  elevationMm: z.number(),
  fuel: z.enum(HEATER_FUELS).optional(),
  venting: z.enum(HEATER_VENTS).optional(),
});

const PlumbingRunSchema = z.object({
  ...BaseFields,
  kind: z.literal("plumbing.run"),
  runType: z.enum(RUN_TYPES),
  points: z.array(Point2Schema).min(2),
  diameterMm: z.number().positive(),
  material: z.enum(PIPE_MATERIALS),
  fromId: z.string().optional(),
  toId: z.string().optional(),
  slopePercent: z.number().optional(),
  elevationMm: z.number(),
});

const PlumbingStackSchema = z.object({
  ...BaseFields,
  kind: z.literal("plumbing.stack"),
  position: Point2Schema,
  diameterMm: z.number().positive(),
  servesLevelIds: z.array(z.string()).min(1),
  heightMm: z.number().positive(),
});

registerElementSchema("plumbing.fixture", PlumbingFixtureSchema);
registerElementSchema("plumbing.run", PlumbingRunSchema);
registerElementSchema("plumbing.stack", PlumbingStackSchema);

export function isPlumbingFixture(el: { kind: string }): el is PlumbingFixtureElement {
  return el.kind === "plumbing.fixture";
}

export function isPlumbingRun(el: { kind: string }): el is PlumbingRunElement {
  return el.kind === "plumbing.run";
}

export function isPlumbingStack(el: { kind: string }): el is PlumbingStackElement {
  return el.kind === "plumbing.stack";
}
