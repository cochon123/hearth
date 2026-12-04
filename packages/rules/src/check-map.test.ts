import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ADVICE_CODES, CHECK_MAP, READINESS_REASONS } from "./check-map";
import { ALL_KINDS } from "./kinds";

const engine = resolve(__dirname, "../../engine/src");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (p.endsWith(".ts") && !p.includes(".test.")) out.push(p);
  }
  return out;
}

/** Ids that name a quantity line or a prefix, not a finding. */
const NOT_FINDINGS = [/\.qty\./, /^furn\.qty$/, /^arch\.envelope$/, /^plumbing\.heater$/, /^plumbing\.room\.fixture$/, /^struct\.roof\.support\.edge$/];

describe("the map from today's checks to obligations", () => {
  it("names a kind that exists for every finding code", () => {
    for (const [code, entry] of Object.entries(CHECK_MAP)) for (const kind of entry.kinds) expect(ALL_KINDS, `${code} -> ${kind}`).toContain(kind);
    for (const r of Object.values(READINESS_REASONS)) if (r.to !== "outside" && r.to !== "meta") expect(ALL_KINDS).toContain(r.to);
  });

  it("covers every finding code the engine's checks can raise, or lists it as advice", () => {
    const found = new Map<string, string>();
    for (const f of sources(engine)) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/\bid: `([a-z][a-z0-9.-]*)(?:\.\$\{|`)/g)) if (m[1]!.includes(".")) found.set(m[1]!, f);
      for (const m of s.matchAll(/\bid: "([a-z][a-z0-9.-]*\.[a-z0-9.-]+)"/g)) found.set(m[1]!, f);
      for (const m of s.matchAll(/\bcode: "([a-z][a-z0-9.-]*\.[a-z0-9.-]+)"/g)) found.set(m[1]!, f);
    }
    const missing = [...found.keys()].filter((c) => !(c in CHECK_MAP) && !(c in ADVICE_CODES) && !NOT_FINDINGS.some((re) => re.test(c)));
    expect(missing).toEqual([]);
  });

  it("covers every code the electrical check raises through its own reporter", () => {
    const s = readFileSync(resolve(__dirname, "../../checks/src/electrical.ts"), "utf8");
    const codes = [...s.matchAll(/\breport\([^,]+, "([a-z][a-z0-9.-]*)"/g)].map((m) => `electrical.${m[1]}`);
    expect(codes).toContain("electrical.fitting.unknown");
    expect(codes.filter((c) => !(c in CHECK_MAP) && !(c in ADVICE_CODES))).toEqual([]);
  });
});
