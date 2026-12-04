import { DEFECTS } from "./library";
import { catchRate, type Outcome } from "./run";
import type { LedgerSummary } from "../types";
import { RETIRE_DEFECTS, type RetireOutcome } from "./retire";
import type { SweepRow } from "./sweep";

export function renderReport(outcomes: readonly Outcome[], houses: readonly string[], when: string, sweep: readonly SweepRow[] = [], retire: readonly RetireOutcome[] = [], proofs: readonly { houseId: string; summary: LedgerSummary }[] = []): string {
  const all = catchRate(outcomes);
  const pct = (r: number) => `${(r * 100).toFixed(1)}%`;
  const lines: string[] = [];
  lines.push("# Seeded defects: who checks the checker", "");
  lines.push(`Run: ${when}. Houses: ${houses.join(", ")}. Defects in the library: ${DEFECTS.length}.`, "");
  lines.push(
    "Each defect breaks a house in one known way through the engine's normal commands. It is *caught* only when an obligation on the same element and kind (or, for a defect with no single subject, on the same storey) goes from proven or absent to failed or needs-input. A failure somewhere else in the house does not count.",
    "",
  );
  lines.push(`## Catch rate: ${pct(all.rate)} (${all.caught} caught of ${all.caught + all.missed} applied)`, "");
  const byFinding = outcomes.filter((o) => o.result === "caught" && o.onlyByFinding).length;
  const byQuestion = outcomes.filter((o) => o.result === "caught" && o.asQuestion).length;
  lines.push(`Of the ${all.caught} catches, ${all.caught - byFinding} rest on a measurement the ledger makes itself and ${byFinding} rest only on one of today's findings landing on the obligation. ${byQuestion} of the ${all.caught} are caught as a question: a miss against a Canadian Electrical Code rule nobody has read (unverified) is never "not met": it asks for the rule to be read, so the defect is a debt without being a failure.`, "");
  const noEffect = outcomes.filter((o) => o.result === "no-effect").length;
  const na = outcomes.filter((o) => o.result === "not-applicable").length;
  const already = outcomes.filter((o) => o.result === "already-failing");
  lines.push(`${na} defect-and-house pairs had nothing to break; ${noEffect} were refused by the engine and changed nothing. Neither counts for or against.`, "");
  if (already.length > 0) {
    lines.push(
      `${already.length} pairs are **no fair test**: the debt the defect breaks was already not met in the sample's own design, so the defect cannot make it worse in kind. They are counted neither as caught nor as missed, and listed here: ${already.map((o) => `\`${o.defectId}\` on ${o.houseId} (${o.what})`).join("; ")}. Counting them as misses, the rate would be ${pct(all.caught / (all.caught + all.missed + already.length))} (${all.caught} of ${all.caught + all.missed + already.length}).`,
      "",
    );
  }

  if (proofs.length > 0) {
    lines.push(...proofBasisLines(proofs), "");
  }
  lines.push("### By area", "", "| Area | Caught | Missed | Rate |", "|---|---|---|---|");
  for (const area of [...new Set(DEFECTS.map((d) => d.area))]) {
    const r = catchRate(outcomes.filter((o) => o.area === area));
    lines.push(`| ${area} | ${r.caught} | ${r.missed} | ${r.caught + r.missed === 0 ? "n/a" : pct(r.rate)} |`);
  }
  lines.push("", "### By house", "", "| House | Caught | Missed | Rate |", "|---|---|---|---|");
  for (const h of houses) {
    const r = catchRate(outcomes.filter((o) => o.houseId === h));
    lines.push(`| ${h} | ${r.caught} | ${r.missed} | ${r.caught + r.missed === 0 ? "n/a" : pct(r.rate)} |`);
  }

  lines.push("", "## Every defect", "", `| Defect | Area | ${houses.join(" | ")} |`, `|---|---|${houses.map(() => "---").join("|")}|`);
  for (const d of DEFECTS) {
    const cells = houses.map((h) => {
      const o = outcomes.find((x) => x.defectId === d.id && x.houseId === h);
      if (!o) return "";
      return { caught: o.asQuestion ? "caught (as a question: rule not read)" : o.onlyByFinding ? "caught (existing finding)" : "caught", missed: "**missed**", "not-applicable": "n/a", "no-effect": "refused", "already-failing": "already failing (no fair test)" }[o.result];
    });
    lines.push(`| \`${d.id}\` ${d.text} | ${d.area} | ${cells.join(" | ")} |`);
  }

  const misses = outcomes.filter((o) => o.result === "missed");
  lines.push("", `## Misses (${misses.length})`, "");
  if (misses.length === 0) lines.push("None.");
  else {
    lines.push("| Defect | House | What was broken | Today's checks saw it? |", "|---|---|---|---|");
    for (const m of misses) {
      const defect = DEFECTS.find((d) => d.id === m.defectId)!;
      lines.push(`| \`${m.defectId}\` ${defect.text} | ${m.houseId} | ${m.what} | ${m.newBlocking > 0 ? "yes, a blocking finding" : m.newFindings > 0 ? "yes, a finding" : "no"}${m.worsenedAnywhere > 0 ? `; ledger got worse elsewhere (${m.worsenedAnywhere})` : ""} |`);
    }
  }
  if (sweep.length > 0) {
    lines.push("## Every load-bearing wall, one at a time", "");
    lines.push(
      "A weak model on the AI bench knocked out inner carrying walls, and today's checks said nothing. Here every wall that carries load (by the engine's own bearing search) is knocked out, one at a time, in each house.",
      "",
      "A catch is a member catch: something the engine measures as resting on the wall (a beam end, a span, a roof, a stairwell edge, a wall above) comes out worse.",
      "",
      "| House | What happened to the wall | Walls | Caught through what rests on it | Ledger got worse only elsewhere | Ledger silent | Today's checks raised anything new | Today's checks raised a blocking problem | Walls nothing measurable rests on |",
      "|---|---|---|---|---|---|---|---|---|",
    );
    for (const r of sweep) lines.push(`| ${r.houseId} | ${r.action} | ${r.walls} | ${r.ledgerNoticed} | ${r.ledgerOnlyElsewhere} | ${r.ledgerSilent} | ${r.checksNoticed} | ${r.checksBlocked} | ${r.holdingNothing} |`);
    const silent = sweep.filter((r) => r.silentWalls.length > 0);
    if (silent.length > 0) {
      lines.push("", "Walls the ledger said nothing about:", "");
      for (const r of silent) lines.push(`- ${r.houseId}, ${r.action}: ${r.silentWalls.join(", ")}`);
    }
    lines.push("");
  }
  if (retire.length > 0) {
    const applied = retire.filter((o) => o.result !== "not-applicable");
    const caught = applied.filter((o) => o.result === "caught").length;
    lines.push("## Debts that must not vanish", "");
    lines.push(
      "These defects make a debt disappear instead of fail: delete the thing that owes it, retype it, clear the mark that made it owed. A defect is caught when the difference says why each retired debt went (with the reason that case calls for, never \"dropped without proof\" for a fair retirement), never counts one as closed, and still shows the duty that outlives the thing.",
      "",
      `**${caught} of ${applied.length}** applied cases caught.`,
      "",
      `| Defect | ${houses.join(" | ")} |`,
      `|---|${houses.map(() => "---").join("|")}|`,
    );
    for (const d of RETIRE_DEFECTS) {
      const cells = houses.map((h) => {
        const o = retire.find((x) => x.defectId === d.id && x.houseId === h);
        if (!o) return "";
        return o.result === "caught" ? `caught (${o.retiredCount} retired)` : o.result === "missed" ? `**missed**: ${o.failures.join("; ")}` : "n/a";
      });
      lines.push(`| \`${d.id}\` ${d.text} | ${cells.join(" | ")} |`);
    }
    lines.push("");
  }
  const both = misses.filter((m) => m.newFindings === 0).length;
  lines.push("", `Of ${misses.length} misses, ${both} were also invisible to today's checks (no new finding of any kind).`, "");
  return `${lines.join("\n")}\n`;
}

/** What the proofs in a ledger rest on. A US clause is named as one, so it cannot be read as Canadian proof. */
export function proofBasisLines(proofs: readonly { houseId: string; summary: LedgerSummary }[]): string[] {
  const lines = [
    "### What the proofs rest on",
    "",
    "A proof rests on a **verified Canadian rule record**: a clause of the National Building Code – 2023 Alberta Edition or the National Plumbing Code of Canada 2020 whose text was read in the code (`docs/rebuild/reports/rule-records.md`). A proof on a US clause (NEC, IPC, IBC, IRC) would be counted apart and would not count toward ready; none is left. A rule whose text was not read (the Canadian Electrical Code) gives provisional at best.",
    "",
    "| House | Obligations | Proven on a verified Canadian record | Proven on a US clause | Provisional | Not met | Waiting for an answer |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const p of proofs) {
    const s = p.summary;
    lines.push(`| ${p.houseId} | ${s.total} | ${s.proven} | ${s.provenUs} | ${s.provisional} | ${s.failed} | ${s.needsInput} |`);
  }
  return lines;
}
