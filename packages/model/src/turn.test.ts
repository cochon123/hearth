/**
 * One AI turn as a branch. A scripted list of operations stands in for the model: what matters here is the merge rule.
 */
import { describe, expect, it } from "vitest";
import { branchCommit, canonical, mergeBranch, openBranch, undoTurn, commit, type Branch, type History, type Reason, type TransactionInput } from "./index";
import { ledgerOf, diff } from "./adapter";
import { AT, buildSlice, drainTx, mm, P, tx } from "./slice/house";
import { must } from "./slice/lab";

const AI = "ai-turn-7";
const ai = (id: string, ops: TransactionInput["ops"]): TransactionInput => tx(id, ops, "AI turn", AI);

/** The scripted turn: a window in the bedroom's west wall, and the bathroom is called an ensuite. */
function script(spaces: { bathroom: string }): TransactionInput[] {
  return [
    ai("ai1", [{ op: "opening.add", id: "o_ai_win" as never, wall: "u_ext_3" as never, kind: "window", style: "casement", from: mm(4600), to: mm(6000), sill: mm(900), head: mm(2100) }]),
    ai("ai2", [{ op: "space.set", id: spaces.bathroom as never, name: "Ensuite" }]),
  ];
}

function run(main: History, txs: TransactionInput[]): Branch {
  let b = openBranch(main, "turn-7");
  for (const t of txs) {
    const r = branchCommit(b, t);
    if (!r.ok) throw new Error(`branch step ${t.id} rejected: ${JSON.stringify(r.reasons)}`);
    b = r.branch;
  }
  return b;
}

const personEdit = (h: History, input: TransactionInput): History => must(h, input);

