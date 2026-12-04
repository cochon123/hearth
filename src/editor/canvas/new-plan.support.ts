import { expect } from "vitest";
import type * as compiler from "@hearth/compiler";
import type { HouseModel } from "@/core/model/types";

/** What these tests read of a house: the compiled house, the way the app asks for it. */
export async function made(house: HouseModel) {
  // the app loads the compiler and the importer once, and every reader asks `compiled-house` for it: here the same two modules, loaded the same way
  const { compiledHouseOf } = await import("@/editor/compiled-house");
  const c = await compiledHouseOf(house);
  expect(c, "the importer takes this house").not.toBeNull();
  return c!;
}

/** What the new plan says of the house: the figures on its strings and the size of the solid it cuts, in millimetres. */
export function newFigures(drawing: compiler.PlanDrawing): { figures: number[]; width: number; depth: number } {
  const figures = drawing.prims.filter((p) => p.role === "dim-figure").map((p) => Number((p as { text: string }).text)).filter(Number.isFinite);
  const pts = drawing.prims.filter((p) => p.layer === "cut").flatMap((p) => (p.t === "area" ? p.ring : p.t === "line" ? p.pts : []));
  const xs = pts.map((p) => p.x / 10), ys = pts.map((p) => p.y / 10);
  return { figures, width: Math.round(Math.max(...xs) - Math.min(...xs)), depth: Math.round(Math.max(...ys) - Math.min(...ys)) };
}
