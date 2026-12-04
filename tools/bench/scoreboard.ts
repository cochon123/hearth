/**
 * The readiness scoreboard over every house this machine has: the sample houses, the engine's fixtures, the bench houses, and the saved houses found by `discover()`.
 *
 *   pnpm ledger:scoreboard [--repo] [--md <file>] [--json <file>] [--kinds N] [--closest N] [--unchecked]
 *
 * `--repo` leaves out this machine's own saved houses (what the repository and the engine have, the same on every machine: what the bench report and the yardstick use). A house is named by
 * a hash of its content, never by a name; nothing from inside a house is printed. A house the ledger cannot be built for is counted and its error printed once by kind of error.
 * The numbers are the ledger's (`packages/rules/src/scoreboard.ts`).
 */
import { writeFileSync } from "node:fs";
import { buildLedger, renderScoreboard, scoreboard, scoreboardLine, type Ledger, type Scoreboard, type ScoredHouse } from "../../packages/rules/src/index";
import { discover } from "../../packages/model/scripts/sources";
// the findings the ledger attaches are read off the compiler's building: loading the checks is what lets a house be checked
import "../../packages/checks/src/index";

export interface Run {
  board: Scoreboard;
  /** Each house's ledger, kept for the per-house printout. */
  houses: ScoredHouse[];
  /** Houses the ledger could not be built for, by the first line of the error. */
  failures: Record<string, number>;
  seconds: number;
}

/** The scoreboard over the houses of this machine (`repoOnly`: only those the repository and the engine carry). */
export function runScoreboard(options: { repoOnly?: boolean; closest?: number; progress?: boolean } = {}): Run {
  const started = Date.now();
  const houses: ScoredHouse[] = [];
  const failures: Record<string, number> = {};
  const sources = discover([], { local: options.repoOnly ? false : true });
  if (options.progress) console.error(`${sources.length} houses found in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  let n = 0;
  for (const s of sources) {
    const at = Date.now();
    try {
      houses.push({ label: s.label, ledger: buildLedger(s.house) });
      if (options.progress && (Date.now() - at > 2000 || ++n % 20 === 0)) console.error(`  ${n}/${sources.length} ${s.label}: ${houses[houses.length - 1]!.ledger.summary.total} obligations in ${((Date.now() - at) / 1000).toFixed(1)} s`);
    } catch (e) {
      const why = String((e as Error).message ?? e).split("\n")[0]!.slice(0, 100);
      failures[why] = (failures[why] ?? 0) + 1;
    }
  }
  return { board: scoreboard(houses, { closest: options.closest ?? 5 }), houses, failures, seconds: (Date.now() - started) / 1000 };
}

/** What a house has, which decides whether a kind not checked is about anything in it. Analysis for the printout only: the gate does not look at it, every house is held by every kind. */
const ABOUT: Record<string, (c: Ledger["facts"]["counts"]) => boolean> = {
  "structure.member-bearing": (c) => c.members > 0,
  "structure.joist-bearing": (c) => c.rooms > 0,
  "envelope.continuity": (c) => c.walls > 0,
  "buildable.stock-size": (c) => c.walls + c.members > 0,
  "buildable.catalogue-item": (c) => c.fixtures + c.electrical + c.hvac > 0,
  "buildable.install-path": (c) => c.fixtures + c.electrical + c.hvac > 0,
};

/** Which kinds not checked hold back which houses, and what else holds each house back. Houses by hash only. */
export function uncheckedByHouse(run: Run): string {
  const out: string[] = [];
  const kinds = run.houses[0]?.ledger.notChecked.map((n) => n.kind) ?? [];
  const built = run.houses.filter((h) => h.ledger.facts.counts.rooms >= 3);
  out.push(`${run.houses.length} houses, ${built.length} with something built in them (3 rooms or more). ${kinds.length} kinds are not checked, and every one of them holds back every house: the gate does not ask whether the house has anything the kind is about.`);
  out.push("");
  out.push("kind | holds back | houses that have something it is about");
  for (const k of kinds) out.push(`${k} | ${run.houses.length} of ${run.houses.length} | ${ABOUT[k] ? `${run.houses.filter((h) => ABOUT[k]!(h.ledger.facts.counts)).length}` : "all (it is about the whole house)"}`);
  out.push("");
  out.push(`Houses held back by the unchecked kinds alone (nothing else open): ${run.board.onlyUnchecked} of ${built.length}.`);
  out.push("");
  out.push("house | rooms | beams and posts | else open | unchecked kinds");
  for (const h of [...built].sort((a, b) => (openOf(a) - openOf(b)) || (a.label < b.label ? -1 : 1))) out.push(`${h.label} | ${h.ledger.facts.counts.rooms} | ${h.ledger.facts.counts.members} | ${openOf(h)} | ${h.ledger.notChecked.length}`);
  return out.join("\n");
}

const openOf = (h: ScoredHouse): number => { const s = h.ledger.summary; return s.failed + s.needsInput + s.provisional + s.provenUs + s.unownedBlocking; };

if (process.argv[1]?.endsWith("scoreboard.ts")) {
  const args = process.argv.slice(2);
  const val = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  const run = runScoreboard({ repoOnly: args.includes("--repo"), closest: Number(val("--closest") ?? 5), progress: true });
  const render = (markdown: boolean) => renderScoreboard(run.board, { markdown, kinds: Number(val("--kinds") ?? 15) });
  const failed = Object.entries(run.failures);
  const tail = failed.length ? `\n\n${failed.reduce((n, [, k]) => n + k, 0)} houses could not be scored: ${failed.map(([why, n]) => `${n} × ${why}`).join("; ")}` : "";
  process.stdout.write(`${render(false)}${tail}\n\n${scoreboardLine(run.board)}\n(${run.seconds.toFixed(1)} s)\n`);
  if (args.includes("--unchecked")) process.stdout.write(`\n${uncheckedByHouse(run)}\n`);
  if (val("--md")) writeFileSync(val("--md")!, `${render(true)}${tail}\n`);
  if (val("--json")) writeFileSync(val("--json")!, `${JSON.stringify({ ...run.board, failures: run.failures })}\n`);
}
