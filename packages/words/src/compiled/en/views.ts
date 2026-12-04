// Compiled from src/en/views.ts by scripts/compile.ts. Do not edit: change the source table and run `pnpm --filter @hearth/words compile`.
import type { CompiledMessage, Leaves } from "../../types";
import type source from "../../en/views";

const table: Readonly<Record<Leaves<typeof source>, CompiledMessage>> = {
  "three.role": "3D view",
  "three.name": "The house in 3D. Drag or use the arrow keys to turn it, scroll or press + and − to come closer.",
};

export default table;