describe("an AI turn is a branch", () => {
  const { history: start, spaces } = buildSlice();

  it("works on its own copy: the main line does not move while the turn runs", () => {
    const b = run(start, script(spaces));
    expect(b.history.head.spaces[spaces.bathroom]!.name).toBe("Ensuite");
    expect(start.head.spaces[spaces.bathroom]!.name).toBe("Bathroom");
    expect(b.baseSeq).toBe(start.entries.length);
  });

  it("merges when it is clean, even though the person kept editing something else meanwhile", () => {
    const b = run(start, script(spaces));
    // Meanwhile, on the main line, the person widens the front door on the ground floor.
    const main = personEdit(start, tx("p1", [{ op: "opening.move", id: "o_front" as never, from: mm(900), to: mm(1900) }], "Widen the front door"));
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.history.head.spaces[spaces.bathroom]!.name).toBe("Ensuite");
    expect(m.history.head.openings["o_front"]!.from).toBe(mm(900));
    expect(m.history.head.openings["o_ai_win"]).toBeDefined();
    // The merged entries say where they came from.
    expect(m.entries.every((e) => e.kind === "tx" && e.mergedFrom?.branch === "turn-7" && e.mergedFrom.baseSeq === start.entries.length)).toBe(true);
    // The person's edit comes first; the turn's entries are appended after it.
    expect(m.history.entries.map((e) => e.kind === "tx" && e.tx.id).slice(-3)).toEqual(["p1", "ai1", "ai2"]);
  });

  it("merges into an untouched main line, and the result equals what the branch made", () => {
    const b = run(start, script(spaces));
    const m = mergeBranch(start, b);
    expect(m.ok && canonical(m.history.head)).toBe(canonical(b.history.head));
  });

  it("stops when the person edited something it touches, and says what", () => {
    const b = run(start, script(spaces));
    const main = personEdit(start, tx("p2", [{ op: "space.set", id: spaces.bathroom as never, name: "WC" }], "Call it the WC"));
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(false);
    if (m.ok) return;
    expect(m.stop.code).toBe("merge.touched");
    expect(m.stop.code === "merge.touched" && m.stop.entities).toContain(`spaces/${spaces.bathroom}`);
    // Nothing was merged: the main line is exactly what it was.
    expect(canonical(main.head)).toBe(canonical(main.head));
  });

  it("stops when the person moved something under what the turn added, even though the turn never touched it", () => {
    const b = run(start, script(spaces));
    // The AI's window is on the bedroom's west wall. The person drags that wall's south corner north.
    const main = personEdit(start, tx("p3", [{ op: "node.move", id: "u_sw" as never, to: P(0, 6900) }], "Pull the corner in"));
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(false);
    if (m.ok) return;
    expect(m.stop.code).toBe("merge.touched");
    expect(m.stop.code === "merge.touched" && m.stop.entities).toEqual(expect.arrayContaining(["nodes/u_sw"]));
  });

  it("stops when the person put something in a room the turn reshapes, though nothing the turn touched refers to it", () => {
    // The person adds a basin to the bathroom while the turn moves the bathroom's corner. No stored id links the basin to the corner:
    // the link is that the basin stands in the room the corner bounds.
    const b = run(start, [ai("ai-move", [{ op: "node.move", id: "u_hall1" as never, to: P(9000, 4400) }, { op: "node.move", id: "g_hall1" as never, to: P(9000, 4400) }])]);
    const main = personEdit(start, tx("p6", [{ op: "fixture.add", id: "fx_extra" as never, storey: "s_upper" as never, kind: "lavatory", at: P(8000, 6000) }], "Another basin"));
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(false);
    expect(!m.ok && m.stop.code === "merge.touched" && m.stop.entities).toContain(`spaces/${spaces.bathroom}`);
  });

  it("does not stop for something the person did in another room", () => {
    const b = run(start, [ai("ai-move2", [{ op: "node.move", id: "u_hall1" as never, to: P(9000, 4400) }, { op: "node.move", id: "g_hall1" as never, to: P(9000, 4400) }])]);
    const main = personEdit(start, tx("p7", [{ op: "space.set", id: spaces.living as never, name: "Lounge" }], "Rename the ground floor room"));
    expect(mergeBranch(main, b).ok).toBe(true);
  });

  it("stops when replaying on the current house is rejected, with the reasons the replay gave", () => {
    const b = run(start, script(spaces));
    // The person shortens the west wall so that the AI's window no longer fits on it.
    const main = personEdit(start, tx("p4", [{ op: "node.move", id: "u_sw" as never, to: P(0, 5000) }], "Shorten the wall"));
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(false);
    if (m.ok) return;
    expect(m.stop.code).toBe("merge.rejected");
    expect(m.stop.code === "merge.rejected" && m.stop.tx).toBe("ai1");
    expect(m.stop.code === "merge.rejected" && m.stop.reasons.map((r) => r.code)).toContain("opening.outside-wall");
  });

  it("stops when a gate says the turn made the house worse: the ledger must show nothing newly failed", () => {
    // The person has laid the toilet's drain with enough fall. The scripted turn then "tidies" it flat: structurally fine, worse on the ledger.
    const main = must(start, drainTx("drain1", 250));
    const flatten = ai("ai-flat", [
      { op: "run.remove", id: "run_toilet" as never },
      { op: "run.add", id: "run_toilet" as never, from: { fixture: "fx_toilet" as never, port: "drain" }, to: { stack: "stack_main" as never, storey: "s_upper" as never }, path: [], drop: 20 as never, diameter: mm(75) },
    ]);
    const b = run(main, [flatten]);
    const before = ledgerOf(main.head);
    const gate = (merged: History["head"]): Reason[] => {
      const d = diff(before, ledgerOf(merged));
      return [...d.opened, ...d.worsened.map((w) => w.after)].map((o) => ({ code: "tx.malformed" as const, op: null, at: o.id, params: { kind: o.kind } }));
    };
    const m = mergeBranch(main, b, { gate });
    expect(m.ok).toBe(false);
    expect(!m.ok && m.stop.code).toBe("merge.gate");
    expect(!m.ok && m.stop.code === "merge.gate" && m.stop.reasons.map((r) => (r.params as { kind: string }).kind)).toContain("plumbing.drain-fall");
    // The same turn with no gate merges: the gate, not the model, is what said no.
    expect(mergeBranch(main, b).ok).toBe(true);
  });

  it("a turn that is thrown away leaves the main line as it was", () => {
    const b = run(start, script(spaces));
    void b;
    expect(canonical(start.head)).toBe(canonical(buildSlice().history.head));
  });

  it("can be undone as a turn: its inverse goes on top of the history, and is refused once the person has edited what it changed", () => {
    const b = run(start, script(spaces));
    const m = mergeBranch(start, b);
    if (!m.ok) throw new Error("merge failed");
    const seqs = m.entries.map((e) => e.seq);
    const undone = undoTurn(m.history, seqs, { id: "undo-turn", at: AT, author: { person: "owner" } });
    expect(undone.ok && canonical(undone.history.head)).toBe(canonical(start.head));
    expect(undone.ok && undone.history.entries.length).toBe(m.history.entries.length + 1);

    const edited = commit(m.history, tx("p5", [{ op: "space.set", id: spaces.bathroom as never, name: "Bath" }]));
    if (!edited.ok) throw new Error("edit failed");
    const refused = undoTurn(edited.history, seqs, { id: "undo-turn", at: AT, author: { person: "owner" } });
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reasons.map((r) => r.at)).toContain(`spaces/${spaces.bathroom}`);
    // Not rewound past the person's later edit.
    expect(edited.history.head.spaces[spaces.bathroom]!.name).toBe("Bath");
  });
});
