/**
 * The engine with no screen: load a sample house, make one change the way the
 * AI does, run every check and take the measurements. Imports only this package.
 *
 *   cd packages/engine && ../../node_modules/.bin/tsx scripts/headless-demo.ts
 */
import { runAllValidation } from "@/core/registry";
import { collectQuantities } from "@/core/quantities";
import { countBySeverity } from "@/core/validation";
import { isRoom } from "@/core/model/guards";
import { ANALYSIS_SYSTEMS } from "@/systems/analysis-registry";
import { buildDefaultHouse } from "@/systems/sample";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";

const house = buildDefaultHouse();
const rooms = Object.values(house.elements).filter(isRoom);
console.log(`loaded   "${house.name}": ${house.levels.length} storeys, ${rooms.length} rooms, ${Object.keys(house.elements).length} elements`);

const executor = new HeadlessExecutor({ model: structuredClone(house) });
console.log(`actions  ${executor.specs().flatMap((ns) => ("tools" in ns ? ns.tools : [ns])).length} offered to the AI`);
const storeys = executor.model.levels.length;
const result = await executor.run("house_add_level", { name: "Attic", elevationMm: 5600, heightMm: 2400, order: storeys });
console.log(`change   ${result.ok ? "ok" : "failed"}: ${result.text} (storeys ${storeys} -> ${executor.model.levels.length})`);

const issues = runAllValidation(executor.model, ANALYSIS_SYSTEMS);
const counts = countBySeverity(issues);
console.log(`checks   ${ANALYSIS_SYSTEMS.length} systems, ${issues.length} findings`, counts);
const quantities = collectQuantities(executor.model);
console.log(`measured ${quantities.length} quantity lines; first: ${quantities[0]?.label} ${quantities[0]?.quantity} ${quantities[0]?.unit}`);
