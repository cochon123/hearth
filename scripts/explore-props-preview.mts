/** Offline visual proof: pnpm exec tsx scripts/explore-props-preview.mts */
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { Box3, Color, Vector3 } from "three";
import { allPreviewObjects, buildProps, previewContext } from "../src/explore/props/fixtures";
import { clearPropGeometryCache } from "@hearth/look/props/shapes";
import { naturalColor } from "@hearth/look/textures";
import { buildSampleHouse } from "../packages/engine/src/systems/sample";
import { createFinishResolver } from "../packages/engine/src/systems/finishes/resolve";
import type { HouseElement } from "../packages/engine/src/core/model/elements";
import type { ExplorePiece, LookId } from "../src/explore/contracts";

const qualityArg = process.argv.find((arg) => arg.startsWith("--quality="))?.slice(10);
const quality = qualityArg === "smooth" ? qualityArg : "beautiful";
const ctx = previewContext(quality);
let objects: HouseElement[] = allPreviewObjects();

const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
if (only) objects = objects.filter((el) => only.split(",").includes(el.id.replace("preview:", "")));
const cols = only ? Math.min(objects.length, 3) : 7, tileW = only ? 520 : 260, tileH = only ? 460 : 236;
const outputPath = only ? "/tmp/hearth-explore/props-detail.png" : "/tmp/hearth-explore/props.png";
const width = cols * tileW, height = Math.ceil(objects.length / cols) * tileH;
const rgba = new Uint8Array(width * height * 4);
for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 238; rgba[i + 1] = 234; rgba[i + 2] = 227; rgba[i + 3] = 255; }
const zbuffer = new Float32Array(width * height).fill(-Infinity);
const back = process.argv.includes("--back");
const eye = new Vector3(4, 3, back ? -5 : 5).normalize();
const right = new Vector3(eye.z, 0, -eye.x).normalize();
const up = new Vector3().crossVectors(eye, right).normalize();
const light = new Vector3(-0.4, 1, 0.8).normalize();
const colors: Partial<Record<LookId, string>> = {
  bedding: "#f1ece1", "ceramic-sanitary": "#f8f7f2", chrome: "#bdc9ca", "glass-window": "#c8dee0", "glass-frosted": "#bcced0", mirror: "#a4bec5", "plastic-white": "#efeee9", "plastic-dark": "#30363c", rubber: "#272d30", screen: "#243344", lampshade: "#f7ddb0", "emissive-warm": "#ffc873", foliage: "#4f7550", soil: "#514539", books: "#ab7360", water: "#9cc9c8",
};
function pixel(x: number, y: number, r: number, g: number, b: number): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = (y * width + x) * 4; rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b;
}
// A small built-in bitmap alphabet keeps labels independent of installed fonts.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789- :()";
const glyphs = [
  "0111010001111111000110001", "1111010001111101000111110", "0111110000100001000001111", "1111010001100011000111110", "1111110000111101000011111", "1111110000111101000010000", "0111110000101111000101111", "1000110001111111000110001", "1111100100001000010011111", "0011100010000101001001100", "1000110010111001001010001", "1000010000100001000011111", "1000111011101011000110001", "1000111001101011001110001", "0111010001100011000101110", "1111010001111101000010000", "0111010001101011001001101", "1111010001111101001010001", "0111110000011100000111110", "1111100100001000010000100", "1000110001100011000101110", "1000110001100010101000100", "1000110001101011101110001", "1000101010001000101010001", "1000101010001000010000100", "1111100010001000100011111",
  "0111010001101011000101110", "0010001100001000010001110", "0111010001000100010011111", "1111000001011100000111110", "1001010010111110001000010", "1111110000111100000111110", "0111010000111101000101110", "1111100010001000100001000", "0111010001011101000101110", "0111010001011110000101110", "0000000000111110000000000", "0000000000000000000000000", "0000000100000000010000000", "0001000100001000010000010", "0100000100001000010001000",
];
function label(text: string, x: number, y: number, scale = 2): void {
  let cursor = x;
  for (const ch of text.toUpperCase()) {
    const glyph = glyphs[alphabet.indexOf(ch)] ?? glyphs[37]!;
    for (let row = 0; row < 5; row += 1) for (let col = 0; col < 5; col += 1) if (glyph[row * 5 + col] === "1") for (let dy = 0; dy < scale; dy += 1) for (let dx = 0; dx < scale; dx += 1) pixel(cursor + col * scale + dx, y + row * scale + dy, 68, 67, 63);
    cursor += 6 * scale;
  }
}
function raster(pieces: ExplorePiece[], col: number, row: number, underside = false): void {
  eye.set(4, underside ? -3 : 3, back ? -5 : 5).normalize();
  right.set(eye.z, 0, -eye.x).normalize();
  up.crossVectors(eye, right).normalize();
  const bounds = new Box3();
  for (const piece of pieces) { piece.geometry.computeBoundingBox(); bounds.union(piece.geometry.boundingBox!); }
  if (bounds.isEmpty()) { label("INVISIBLE SERVICE", col * tileW + 25, row * tileH + 100, 1); return; }
  const center = bounds.getCenter(new Vector3());
  const projected = [];
  for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) { const p = new Vector3(x, y, z).sub(center); projected.push([p.dot(right), p.dot(up)]); }
  const spanX = Math.max(...projected.map((p) => p[0]!)) - Math.min(...projected.map((p) => p[0]!));
  const spanY = Math.max(...projected.map((p) => p[1]!)) - Math.min(...projected.map((p) => p[1]!));
  const scale = Math.min((tileW - 36) / spanX, (tileH - 55) / spanY);
  const cx = col * tileW + tileW / 2, cy = row * tileH + tileH * 0.47;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), ab = new Vector3(), ac = new Vector3();
  for (const piece of pieces) {
    const geometry = piece.geometry, positions = geometry.getAttribute("position");
    const count = geometry.index?.count ?? positions.count;
    const color = new Color(piece.material.color ?? colors[piece.material.look] ?? naturalColor(piece.material.look));
    // Color returns linear components; export back in display space.
    color.convertLinearToSRGB();
    for (let i = 0; i < count; i += 3) {
      a.fromBufferAttribute(positions, geometry.index?.getX(i) ?? i).sub(center);
      b.fromBufferAttribute(positions, geometry.index?.getX(i + 1) ?? i + 1).sub(center);
      c.fromBufferAttribute(positions, geometry.index?.getX(i + 2) ?? i + 2).sub(center);
      n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
      if (n.dot(eye) <= 0) continue;
      const ax = cx + a.dot(right) * scale, ay = cy - a.dot(up) * scale, az = a.dot(eye);
      const bx = cx + b.dot(right) * scale, by = cy - b.dot(up) * scale, bz = b.dot(eye);
      const cx2 = cx + c.dot(right) * scale, cy2 = cy - c.dot(up) * scale, cz = c.dot(eye);
      const det = (by - cy2) * (ax - cx2) + (cx2 - bx) * (ay - cy2);
      if (Math.abs(det) < 1e-9) continue;
      const shade = piece.material.look === "emissive-warm" ? 1 : 0.55 + 0.45 * Math.max(0, n.dot(light));
      const rgb = [color.r, color.g, color.b].map((v) => Math.round(v * 255 * shade));
      const minX = Math.max(col * tileW, Math.floor(Math.min(ax, bx, cx2))), maxX = Math.min((col + 1) * tileW - 1, Math.ceil(Math.max(ax, bx, cx2)));
      const minY = Math.max(row * tileH, Math.floor(Math.min(ay, by, cy2))), maxY = Math.min((row + 1) * tileH - 26, Math.ceil(Math.max(ay, by, cy2)));
      for (let y = minY; y <= maxY; y += 1) for (let x = minX; x <= maxX; x += 1) {
        const u = ((by - cy2) * (x + 0.5 - cx2) + (cx2 - bx) * (y + 0.5 - cy2)) / det;
        const v = ((cy2 - ay) * (x + 0.5 - cx2) + (ax - cx2) * (y + 0.5 - cy2)) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = u * az + v * bz + (1 - u - v) * cz, ix = y * width + x;
        if (z <= zbuffer[ix]!) continue;
        zbuffer[ix] = z; pixel(x, y, rgb[0]!, rgb[1]!, rgb[2]!);
      }
    }
  }
}
const counts: { name: string; triangles: number }[] = [];
for (let i = 0; i < objects.length; i += 1) {
  const object = objects[i]!;
  ctx.model.elements = { [object.id]: object };
  ctx.finishes = createFinishResolver(ctx.model);
  const built = buildProps(ctx);
  const underside = object.kind === "electrical.device" && ["ceiling-light", "recessed-light", "pendant", "fan", "smoke-detector", "co-detector"].includes(object.deviceType) || object.kind === "hvac.register" && object.registerType.endsWith("ceiling");
  raster(built.pieces, i % cols, Math.floor(i / cols), underside);
  const name = object.id.replace("preview:", "");
  counts.push({ name, triangles: built.pieces.reduce((n, p) => n + p.geometry.getAttribute("position").count / 3, 0) });
  label(name, (i % cols) * tileW + 12, Math.floor(i / cols) * tileH + tileH - 23, name.length > 18 ? 1 : 2);
  built.pieces.forEach((p) => p.geometry.dispose());
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) { crc ^= b; for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const payload = Buffer.concat([Buffer.from(type), data]);
  const header = Buffer.alloc(4); header.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(payload));
  return Buffer.concat([header, payload, crc]);
}
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
const scanlines = Buffer.alloc(height * (width * 4 + 1));
for (let y = 0; y < height; y += 1) scanlines.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
mkdirSync("/tmp/hearth-explore", { recursive: true });
writeFileSync(outputPath, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(scanlines)), chunk("IEND", Buffer.alloc(0))]));
console.log(`Largest objects: ${JSON.stringify(counts.sort((a, b) => b.triangles - a.triangles).slice(0, 4))}`);
console.log(`Rendered ${objects.length} catalogue objects to ${outputPath}`);
const sample = buildSampleHouse();
const finishes = createFinishResolver(sample);
clearPropGeometryCache();
const start = performance.now();
const result = sample.levels.map((level) => buildProps({ model: sample, level, finishes, quality: "beautiful" }));
const elapsed = performance.now() - start;
console.log(`Sample cold build: ${elapsed.toFixed(2)} ms; ${result.reduce((sum, r) => sum + r.pieces.reduce((n, p) => n + p.geometry.getAttribute("position").count / 3, 0), 0)} triangles; ${result.reduce((n, r) => n + r.pieces.length, 0)} pieces`);
result.forEach((r) => r.pieces.forEach((p) => p.geometry.dispose()));
clearPropGeometryCache();
