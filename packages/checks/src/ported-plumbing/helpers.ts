/** The old plumbing check's tests, asked of the new one: a house in today's shape goes in, and its findings are read from the building the compiler makes of it (the plumbing networks are the compiler's product). */
import { architectureFindings, plumbingFindings } from "../index";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Issue } from "@hearth/engine/src/core/validation/types";

import { withWalls as fresh } from "../ported-helpers";

export const validatePlumbing = (model: HouseModel): Issue[] => plumbingFindings(fresh(model));
/** The architecture findings are asked here too: the old tests read both through one house. */
export const validateArchitecture = (model: HouseModel): Issue[] => architectureFindings(fresh(model));
export const validateClearances = (model: HouseModel): Issue[] => plumbingFindings(fresh(model)).filter((i) => (i.code ?? "").startsWith("plumbing.fixture.") && ["overlap", "crowded", "outside", "fit"].includes((i.code ?? "").split(".")[2] ?? ""));
