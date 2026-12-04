/** The old electrical check's tests, asked of the new one: a house in today's shape goes in, and its findings are read from the building the compiler makes of it. */
import { electricalFindings } from "../index";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { withWalls } from "../ported-helpers";

export const validateElectrical = (model: HouseModel): Issue[] => electricalFindings(withWalls(model));
