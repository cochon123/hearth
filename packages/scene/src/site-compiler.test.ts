import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { compile } from "@hearth/compiler";
import { loadHouse } from "@hearth/compiler/testing";
import { buildSite } from "./site";
import { readVisit } from "./visit";
import { outsideNormal } from "./site-facts";

it("draws a native document's garden without an old house or id mapping, deterministically", () => {
  const building = compile(loadHouse("slice").head);
  const visit = readVisit({ building, oldIdOf: () => null, levelOfStorey: new Map() });
  const draw = () => buildSite(visit, { quality: "smooth", lite: true });
  const a = draw(), b = draw();
  try {
    const digest = (pieces: typeof a) => {
      const hash = createHash("sha256");
      for (const p of pieces) {
        hash.update(JSON.stringify([p.elementId, p.material]));
        const values = p.geometry.getAttribute("position").array;
        hash.update(Buffer.from(values.buffer, values.byteOffset, values.byteLength));
      }
      return hash.digest("hex");
    };
    expect(digest(a)).toBe(digest(b));
    for (const id of ["ground", "pavement", "street", "entrance-path"]) expect(a.some(p => p.elementId === `site:${id}`), id).toBe(true);
    expect(a.some(p => p.elementId.startsWith("site:garden"))).toBe(true);
    for (const p of a) expect(p.geometry.getAttribute("position").array.every(Number.isFinite)).toBe(true);
    for (const wall of visit.walls.filter(w => w.wallRole === "external")) {
      const n = outsideNormal(visit, wall);
      expect(Math.hypot(n.x, n.y)).toBeCloseTo(1, 10);
    }
  } finally { for (const p of [...a, ...b]) p.geometry.dispose(); }
});

it("keeps the garden identical when element IDs and collection order change", () => {
  const building = compile(loadHouse("slice").head);
  const draw = (renamed: boolean) => {
    const visit = readVisit({
      building, oldIdOf: id => renamed ? `renamed:${id}` : null, levelOfStorey: new Map(),
    });
    if (renamed) {
      visit.walls.reverse();
      visit.openings.reverse();
      visit.rooms.reverse();
    }
    return buildSite(visit, { quality: "smooth", lite: true });
  };
  const a = draw(false), b = draw(true);
  const landscape = (pieces: typeof a) => pieces
    .filter(p => /^site:(garden|grove|hedges|beds|bloom|distance|ground)/.test(p.elementId))
    .map(p => [p.elementId, createHash("sha256").update(Buffer.from(p.geometry.getAttribute("position").array.buffer)).digest("hex")]);
  try {
    expect(landscape(a).length).toBeGreaterThan(5);
    expect(landscape(a)).toEqual(landscape(b));
  } finally {
    for (const piece of [...a, ...b]) piece.geometry.dispose();
  }
});
