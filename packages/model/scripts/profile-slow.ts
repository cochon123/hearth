/**
 * pnpm exec tsx packages/model/scripts/profile-slow.ts [--top N] [--only labelPrefix]
 *
 * Which houses are slow to open on the history, and in which part: the import (`importHouse`), the shape of the head (`toEngine`), and the part of `toEngine` that is faces (`facesOf` for every
 * storey) against the rest. Houses by hash, milliseconds only. Run it under `node --cpu-prof` for where the time goes inside.
 */
import { discover } from "./sources";
import { importHouse } from "../src/adapter/import";
import { toEngine } from "../src/adapter/engine";
import { facesOf } from "../src/faces";

const args = process.argv.slice(2);
const top = Number(args.includes("--top") ? args[args.indexOf("--top") + 1] : 6);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1]! : "";
const t = (): number => performance.now();
const rows: { label: string; elements: number; walls: number; storeys: number; imp: number; derive: number; faces: number }[] = [];
for (const s of discover()) {
  if (only && !s.label.startsWith(only)) continue;
  let t0 = t();
  const r = importHouse(s.house, { snapMm: 60 });
  const imp = t() - t0;
  if (!r.ok) continue;
  const doc = r.history.head;
  t0 = t();
  toEngine(doc, { stamp: s.house.createdAt, id: s.house.id });
  const derive = t() - t0;
  t0 = t();
  for (const st of Object.keys(doc.storeys)) facesOf(doc, st as never);
  const faces = t() - t0;
  rows.push({ label: s.label, elements: Object.keys(s.house.elements).length, walls: Object.keys(doc.walls).length, storeys: Object.keys(doc.storeys).length, imp, derive, faces });
}
const r1 = (n: number) => Math.round(n * 10) / 10;
const show = (name: string, key: "imp" | "derive") => {
  console.log(`\nslowest ${name}:`);
  for (const r of [...rows].sort((a, b) => b[key] - a[key]).slice(0, top)) console.log(`  ${r.label.slice(0, 16).padEnd(16)} ${String(r.elements).padStart(5)} elements ${String(r.walls).padStart(4)} walls ${r.storeys} storeys | import ${String(r1(r.imp)).padStart(7)} ms | toEngine ${String(r1(r.derive)).padStart(7)} ms | faces alone (warm) ${r1(r.faces)} ms`);
};
show("to open (import)", "imp");
show("to derive the shape (toEngine)", "derive");
