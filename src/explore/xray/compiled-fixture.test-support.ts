/** Test-only fixtures pass through the app's existing compiler entrance. */
import { compile } from "@hearth/compiler";
import { importHouse } from "@hearth/model/adapter";
import { readVisit, readXray, type BuildXrayOptions } from "@hearth/scene";
import type { HouseModel } from "@/core/model/types";
import { compileHouse } from "@/editor/compile-view";
export function visitFixture(house: HouseModel) {
  const source = compileHouse({ compile, importHouse }, house);
  if (!source) throw new Error("Fixture failed to compile");
  return readVisit(source);
}
export function xrayFixture(house: HouseModel, options: BuildXrayOptions) {
  return readXray(visitFixture(house), { ...options, units: house.settings?.units ?? "metric" });
}
