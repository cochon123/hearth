/** The old architecture check's tests, asked of the new one: a house in today's shape goes in, and its findings are read from the building the compiler makes of it. */
import { architectureFindings } from "../index";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Issue } from "@hearth/engine/src/core/validation/types";

/** A test edits one house in place; the app replaces the house at every edit, and a check is kept for the house object it was made for. So each ask is of a fresh object. */
const fresh = (model: HouseModel): HouseModel => ({ ...model, elements: { ...model.elements } });
export const validateArchitecture = (model: HouseModel): Issue[] => architectureFindings(fresh(model));
export const validateCirculation = (model: HouseModel): Issue[] => architectureFindings(fresh(model)).filter((i) => (i.code ?? i.id).startsWith("arch.circulation."));
export const validateSpatialCoordination = (model: HouseModel): Issue[] => architectureFindings(fresh(model)).filter((i) => (i.code ?? i.id).startsWith("arch.spatial.") || (i.code ?? i.id) === "arch.envelope.uncovered");
