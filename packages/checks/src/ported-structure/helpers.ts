/** The old structure check's tests, asked of the new one: a house in today's shape goes in, and its findings are read from the structure product of the building the compiler makes of it. */
import { structureFindings } from "../index";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Issue } from "@hearth/engine/src/core/validation/types";

/** Each ask is of a fresh object: the app replaces the house at every edit, and a check is kept for the house object it was made for. */
export const validateStructure = (model: HouseModel): Issue[] => structureFindings({ ...model });
export const validateLoadPath = (model: HouseModel): Issue[] => validateStructure(model).filter((i) => (i.code ?? "").startsWith("struct.loadpath."));
