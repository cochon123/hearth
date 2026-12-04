/**
 * Houses with finishes chosen against the grain, for holding the finishes check to the old one where the real houses give it nothing to say: a wet room floored in oak or microcement, a wet room's
 * walls painted, the faces of every outside wall painted, and finishes put where they cannot go. Each is made from a house in today's shape by putting finish elements on it, the way the old
 * house held them.
 */
import type { HouseElement, RoomElement, WallElement } from "@hearth/engine/src/core/model/elements";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { FinishElement } from "@hearth/engine/src/systems/finishes/types";

export type StressName = "wet-floors" | "wet-walls" | "outside-faces" | "misplaced";
export const STRESSES: StressName[] = ["wet-floors", "wet-walls", "outside-faces", "misplaced"];
const WET = new Set(["bathroom", "powder", "laundry"]);

export function stressed(model: HouseModel, name: StressName): HouseModel {
  const elements: Record<string, HouseElement> = { ...model.elements };
  const put = (hostId: string, levelId: string, surface: FinishElement["surface"], materialId: string, extra: Partial<FinishElement> = {}) => {
    const id = `fin.${hostId}.${surface}`;
    elements[id] = { id, kind: "finishes.finish", systemId: "finishes", levelId, hostId, surface, materialId, ...extra } as unknown as HouseElement;
  };
  const all = Object.values(model.elements);
  const rooms = all.filter((e): e is RoomElement => e.kind === "room").sort((a, b) => (a.id < b.id ? -1 : 1));
  const walls = all.filter((e): e is WallElement => e.kind === "wall").sort((a, b) => (a.id < b.id ? -1 : 1));
  if (name === "wet-floors") rooms.filter((r) => WET.has(r.roomType)).forEach((r, i) => put(r.id, r.levelId, "floor", i % 2 === 0 ? "wood-oak" : "microcement"));
  if (name === "wet-walls") {
    rooms.filter((r) => WET.has(r.roomType)).forEach((r, i) => {
      put(r.id, r.levelId, "walls", i % 2 === 0 ? "paint-matte" : "tile-subway", i % 2 === 0 ? {} : { upToMm: 900 });
    });
    // the faces of the walls round the first wet room, painted
    for (const w of walls.slice(0, 40)) if (w.wallRole !== "external") put(w.id, w.levelId, "left", "paint-matte");
  }
  if (name === "outside-faces") for (const w of walls) if (w.wallRole === "external") { put(w.id, w.levelId, "left", "paint-matte"); put(w.id, w.levelId, "right", i(w.id) ? "paint-matte" : "render-smooth"); }
  if (name === "misplaced") {
    const roofs = all.filter((e) => e.kind === "roof");
    for (const r of roofs.slice(0, 2)) put(r.id, r.levelId, "covering", "carpet");
    for (const r of rooms.slice(0, 3)) put(r.id, r.levelId, "ceiling", "wood-oak");
    for (const w of walls.slice(0, 3)) put(w.id, w.levelId, "right", "carpet");
    for (const d of all.filter((e) => e.kind === "door").slice(0, 2)) put(d.id, d.levelId, "frame", "carpet");
  }
  return { ...model, elements };
}
const i = (id: string): boolean => id.length % 2 === 0;
