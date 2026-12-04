import type { ResolvedBuilding } from "@hearth/compiler";
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { validateArchitecture } from "./architecture";
import { validatePlumbing } from "./plumbing";
import { validateElectrical } from "./electrical";
import { validateHvac } from "./hvac";
import { validateFinishes } from "./finishes";
import { validateFurnishings } from "./furnishings";
import { routeIssues } from "./routes";
import { validateStructure } from "./structure";
import { CheckContext } from "./context";

/** The architecture findings for a resolved building: what is wrong with the walls, openings, rooms and stairs, read from the building alone. Its ids are the building's. */
export function check(building: ResolvedBuilding): Issue[] {
  return validateArchitecture(new CheckContext(building));
}

/** The plumbing findings for a resolved building, read from its pipe networks. Its ids are the building's. */
export function checkPlumbing(building: ResolvedBuilding): Issue[] {
  const c = new CheckContext(building);
  return [...validatePlumbing(c), ...routeIssues(c, "plumbing")];
}

/** The electrical findings for a resolved building, read from its electrical analyses. Its ids are the building's. */
export function checkElectrical(building: ResolvedBuilding): Issue[] {
  const c = new CheckContext(building);
  return [...validateElectrical(c), ...routeIssues(c, "electrical")];
}

/** The heating and cooling findings for a resolved building, read from its heating analyses and the walk of its ducts. Its ids are the building's. */
export function checkHvac(building: ResolvedBuilding): Issue[] {
  const c = new CheckContext(building);
  return [...validateHvac(c), ...routeIssues(c, "hvac")];
}

/** The finishes findings for a resolved building, read from its finishes analysis. Its ids are the building's. */
export function checkFinishes(building: ResolvedBuilding): Issue[] {
  return validateFinishes(new CheckContext(building));
}

/** The furniture findings for a resolved building, read from its furniture, rooms and fixtures. Its ids are the building's. */
export function checkFurnishings(building: ResolvedBuilding): Issue[] {
  return validateFurnishings(new CheckContext(building));
}

/** The structure findings for a resolved building, read from its structure product. Its ids are the building's. */
export function checkStructure(building: ResolvedBuilding): Issue[] {
  return validateStructure(new CheckContext(building));
}
