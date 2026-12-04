import { buildSite, readVisit } from "@hearth/scene";
import { mkdir, writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { buildSampleHouse } from "../packages/engine/src/systems/sample";
import { createFinishResolver } from "../packages/engine/src/systems/finishes/resolve";
import { buildArchitecture } from "../src/explore/build/architecture";
import type { ExplorePiece, LookId } from "../src/explore/contracts";
import { compiledFor } from "../src/explore/build/compiled-sync";

// Run with pnpm exec tsx scripts/explore-geometry-preview.mts.
const model = buildSampleHouse("2026-10-06T00:00:00Z");
const finishes = createFinishResolver(model);
const compiled = compiledFor(model);
const start = performance.now();
const groups = model.levels.map(level => ({ name: level.id, pieces: buildArchitecture({ model, level, finishes, quality: "smooth", compiled }) }));
groups.push({ name: "site", pieces: buildSite(readVisit(compiled), { quality: "smooth" }) });
const ms = performance.now() - start;
const directory = "/tmp/hearth-explore";
await mkdir(directory, { recursive: true });
let total = 0;
for (const group of groups) {
  let obj = "# Hearth Explore: metres, baked transforms, material groups\n"; let offset = 1;
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (const piece of group.pieces) {
    obj += `g ${piece.elementId.replace(/[^\w-]/g, "_")}_${piece.surface ?? piece.layer}_${piece.material.look}\n`;
    const p = piece.geometry.getAttribute("position"); const n = piece.geometry.getAttribute("normal"); const uv = piece.geometry.getAttribute("uv");
    for (let i = 0; i < p.count; i++) {
      obj += `v ${p.getX(i)} ${p.getY(i)} ${p.getZ(i)}\n`;
      for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis]!, p.getComponent(i, axis)); max[axis] = Math.max(max[axis]!, p.getComponent(i, axis)); }
    }
    for (let i = 0; i < uv.count; i++) obj += `vt ${uv.getX(i)} ${uv.getY(i)}\n`;
    for (let i = 0; i < n.count; i++) obj += `vn ${n.getX(i)} ${n.getY(i)} ${n.getZ(i)}\n`;
    for (let i = 0; i < p.count; i += 3) obj += `f ${[0, 1, 2].map(k => `${offset + i + k}/${offset + i + k}/${offset + i + k}`).join(" ")}\n`;
    offset += p.count;
  }
  const triangles = (offset - 1) / 3; total += triangles;
  console.log(`${group.name}: ${group.pieces.length} pieces; ${triangles} triangles; bounds ${min.map(n => n.toFixed(2))} → ${max.map(n => n.toFixed(2))}`);
  await writeFile(`${directory}/${group.name}.obj`, obj);
}
console.log(`All architecture + site: ${ms.toFixed(1)} ms; ${total} triangles`);
const house = groups.filter(g => g.name !== "site").flatMap(g => g.pieces);
const yard = groups.find(g => g.name === "site")!.pieces;
await writeFile(`${directory}/top.png`, render(groups[0]!.pieces.filter(p => p.layer !== "ceiling" && p.layer !== "roof"), true));
await writeFile(`${directory}/ground-interior.png`, render(groups[0]!.pieces.filter(p => p.layer !== "ceiling" && p.layer !== "roof"), false));
await writeFile(`${directory}/three-quarter.png`, render(house.concat(yard), false));
console.log(`OBJ and orthographic QA images: ${directory}`);
for (const group of groups) group.pieces.forEach(p => p.geometry.dispose());

function render(pieces: ExplorePiece[], top: boolean): Buffer {
  const width = 1000; const height = 750;
  const pixels = Buffer.alloc(width * height * 4); const depths = new Float64Array(width * height).fill(-Infinity);
  for (let i = 0; i < width * height; i++) pixels.set([224, 229, 226, 255], i * 4);
  const project = (x: number, y: number, z: number) => top
    ? [(x - 6) * 63 + width / 2, (z - 4.25) * 63 + height / 2, y]
    : [(x - z - 1.75) * 28 + width / 2, ((x + z - 10.25) * 0.45 - y) * 28 + height / 2 + 80, y + (x + z) * 0.6];
  const palette: Partial<Record<LookId, string>> = { grass: "#68894e", foliage: "#476d3a", asphalt: "#444950", paving: "#c0b8a6", "glass-window": "#9fbac6", skirting: "#f0ede6", "wall-core": "#e1ddd3" };
  for (const piece of pieces) {
    const p = piece.geometry.getAttribute("position"); const n = piece.geometry.getAttribute("normal");
    const color = piece.material.color ?? (palette[piece.material.look] ?? "#b4a08a");
    const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    for (let i = 0; i < p.count; i += 3) {
      const nx = n.getX(i); const ny = n.getY(i); const nz = n.getZ(i);
      if (top ? ny <= 0.001 : ny + 0.6 * (nx + nz) <= 0) continue;
      const [a, b, c] = [0, 1, 2].map(k => project(p.getX(i + k), p.getY(i + k), p.getZ(i + k))) as [number[], number[], number[]];
      const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
      if (Math.abs(area) < 0.00001) continue;
      const x0 = Math.max(0, Math.floor(Math.min(a[0]!, b[0]!, c[0]!))); const x1 = Math.min(width - 1, Math.ceil(Math.max(a[0]!, b[0]!, c[0]!)));
      const y0 = Math.max(0, Math.floor(Math.min(a[1]!, b[1]!, c[1]!))); const y1 = Math.min(height - 1, Math.ceil(Math.max(a[1]!, b[1]!, c[1]!)));
      const light = 0.5 + 0.5 * Math.max(0, ny * 0.85 - nx * 0.35 - nz * 0.4);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5; const py = y + 0.5;
        const wa = ((b[0]! - px) * (c[1]! - py) - (b[1]! - py) * (c[0]! - px)) / area;
        const wb = ((c[0]! - px) * (a[1]! - py) - (c[1]! - py) * (a[0]! - px)) / area; const wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const depth = wa * a[2]! + wb * b[2]! + wc * c[2]!; const index = y * width + x;
        if (depth <= depths[index]!) continue;
        depths[index] = depth;
        pixels.set([Math.round(rgb[0]! * light), Math.round(rgb[1]! * light), Math.round(rgb[2]! * light), 255], index * 4);
      }
    }
  }
  return png(width, height, pixels);
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function png(width: number, height: number, pixels: Buffer): Buffer {
  const chunk = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind), data]); const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const scanlines = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(scanlines, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(scanlines)), chunk("IEND", Buffer.alloc(0))]);
}
