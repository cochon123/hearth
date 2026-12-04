/** Compares two dumps from findings-corpus.ts: which findings appear and which disappear, by code. */
import fs from "node:fs";
type Dump = { id: string; findings: { id: string; code: string | null; severity: string; blocking: boolean | null; elementIds: string[] }[] }[];
const [a, b] = process.argv.slice(2).map((f) => JSON.parse(fs.readFileSync(f!, "utf8")) as Dump);
const before = new Map(a!.map((r) => [r.id, r.findings]));
const appear: Record<string, { n: number; inputs: Set<string>; ex: string }> = {};
const gone: Record<string, { n: number; inputs: Set<string>; ex: string }> = {};
const changed: Record<string, number> = {};
let inputsChanged = 0;
for (const r of b!) {
  const was = new Map((before.get(r.id) ?? []).map((f) => [f.id, f]));
  const is = new Map(r.findings.map((f) => [f.id, f]));
  let any = false;
  for (const [id, f] of is) {
    const prior = was.get(id);
    if (!prior) {
      const e = (appear[f.code ?? id] ??= { n: 0, inputs: new Set(), ex: id });
      e.n += 1; e.inputs.add(r.id.split(" + ")[0]!); any = true;
    } else if (prior.severity !== f.severity || prior.blocking !== f.blocking) {
      changed[`${f.code}: ${prior.severity} -> ${f.severity}`] = (changed[`${f.code}: ${prior.severity} -> ${f.severity}`] ?? 0) + 1; any = true;
    }
  }
  for (const [id, f] of was) if (!is.has(id)) {
    const e = (gone[f.code ?? id] ??= { n: 0, inputs: new Set(), ex: id });
    e.n += 1; e.inputs.add(r.id.split(" + ")[0]!); any = true;
  }
  if (any) inputsChanged += 1;
}
const show = (title: string, o: typeof appear) => {
  console.log(`\n${title}`);
  for (const [code, e] of Object.entries(o).sort((x, y) => y[1].n - x[1].n)) console.log(`  ${code}: ${e.n} findings, in ${e.inputs.size} houses (${[...e.inputs].slice(0, 6).join(", ")}) e.g. ${e.ex}`);
};
console.log(`${b!.length} inputs, ${inputsChanged} with any change`);
show("APPEAR", appear);
show("DISAPPEAR", gone);
console.log("\nSEVERITY CHANGES", changed);
