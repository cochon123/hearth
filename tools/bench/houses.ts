import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { createEmptyHouse } from "@/core/samples/empty"
import { createNotASquareHouse } from "@/core/samples/not-a-square"
import { createSampleHouse } from "@/core/samples/two-storey"
import type { HouseModel } from "@/core/model/types"
import type { StartHouse } from "./types"

export const HOUSES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "houses")

const FIXED_TIME = "2026-01-01T00:00:00.000Z"

/** A fresh copy of the starting house, identical on every run. */
export function loadStartHouse(start: StartHouse): HouseModel {
  if (start === "empty") return createEmptyHouse(FIXED_TIME)
  if (start === "sample") return createSampleHouse(FIXED_TIME)
  if (start === "not-a-square") return createNotASquareHouse(FIXED_TIME)
  const file = path.isAbsolute(start.file) ? start.file : path.join(HOUSES_DIR, start.file)
  return JSON.parse(readFileSync(file, "utf8")) as HouseModel
}

export function startLabel(start: StartHouse): string {
  return typeof start === "string" ? start : start.file
}
