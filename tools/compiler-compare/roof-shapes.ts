/**
 * The compiler's roofs over outlines that are not convex, seen from above, each plane shaded by its height (light high, dark low) with the edges where planes meet drawn:
 * hips over corners that turn in, valleys over corners that turn out, the yard of a courtyard left open.
 *
 *   tsx tools/compiler-compare/roof-shapes.ts <out.png>
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "../../packages/compiler/src/index";
import { FRAME, house, L, PLUS, T, U, YARD } from "../../packages/compiler/scripts/shapes";
import { loadDoc } from "../../packages/compiler/src/houses";

const out = resolve(process.argv[2] ?? "roof-shapes.png");
const cases: [string, ReturnType<typeof compile>][] = [
  ["an L", compile(house(L, "hip"))],
  ["a T", compile(house(T, "hip"))],
  ["a U", compile(house(U, "hip"))],
  ["a plus", compile(house(PLUS, "hip"))],
  ["a courtyard", compile(house(FRAME, "hip", [YARD]))],
  ["a rectangle, gable", compile(house([[0, 0], [10000, 0], [10000, 7000], [0, 7000]], "gable"))],
];
void loadDoc;
const panels = cases.map(([name, b]) => {
  const roof = b.roofs[0]!;
  const planes = roof.planes;
  const all = planes.flatMap((p) => p.ring);
  const x0 = Math.min(...all.map((p) => p.x)) / 10, x1 = Math.max(...all.map((p) => p.x)) / 10;
  const y0 = Math.min(...all.map((p) => p.y)) / 10, y1 = Math.max(...all.map((p) => p.y)) / 10;
  const zs = all.map((p) => p.z - roof.eave);
  const zmax = Math.max(...zs, 1);
  const shade = (z: number) => { const v = Math.round(70 + 170 * (z / zmax)); return `rgb(${v},${Math.round(v * 0.93)},${Math.round(v * 0.85)})`; };
  const polys = planes.map((p) => { const mean = p.ring.reduce((n, q) => n + q.z - roof.eave, 0) / p.ring.length; return `<polygon points="${p.ring.map((q) => `${q.x / 10},${q.y / 10}`).join(" ")}" fill="${shade(mean)}" stroke="#222" stroke-width="${(x1 - x0) / 300}" stroke-linejoin="round"/>`; }).join("");
  const pad = (x1 - x0) * 0.06;
  return `<div class="p"><h3>${name}: ${planes.length} planes, highest ${Math.round(zmax / 10)} mm over the eaves</h3><svg viewBox="${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}" width="460" height="330" preserveAspectRatio="xMidYMid meet">${polys}</svg></div>`;
});
const dir = mkdtempSync(join(tmpdir(), "roofs-"));
const html = join(dir, "r.html");
writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:13px Helvetica,Arial,sans-serif;background:#fff}.g{display:grid;grid-template-columns:repeat(3,1fr)}.p{padding:6px 10px}h3{margin:4px 0;font-weight:600}</style><div class="g">${panels.join("")}</div>`);
execFileSync(process.env.CHROME ?? "google-chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", `--user-data-dir=${join(dir, "p")}`, `--screenshot=${out}`, "--window-size=1440,760", `file://${html}`], { stdio: "ignore", timeout: 60_000 });
console.log(out);
