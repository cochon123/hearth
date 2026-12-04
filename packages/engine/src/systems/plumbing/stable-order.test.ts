import { describe, expect, it } from "vitest";
import { buildDefaultHouse, buildSampleHouse } from "../sample";
import { analyzeDrain, analyzeSupply, plumbingContext, stablePlumbingContext, type PlumbingContext } from "./network";

// A house is free to make up its ids at random. The pipe networks may not depend on them: two lines that could both feed a third are chosen between by where they are, never by which id sorts first.

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same facts under new random ids and a random list order. */
function scrambled(ctx: PlumbingContext, seed: number): { ctx: PlumbingContext; fresh: Map<string, string> } {
  const next = rng(seed);
  const fresh = new Map<string, string>();
  const rename = (id: string) => {
    if (!fresh.has(id)) fresh.set(id, `~${Math.floor(next() * 2 ** 40).toString(16)}${fresh.size}~`);
    return fresh.get(id)!;
  };
  const shuffle = <T>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const ids = (id: string | undefined) => (id === undefined ? id : [...ctx.fixtures, ...ctx.runs, ...ctx.stacks].some((v) => v.id === id) ? rename(id) : id);
  return {
    fresh,
    ctx: stablePlumbingContext({
      ...ctx,
      fixtures: shuffle(ctx.fixtures.map((f) => ({ ...f, id: rename(f.id) }))),
      runs: shuffle(ctx.runs.map((r) => ({ ...r, id: rename(r.id), fromId: ids(r.fromId), toId: ids(r.toId) }))),
      stacks: shuffle(ctx.stacks.map((s) => ({ ...s, id: rename(s.id) }))),
    }),
  };
}

/** What a network says, with every id replaced by what the thing is and where it stands. */
function described(ctx: PlumbingContext, byId: Map<string, string>, networks: unknown): string {
  const label = (id: string) => byId.get(id) ?? id;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return label(v);
    if (v instanceof Map) return [...v].map(([k, x]) => [label(k as string), walk(x)] as const).sort((a, b) => (JSON.stringify(a[0]) < JSON.stringify(b[0]) ? -1 : 1));
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  void ctx;
  return JSON.stringify(walk(networks));
}

function labels(ctx: PlumbingContext): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of ctx.fixtures) out.set(f.id, `fixture ${f.levelId} ${f.fixtureType} ${Math.round(f.position.x)},${Math.round(f.position.y)} ${f.name ?? ""}`);
  for (const r of ctx.runs) out.set(r.id, `run ${r.levelId} ${r.runType} ${r.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(";")} ${r.name ?? ""}`);
  for (const s of ctx.stacks) out.set(s.id, `stack ${s.levelId} ${Math.round(s.position.x)},${Math.round(s.position.y)}`);
  return out;
}

describe("the pipe networks do not depend on ids", () => {
  for (const [name, build] of [["default house", buildDefaultHouse], ["sample house", buildSampleHouse]] as const) {
    it(`${name}: the same house under 25 sets of random ids and list orders gives the same supply and drain networks`, () => {
      const model = build("2026-01-01T00:00:00.000Z");
      const base = plumbingContext(model);
      expect(base.runs.length).toBeGreaterThan(10);
      const wanted = labels(base);
      const reference = (c: PlumbingContext, byId: Map<string, string>) => described(c, byId, { supply: analyzeSupply(c), drain: analyzeDrain(c) });
      const expected = reference(base, wanted);
      for (let seed = 1; seed <= 25; seed++) {
        const { ctx, fresh } = scrambled(base, seed);
        const byId = new Map([...fresh].map(([old, now]) => [now, wanted.get(old)!]));
        const got = reference(ctx, byId);
        if (got !== expected) { let i = 0; while (got[i] === expected[i]) i++; throw new Error(`seed ${seed} differs at ${i}\nexpected …${expected.slice(Math.max(0, i - 250), i + 250)}\n     got …${got.slice(Math.max(0, i - 250), i + 250)}`); }
        expect(got, `seed ${seed}`).toBe(expected);
      }
    });
  }
});
