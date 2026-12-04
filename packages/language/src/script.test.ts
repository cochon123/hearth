import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { modelToDoc } from "./doc";
import { runScript } from "./script";

const doc = () => modelToDoc(buildSampleHouse("2026-01-01T00:00:00.000Z"));

describe("scripts in the sandbox", () => {
  it("answers a free question: every bedroom window and its height above the ground", async () => {
    const out = await runScript(
      doc(),
      `return house.find("window").map(w => ({ window: w.handle, rooms: house.roomsOf(w).map(r => r.name), aboveGroundMm: house.heightAboveGroundMm(w) }))
        .filter(w => w.rooms.some(n => /bedroom/i.test(n)));`,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const rows = out.result as { window: string; rooms: string[]; aboveGroundMm: number }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.rooms.some((n) => /bedroom/i.test(n)) && r.aboveGroundMm >= 900)).toBe(true);
    expect(out.changed).toBe(false);
  });

  it("returns a changed document only when the script changed something", async () => {
    const out = await runScript(doc(), `const w = house.find("window")[0]; w.widthMm = 1500; return w.handle;`);
    expect(out.ok && out.changed).toBe(true);
    if (out.ok) expect(out.doc?.pieces.find((p) => p.handle === out.result)?.widthMm).toBe(1500);
  });

  it("stops a script that never ends, and says so", async () => {
    // (how soon it stops is a timing, asserted in script.performance.test.ts)
    const out = await runScript(doc(), "while (true) {}", { limits: { timeoutMs: 300 } });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/longer than/);
  });

  it("stops a script that eats memory", async () => {
    const out = await runScript(doc(), "const a = []; while (true) a.push(new Array(100000).fill(1));", { limits: { memoryBytes: 16 * 1024 * 1024, timeoutMs: 5000 } });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/memory/);
  });

  it("holds the host to the limit: an allocating loop is stopped long before it can take the process's memory", async () => {
    const before = process.memoryUsage().rss;
    const out = await runScript(doc(), "const a = []; while (true) a.push(new Array(100000).fill(1));", { limits: { memoryBytes: 8 * 1024 * 1024, timeoutMs: 5000 } });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/memory/);
    expect(process.memoryUsage().rss - before).toBeLessThan(200 * 1024 * 1024);
  });

  it("stops memory held in strings and objects as well as arrays", async () => {
    const strings = await runScript(doc(), "let s = 'x'; while (true) s = s + s;", { limits: { memoryBytes: 8 * 1024 * 1024, timeoutMs: 5000 } });
    expect(strings.ok).toBe(false);
    const objects = await runScript(doc(), "const a = []; while (true) a.push({ a: 1, b: [1, 2, 3], c: 'abc' + a.length });", { limits: { memoryBytes: 8 * 1024 * 1024, timeoutMs: 5000 } });
    expect(objects.ok).toBe(false);
    if (!objects.ok) expect(objects.message).toMatch(/memory|longer than/);
  });

  it("survives a stack overflow as a failed script, and the next script still runs", async () => {
    const out = await runScript(doc(), "function f() { return f() } return f()");
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/too deeply|stack|recursion/i);
    const next = await runScript(doc(), "return 1 + 1");
    expect(next.ok && next.result).toBe(2);
  });

  it("refuses a huge answer inside the engine, before any of it is copied out", async () => {
    const out = await runScript(doc(), "return 'x'.repeat(5_000_000)", { limits: { maxResultChars: 1_000_000 } });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/ask for less/);
  });

  it("has nothing outside to reach: no process, files, network, timers, modules, or the host's functions", async () => {
    const probes = [
      "return typeof process",
      "return typeof require",
      "return typeof fetch",
      "return typeof setTimeout",
      "return typeof XMLHttpRequest",
      "return typeof WebAssembly",
      "return typeof globalThis.module",
      "return typeof window + typeof document",
      "return (function(){ try { return this.constructor.constructor('return typeof process')() } catch (e) { return 'blocked' } })()",
      "return Object.getPrototypeOf(async function(){}).constructor('return typeof process')().then ? 'promise' : 'x'",
      "return (0, eval)('typeof process')",
      "return new Function('return typeof require')()",
    ];
    // One script runs every probe (each in a function of its own, a probe that throws is blocked): a sandbox takes most of a second to start, and twelve of them took most of the file's time.
    const script = `const probes = [${probes.map((probe) => `function () { ${probe} }`).join(", ")}];
      const seen = [];
      for (const probe of probes) { try { seen.push(String(probe())); } catch (e) { seen.push("blocked"); } }
      return seen;`;
    const out = await runScript(doc(), script);
    expect(out.ok, JSON.stringify(out)).toBe(true);
    if (!out.ok) return;
    const seen = out.result as string[];
    expect(seen).toHaveLength(probes.length);
    seen.forEach((answer, i) => expect(answer, probes[i]).toMatch(/^(undefined|undefinedundefined|blocked|promise)$/));
  }, 20_000);

  it("reports a script's own mistake with its line", async () => {
    const out = await runScript(doc(), "const a = 1;\nconst b = missing.value;\nreturn a;");
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/script line 2/);
    const bad = await runScript(doc(), "return (;");
    expect(bad.ok).toBe(false);
  });

  it("refuses an answer that is too long instead of cutting it short", async () => {
    const out = await runScript(doc(), "return 'x'.repeat(5000)", { limits: { maxResultChars: 1000 } });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.message).toMatch(/ask for less/);
  });

  it("keeps the host's data apart: changing the copy does not touch the original", async () => {
    const original = doc();
    const snapshot = JSON.stringify(original);
    await runScript(original, "house.pieces.length = 0; return 1");
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});
