// Compiled from src/en/formats.ts by scripts/compile.ts. Do not edit: change the source table and run `pnpm --filter @hearth/words compile`.
import type { CompiledMessage, Leaves } from "../../types";
import type source from "../../en/formats";

const table: Readonly<Record<Leaves<typeof source>, CompiledMessage>> = {
  "when.yesterday": ["yesterday at ",["time"]],
  "when.earlier": [["date"]," ",["time"]],
  "when.full": [["time"],", ",["day","selectordinal",{"one":["#","st"],"two":["#","nd"],"few":["#","rd"],"other":["#","th"]}]," ",["month"]," ",["year"]],
  "measure.metre": [["value"]," m"],
  "measure.square-metre": [["value"]," m²"],
  "measure.cubic-metre": [["value"]," m³"],
  "measure.millimetre": [["value"]," mm"],
  "measure.square-foot": [["value"]," ft²"],
  "measure.cubic-foot": [["value"]," ft³"],
  "measure.feet-inches": [["sign"],["feet"],"'-",["inches"],"\""],
  "measure.inches": [["sign"],["inches"],"\""],
};

export default table;
