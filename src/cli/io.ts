import fs from "node:fs";
import path from "node:path";
import { parseHouseModel } from "@/core/model/schema";
import type { HouseModel } from "@/core/model/types";

export const DEFAULT_HOUSE_FILE = "house.hearth.json";

export function resolveHousePath(file?: string): string {
  return path.resolve(process.cwd(), file && file.trim() ? file : DEFAULT_HOUSE_FILE);
}

export function loadHouse(filePath: string): HouseModel {
  if (!fs.existsSync(filePath)) {
    throw new Error(`No house file at ${filePath}. Run: hearth init`);
  }
  const text = fs.readFileSync(filePath, "utf8");
  const raw = JSON.parse(text) as unknown;
  const model = raw && typeof raw === "object" && "model" in raw && "v" in raw ? parseHouseModel((raw as { model: unknown }).model) : parseHouseModel(raw);
  return model;
}

export function saveHouse(filePath: string, model: HouseModel): void {
  fs.writeFileSync(filePath, `${JSON.stringify(model, null, 2)}\n`);
}

export function readStdin(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (c) => chunks.push(Buffer.from(c)));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

export function jsonOut(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
