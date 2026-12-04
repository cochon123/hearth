/**
 * pnpm exec tsx packages/model/scripts/live-cost.ts [--houses prefix,...]
 *
 * What the house on the history costs the studio (stage 4): for every house a machine has, the time to open it (the importer), to apply one edit (the reducer, the translation, the commit and the shape
 * derived again), to undo it, and to write and read the file; and how many of the edits were followed one operation at a time rather than ending in a logged break. Counts and milliseconds only;
 * houses by hash.
 */
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { isWall } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { discover } from "./sources";
import { applyCommands, loadLive, openOld, saveLive, undoLive } from "../src/adapter/live";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;
const args = process.argv.slice(2);
const only = (args.includes("--houses") ? args[args.indexOf("--houses") + 1]! : "").split(",").filter(Boolean);
const AT = "2026-01-01T00:00:00.000Z";
const t = (): number => performance.now();
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;
const r1 = (n: number): number => Math.round(n * 10) / 10;

const rows: { label: string; elements: number; open: number; edit: number; undo: number; save: number; load: number; bytes: number; outcome: string; broke?: string }[] = [];
for (const s of discover()) {
  const kind = s.label.split(":")[0]!;
  if (only.length > 0 && !only.includes(kind)) continue;
  let t0 = t();
  const o = openOld(s.house);
  const open = t() - t0;
  if (!o.ok) {
    rows.push({ label: s.label, elements: Object.keys(s.house.elements).length, open, edit: 0, undo: 0, save: 0, load: 0, bytes: 0, outcome: "not opened" });
    continue;
  }
  const live = o.live;
  const wall = (Object.values(live.model.elements) as { id: string; kind: string; levelId: string; a: { x: number; y: number }; b: { x: number; y: number } }[]).filter((e) => isWall(e as never)).sort((a, b) => Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y))[0];
  let edit = 0;
  let undo = 0;
  let outcome = "no wall";
  let broke: string | undefined;
  let after = live;
  if (wall) {
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    t0 = t();
    const r = applyCommands(live, [{ type: "architecture.addWindow", payload: { id: "cost-window", levelId: wall.levelId, wallId: wall.id, offsetMm: len / 2, widthMm: 700 } }], reduce, { label: "Add a window", at: AT });
    edit = t() - t0;
    outcome = r.record?.outcome ?? "unchanged";
    broke = r.record?.broke;
    after = r.live;
    t0 = t();
    undoLive(after, AT);
    undo = t() - t0;
  }
  t0 = t();
  const text = saveLive(after);
  const save = t() - t0;
  t0 = t();
  loadLive(text);
  const load = t() - t0;
  rows.push({ label: s.label, elements: Object.keys(live.model.elements).length, open, edit, undo, save, load, bytes: text.length, outcome, ...(broke ? { broke } : {}) });
}
const done = rows.filter((r) => r.outcome !== "not opened");
console.log(`houses ${rows.length}; opened ${done.length}; not opened ${rows.length - done.length}`);
const by = new Map<string, number>();
for (const r of done) by.set(r.broke ? `broke:${r.broke}` : r.outcome, (by.get(r.broke ? `broke:${r.broke}` : r.outcome) ?? 0) + 1);
console.log(`one window added to the longest wall: ${[...by].map(([k, n]) => `${k} ${n}`).join(", ")}`);
for (const [name, key] of [["open", "open"], ["edit", "edit"], ["undo", "undo"], ["save", "save"], ["load", "load"]] as const) {
  const xs = done.map((r) => r[key]);
  console.log(`${name.padEnd(5)} median ${r1(median(xs))} ms, worst ${r1(Math.max(...xs))} ms`);
}
console.log(`file: median ${Math.round(median(done.map((r) => r.bytes)) / 1024)} KB, largest ${Math.round(Math.max(...done.map((r) => r.bytes)) / 1024)} KB`);
const slow = [...done].sort((a, b) => b.edit - a.edit).slice(0, 5);
console.log("slowest edits: " + slow.map((r) => `${r.label.slice(0, 14)} ${r.elements} elements ${r1(r.edit)} ms`).join("; "));
