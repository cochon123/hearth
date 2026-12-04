/**
 * The three houses of the model's slice, as the saved files the model's `slice:export` writes (`pnpm --filter @hearth/model slice:export <dir>`; copied into
 * `fixtures/`). They are read through the model's public `load`, so the compiler never reaches into the model's own files to get a house.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, type Doc, type History } from "@hearth/model";

const here = dirname(fileURLToPath(import.meta.url));

export const SLICE_HOUSES = ["slice", "courtyard", "void"] as const;
export type SliceHouse = (typeof SLICE_HOUSES)[number];

export function loadHouse(name: SliceHouse): History {
  const r = load(readFileSync(join(here, "..", "fixtures", `${name}.hearth`), "utf8"), { verify: "full" });
  if (!r.ok) throw new Error(`fixture ${name}: ${JSON.stringify(r.fault)}`);
  return r.history;
}

export const loadDoc = (name: SliceHouse): Doc => loadHouse(name).head;
