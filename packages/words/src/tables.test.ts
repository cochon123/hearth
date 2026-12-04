import { describe, expect, it } from "vitest";
import { DIAGNOSTIC_CODES } from "@hearth/engine/src/core/validation/catalog";
import { HARMLESS_LOSSES, LOSSES } from "@hearth/rules";
import { catalogue } from "./catalogue";
import { feedbackWords } from "./feedback";
import { findings, findingWords } from "./findings";
import { formats } from "./format";
import { ledgerWords } from "./ledger";
import { shell } from "./index";

/** AGENTS.md: no coding words in what a person reads. */
const CODING = /\b(diff|terminal|worktree|repo|repository|file|command|tool call)\b/i;

const keysUnder = (codes: string[], prefix: string, suffix = "") => codes.filter((c) => c.startsWith(prefix) && c.endsWith(suffix)).map((c) => c.slice(prefix.length, c.length - suffix.length));

describe("the tables", () => {
  it("name every finding code the engine's catalogue has, and no other", () => {
    expect(keysUnder(findings.codes(), "finding.", ".title").sort()).toEqual([...DIAGNOSTIC_CODES].sort());
    for (const code of DIAGNOSTIC_CODES) expect(findingWords(code)?.suggestion, code).toBeTruthy();
    expect(findingWords("not.a-code")).toBeUndefined();
  });

  it("say every loss the ledger owes and every harmless one, and no other", () => {
    expect(keysUnder(ledgerWords.codes(), "loss.entry.", ".what").sort()).toEqual(Object.keys(LOSSES).sort());
    expect(keysUnder(ledgerWords.codes(), "loss.harmless.").sort()).toEqual([...HARMLESS_LOSSES].sort());
  });

  it("put no coding word in what a person reads", () => {
    for (const d of [shell, catalogue, findings, formats]) {
      for (const code of d.codes()) expect(d.t(code as never, { n: 2, value: "1", time: "1", date: "1", day: 1, month: "May", year: "2026", sign: "", feet: "1", inches: "1" }), `${d.name}:${code}`).not.toMatch(CODING);
    }
  });

  it("keep the AI's feedback in English, apart from the person's words", () => {
    expect(feedbackWords.t("unit.awg")).toBe("AWG");
    expect(ledgerWords.t("unit.awg")).toBe("AWG wire");
  });
});
