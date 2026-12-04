/**
 * Findings that are read off the compiler's building instead of the house shape.
 *
 * The compiler and the checks sit above the engine (`@hearth/checks` reads `@hearth/compiler`, which reads the model, which reads the engine), so the engine cannot import them. A system whose
 * findings come from the building names itself here and asks for its reader; the checks package gives the reader when it is loaded (`provideBuildingReader`). A house is never checked by a
 * reader that is missing: asking for one that was not given is an error, so a program that forgot to load the checks fails loudly instead of reporting a clean house.
 */
import type { HouseModel } from "./model/types";
import type { Issue } from "./validation/types";

export type BuildingReader = (model: HouseModel) => Issue[];

const readers = new Map<string, BuildingReader>();

/** Give the reader for a system's findings. The checks package calls this once, as it loads. */
export function provideBuildingReader(systemId: string, reader: BuildingReader): void {
  readers.set(systemId, reader);
}

/** The system's findings, from whatever reader was given. Throws where none was. */
export function buildingFindings(systemId: string): BuildingReader {
  return (model) => {
    const reader = readers.get(systemId);
    if (!reader) throw new Error(`The ${systemId} check reads the compiler's building: load @hearth/checks before checking a house.`);
    return reader(model);
  };
}
