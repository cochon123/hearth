import fs from "node:fs";
import { parseRehearsalJsonl, type RehearsalEvent } from "./parse";

export function loadRehearsalFile(file: string): RehearsalEvent[] {
  return parseRehearsalJsonl(fs.readFileSync(file, "utf8"));
}
