/* eslint-disable @typescript-eslint/no-explicit-any -- the tests take a saved file apart as plain JSON */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VERSION, applyPatch, applyTransaction, createHistory, emptyDoc, branchCommit, canonical, commit, docAt, invalidated, invert, Lineage, load, mergeBranch, openBranch, save, undo, verifyChain, type Entry, type History, type Operation } from "./index";
import { entryDigest, seal } from "./history";
import { roofPlates } from "./derive";
import { CATALOGUE, unknownCatalogueIds } from "./catalogue";
import { STAMP, toEngine } from "./adapter";
import { digest } from "./hash";
import { buildSlice } from "./slice/house";
import { courtyardHouse } from "./slice/courtyard";
import { voidHouse } from "./slice/void";
import { checkEverything } from "./check";
import { AT, mm, P, tx } from "./slice/house";
import { must, outline, setup, studio } from "./slice/lab";

describe("0. the incremental check does not accept a fixture left outside its room", () => {
  it("moving the right wall from 4.0 m to 3.0 m with a lavatory at (3.5 m, 1.5 m)", () => {
    const h = must(studio(4000, 3000), tx("basin", [{ op: "fixture.add", id: "fx_basin" as never, storey: "s0" as never, kind: "lavatory", at: P(3500, 1500) }]));
    const move = tx("narrow", [{ op: "node.move", id: "c1" as never, to: P(3000, 0) }, { op: "node.move", id: "c2" as never, to: P(3000, 3000) }]);
    // The two checks agree (the cross-check throws if they do not), and the move is refused.
    const r = applyTransaction(h.head, move, { crossCheck: true });
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reasons.map((x) => x.code)).toContain("fixture.outside-space");
    expect(commit(h, move).ok).toBe(false);
    expect(checkEverything(h.head)).toEqual([]);
  });
});

const codes = (r: ReturnType<typeof commit>) => (r.ok ? [] : r.reasons.map((x) => x.code));

describe("1. identity: a space keeps its id when the exact overlap is at least half the smaller face", () => {
  /** Redraw the 4 m x 3 m studio as a rectangle from x0 to x1 (same depth), in one transaction: the four walls out, four new walls in. */
  const redraw = (x0: number, x1: number, depth = 3000) => {
    const h = studio(4000, 3000);
    const id = Object.keys(h.head.spaces)[0]!;
    const walls = [0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `cw${i}` as never }));
    return { h, id, next: must(h, tx("redraw", [...walls, ...outline([P(x0, 0), P(x1, 0), P(x1, depth), P(x0, depth)], "n")])) };
  };
  const live = (h: History) => Object.values(h.head.spaces).map((s) => s.id);

  it("redrawn half a metre to the right: the same room (7/8 shared)", () => {
    const { id, next } = redraw(500, 4500);
    expect(live(next)).toEqual([id]);
    expect(next.head.spaces[id]!.name).toBe("Studio");
  });

  it("redrawn exactly half over (2 m of 4 m shared): the same room, at the threshold", () => {
    const { id, next } = redraw(2000, 6000);
    expect(live(next)).toEqual([id]);
    expect(next.head.spaces[id]!.name).toBe("Studio");
    expect(Object.values(next.head.lineage).some((l) => l.tx === "redraw" && l.kind === "reshape" && l.from[0] === id)).toBe(true);
  });

  it("redrawn a quarter over (1 m of 4 m shared, x = 3 to 7 m): below the threshold, so it is a new room and the old one ends, written down", () => {
    const { id, next } = redraw(3000, 7000);
    expect(live(next)).not.toContain(id);
    expect(next.head.retired[id]).toBeDefined();
    expect(next.head.retired[id]!.mergedInto).toBeNull();
    const rows = Object.values(next.head.lineage).filter((l) => l.tx === "redraw");
    expect(rows.map((r) => r.kind).sort()).toEqual(["begin", "end"]);
  });

  it("redrawn smaller and inside the old one: the smaller face is wholly shared, so the room continues", () => {
    const { id, next } = redraw(1000, 2000, 1000);
    expect(live(next)).toEqual([id]);
  });

  it("a wall cutting a room into three: every piece is wholly inside the old room, the biggest keeps the id", () => {
    const h = studio(6000, 3000);
    const id = Object.keys(h.head.spaces)[0]!;
    const cut = must(h, tx("cut3", [
      { op: "wall.add", id: "m1" as never, storey: "s0" as never, a: { at: P(1000, 0) }, b: { at: P(1000, 3000) }, type: "wt" as never },
      { op: "wall.add", id: "m2" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never },
    ]));
    expect(live(cut)).toHaveLength(3);
    expect(cut.head.spaces[id]!.anchor.x).toBeGreaterThan(20000);
  });

  it("the lineage rule `oldest` is no longer a value", () => {
    expect(Lineage.shape.rule.options).not.toContain("oldest");
  });
});

describe("2. the file: a chain, contiguous places, snapshots, losses, integers only", () => {
  const { history } = buildSlice();
  const text = save(history);
  const tamper = (edit: (file: any) => void, options?: { verify?: "window" | "full" }) => {
    const file = JSON.parse(text);
    edit(file);
    return load(JSON.stringify(file), options);
  };
  const fault = (r: ReturnType<typeof load>) => (r.ok ? null : r.fault);

  it("is the current version, with a chain, a snapshot at the head, losses, and the head's digest", () => {
    const file = JSON.parse(text);
    expect(file.version).toBe(VERSION);
    expect(file.entries[0].parent).toBe(history.base);
    expect(file.entries[1].parent).toBe(file.entries[0].digest);
    expect(file.snapshots.at(-1).seq).toBe(file.entries.length);
    expect(file.losses).toEqual([]);
    expect(file.head).toBe(file.snapshots.at(-1).digest);
    expect(file.entries.every((e: any) => e.digest !== undefined && e.parent !== undefined)).toBe(true);
  });

  it("refuses an edited author, note, time or transaction on a saved entry: each is in the entry's digest", () => {
    expect(fault(tamper((f) => (f.entries[2].tx.author = { person: "someone-else" })))).toEqual({ code: "file.history", seq: 3, why: "digest" });
    expect(fault(tamper((f) => (f.entries[2].tx.note = "rewritten")))).toEqual({ code: "file.history", seq: 3, why: "digest" });
    expect(fault(tamper((f) => (f.entries[2].tx.at = "2001-01-01T00:00:00.000Z")))).toEqual({ code: "file.history", seq: 3, why: "digest" });
    expect(fault(tamper((f) => (f.entries[2].effects = [])))).toEqual({ code: "file.history", seq: 3, why: "digest" });
  });

  it("refuses a seq that is not its place, a broken parent, a dropped entry and a swapped pair", () => {
    expect(fault(tamper((f) => (f.entries[3].seq = 9)))).toEqual({ code: "file.history", seq: 4, why: "seq" });
    expect(fault(tamper((f) => (f.entries[3].parent = "0000000000000000")))).toEqual({ code: "file.history", seq: 4, why: "parent" });
    expect(fault(tamper((f) => f.entries.splice(2, 1)))?.code).toBe("file.history");
    expect(fault(tamper((f) => ([f.entries[1], f.entries[2]] = [f.entries[2], f.entries[1]])))?.code).toBe("file.history");
  });

  it("refuses a head snapshot whose document or digest was edited, and a file with no snapshot at the head", () => {
    expect(fault(tamper((f) => (f.snapshots.at(-1).doc.name = "Edited")))).toEqual({ code: "file.snapshot", seq: history.entries.length });
    expect(fault(tamper((f) => (f.snapshots.at(-1).digest = "0000000000000000")))).toEqual({ code: "file.snapshot", seq: history.entries.length });
    expect(fault(tamper((f) => (f.snapshots = f.snapshots.map((s: any) => ({ ...s, seq: s.seq - 1 })))))?.code).toBe("file.snapshot");
    expect(fault(tamper((f) => (f.head = "0000000000000000")))).toEqual({ code: "file.head" });
  });

  it("round-trips byte for byte, snapshots included, and keeps the losses", () => {
    const back = load(text);
    expect(back.ok && save(back.history)).toBe(text);
    const lossy = { ...history, losses: [{ code: "wall.height", at: "walls/w1", detail: "a wall 3100 mm tall on a storey 2700 mm tall" }] };
    const again = load(save(lossy));
    expect(again.ok && again.history.losses).toEqual(lossy.losses);
    expect(again.ok && save(again.history)).toBe(save(lossy));
    expect(fault(tamper((f) => f.losses.push({ code: "", at: "", detail: "" })))?.code).toBe("file.shape");
    expect(fault(tamper((f) => f.losses.push({ code: "x", at: "y", detail: "z", extra: 1 })))?.code).toBe("file.shape");
  });

  describe("snapshots on a long history", () => {
    const long = (() => {
      let h = studio();
      for (let i = 0; i < 150; i++) h = must(h, tx(`e${i}`, [{ op: "datum.add", id: `dd${i}` as never, name: `D${i}`, elevation: mm(i + 1) }]));
      return h;
    })();
    const longText = save(long);

    it("keeps one every 64 entries and one at the head, and a load starts from them", () => {
      const file = JSON.parse(longText);
      expect(file.snapshots.map((s: any) => s.seq)).toEqual([64, 128, 153]);
      const back = load(longText);
      expect(back.ok && canonical(back.history.head)).toBe(canonical(long.head));
      expect(load(longText, { verify: "full" }).ok).toBe(true);
      expect(back.ok && save(back.history)).toBe(longText);
    });

    it("answers the document at any entry from the nearest snapshot, the same as replaying from the start", () => {
      const back = load(longText);
      if (!back.ok) throw new Error("load");
      for (const seq of [0, 1, 63, 64, 65, 100, 128, 150, 153]) {
        const viaSnapshots = docAt(back.history, seq);
        const fromStart = docAt({ ...back.history, snapshots: [] }, seq);
        expect(canonical(viaSnapshots), `at ${seq}`).toBe(canonical(fromStart));
      }
    });

    it("the default load checks the head against the snapshot before it; the full load checks every snapshot", () => {
      const edit = (f: any) => (f.snapshots[0].doc.name = "Edited");
      const file = JSON.parse(longText);
      edit(file);
      // Snapshot 64's digest no longer matches its document: caught either way.
      expect(fault(load(JSON.stringify(file)))).toEqual({ code: "file.snapshot", seq: 64 });
      // A snapshot whose document and digest are both edited to agree is caught only by replaying: the full load.
      const forged = JSON.parse(longText);
      forged.snapshots[0].doc.name = "Forged";
      forged.snapshots[0].digest = digest(forged.snapshots[0].doc);
      expect(fault(load(JSON.stringify(forged), { verify: "full" }))).toEqual({ code: "file.snapshot", seq: 64 });
    });
  });

  it("digests cover stored integers only: a float anywhere in a digested value is an error, and nothing the model stores is one", () => {
    expect(() => digest({ a: 1.5 })).toThrow(/integers only/);
    expect(() => digest({ a: { b: [1, 2, 3] } })).not.toThrow();
    // Effects used to carry a float (how far a snapped corner moved); every entry of the slice houses digests.
    for (const e of history.entries) expect(() => entryDigest(e)).not.toThrow();
    const snapped = must(studio(), tx("snap", [{ op: "wall.add", id: "diag" as never, storey: "s0" as never, a: { node: "c0" as never }, b: { at: { x: mm(4000) + 4, y: mm(3000) - 3 } as never }, type: "wt" as never }]));
    const e = snapped.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects.find((x) => x.code === "node.snapped")!.params.by).toBe(5);
  });
});

describe("2b. migration from the draft format (version 1)", () => {
  const draft = (name: string) => readFileSync(join(__dirname, "__fixtures__/draft-v1", `${name}.hearth`), "utf8");
  const built: Record<string, () => History> = { slice: () => buildSlice().history, courtyard: () => courtyardHouse().history, void: () => voidHouse().history };

  for (const name of ["slice", "courtyard", "void"]) {
    it(`the draft ${name} file loads through the migration, to the same document the house builds today`, () => {
      expect(JSON.parse(draft(name)).version).toBe(1);
      const r = load(draft(name));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(canonical(r.history.head)).toBe(canonical(built[name]!().head));
      expect(r.history.entries.length).toBe(built[name]!().entries.length);
      // It is a current-version history now: chained, with a snapshot at the head.
      expect(verifyChain(r.history.base, r.history.entries)).toEqual({ ok: true });
      expect(r.history.snapshots.at(-1)!.seq).toBe(r.history.entries.length);
      const saved = save(r.history);
      expect(JSON.parse(saved).version).toBe(VERSION);
      // And saving and loading again changes nothing.
      const again = load(saved);
      expect(again.ok && save(again.history)).toBe(saved);
      expect(load(saved, { verify: "full" }).ok).toBe(true);
    });
  }

  it("keeps what the entries said: the same transactions, patches and merge marks, with their places", () => {
    const r = load(draft("slice"));
    if (!r.ok) throw new Error("load");
    const old = JSON.parse(draft("slice"));
    expect(r.history.entries.map((e) => (e.kind === "tx" ? e.tx.id : e.id))).toEqual(old.entries.map((e: any) => e.tx.id));
    // Everything the entries did is kept; what the migration adds is the roofs naming their spaces (a roof's patch gains its list, and a roof follows its spaces when they change).
    const noRoofs = (patch: { c: string }[]) => patch.filter((c) => c.c !== "roofs");
    expect(canonical(r.history.entries.map((e) => noRoofs(e.patch)))).toBe(canonical(old.entries.map((e: any) => noRoofs(e.patch))));
  });

  it("a draft roof named no spaces and covered whatever there was: it names them now, and follows the void the draft house gets later", () => {
    const slice = load(draft("slice"));
    if (!slice.ok) throw new Error("load");
    expect(slice.history.head.roofs["roof_main"]!.spaces).toEqual(["t03.space.1", "t03.space.2", "t03.space.3"]);
    const voided = load(draft("void"));
    if (!voided.ok) throw new Error("load");
    // The void's own entry added the living room to the roof, though it never touched the roof: that is what a draft roof meant.
    const entry = voided.history.entries.find((e) => e.patch.some((c) => c.c === "roofs" && (c.after as { spaces: string[] } | null)?.spaces.length === 4));
    expect(entry).toBeDefined();
    expect(voided.history.head.roofs["roof_main"]!.spaces).toHaveLength(4);
    const court = load(draft("courtyard"));
    if (!court.ok) throw new Error("load");
    // The courtyard is open to the sky: the roof never covered it.
    expect(court.history.head.roofs["roof_main"]!.spaces).toHaveLength(1);
  });

  it("a draft roof set before there was anything to cover cannot be a roof that names a space yet: it is left out until there is one, and the losses say so", () => {
    const file = JSON.parse(draft("slice"));
    // A draft whose genesis already holds a roof over a storey that has no spaces until the second entry. The draft's checksums are recomputed under its own rules.
    file.genesis.roofs = { early: { id: "early", storey: "s_ground", form: "flat", pitch: 0, overhang: 0 } };
    let doc = file.genesis;
    for (const e of file.entries) {
      const next = applyPatch(doc, e.patch);
      if (!next.ok) throw new Error("patch");
      doc = next.doc;
      e.digest = digest(doc);
    }
    file.head = digest(doc);
    const r = load(JSON.stringify(file));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.history.losses).toEqual([{ code: "roof.no-spaces", at: "roofs/early", detail: expect.stringContaining("genesis") }]);
    expect(r.history.genesis.roofs).toEqual({});
    // From the entry that made the ground floor's rooms, it covers them.
    expect(r.history.head.roofs["early"]!.spaces).toHaveLength(3);
    const first = r.history.entries.findIndex((e) => e.patch.some((c) => c.c === "roofs" && c.id === "early" && c.before === null));
    expect(first).toBeGreaterThan(0);
    // And the result is a current file like any other.
    const again = load(save(r.history));
    expect(again.ok && again.history.losses).toEqual(r.history.losses);
  });

  it("checks the draft's own checksums first: a damaged draft file is not made whole by migrating it", () => {
    const edit = (f: (file: any) => void) => {
      const file = JSON.parse(draft("slice"));
      f(file);
      return load(JSON.stringify(file));
    };
    const bad = (r: ReturnType<typeof load>) => (r.ok ? null : r.fault);
    expect(bad(edit((f) => (f.entries[3].digest = "0000000000000000")))).toEqual({ code: "file.history", seq: 4, why: "digest" });
    expect(bad(edit((f) => (f.head = "0000000000000000")))).toEqual({ code: "file.head" });
    expect(bad(edit((f) => (f.entries[2].seq = 7)))).toEqual({ code: "file.history", seq: 3, why: "seq" });
    expect(bad(edit((f) => (f.entries[1].patch[0].after.name = "Changed")))?.code).toBe("file.history");
  });

  it("makes the draft's float effects whole numbers (a digest covers integers only)", () => {
    const file = JSON.parse(draft("slice"));
    // Give the first entry an effect the way the draft wrote one: a float. Its checksum is of the document, so it is unaffected.
    file.entries[1].effects.push({ code: "node.snapped", op: 0, at: "nodes/x", params: { by: 2.5 } });
    const r = load(JSON.stringify(file));
    expect(r.ok).toBe(true);
    const e = r.ok ? r.history.entries[1]! : undefined;
    expect(e && e.kind === "tx" && e.effects.find((x) => x.code === "node.snapped")!.params.by).toBe(3);
  });

  it("refuses a version it does not know, and a file from the future", () => {
    const file = JSON.parse(draft("slice"));
    file.version = VERSION + 1;
    expect(load(JSON.stringify(file))).toEqual({ ok: false, fault: { code: "file.version", found: VERSION + 1, supported: VERSION } });
    file.version = 0;
    expect(load(JSON.stringify(file))?.ok).toBe(false);
  });
});

describe("3. invalidation: intent, span and span anchor reach the roof and the floor of both storeys; a name, a use and a finish reach nothing geometric", () => {
  const keys = (h: History, input: ReturnType<typeof tx>) => {
    const r = applyTransaction(h.head, input);
    if (!r.ok) throw new Error(JSON.stringify(r.reasons));
    return [...invalidated(r.doc, h.head, r.patch)].sort();
  };

  it("changing a courtyard's intent invalidates its roof and its storey's floor, and not its faces", () => {
    const { history, courtyard } = courtyardHouse();
    const k = keys(history, tx("cover", [{ op: "space.set", id: courtyard as never, intent: "covered" }]));
    expect(k).toContain("roof/roof_main");
    expect(k).toContain("floor/s_ground");
    expect(k.some((x) => x.startsWith("faces/"))).toBe(false);
  });

  it("setting a void invalidates the roof and the floor of both storeys, and the void; ending it does the same", () => {
    const { history, living } = voidHouse();
    const ended = keys(history, tx("end", [{ op: "space.set", id: living as never, intent: "covered", span: null }, ...[0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `vg_${i}` as never }))]));
    expect(ended).toEqual(expect.arrayContaining(["roof/roof_main", "floor/s_ground", "floor/s_upper", `void/${living}`]));
    const moved = keys(history, tx("move", [{ op: "space.set", id: living as never, spanAt: P(3200, 3200) }]));
    expect(moved).toEqual(expect.arrayContaining(["roof/roof_main", "floor/s_ground", "floor/s_upper", `void/${living}`]));
  });

  it("a name, a use and a floor finish invalidate nothing geometric: the labels of the storey and the adapter's product", () => {
    const { history, ring } = courtyardHouse();
    for (const change of [{ name: "Kitchen" }, { use: "kitchen" as const }, { floorFinish: "oak" }]) {
      expect(keys(history, tx("n", [{ op: "space.set", id: ring as never, ...change }]))).toEqual(["adapter/engine", "labels/s_ground"]);
    }
  });

  it("a wall moved on either storey invalidates the void that touches it, and the floor and roof of that storey", () => {
    const { history, living } = voidHouse();
    const upper = keys(history, tx("g", [{ op: "node.move", id: "vgn2" as never, to: P(4800, 4800) }]));
    expect(upper).toEqual(expect.arrayContaining([`void/${living}`, "floor/s_upper", "roof/roof_main"]));
    const lower = keys(history, tx("l", [{ op: "node.move", id: "g_sw" as never, to: P(-500, 7000) }, { op: "node.move", id: "g_nw" as never, to: P(-500, 0) }]));
    expect(lower).toEqual(expect.arrayContaining([`void/${living}`, "floor/s_ground"]));
  });

  it("the adapter's key is not a compiler product, and is named for what it is", () => {
    const { history } = buildSlice();
    const k = keys(history, tx("w", [{ op: "opening.move", id: "o_front" as never, from: mm(1200), to: mm(2100) }]));
    expect(k).toContain("adapter/engine");
    expect(k).not.toContain("engine");
  });
});

describe("4. merge: undos are replayed, and a wall or corner on no ring reaches the room it stands in", () => {
  it("a turn that renamed Studio and took the rename back does not publish it", () => {
    const main = studio();
    const room = Object.keys(main.head.spaces)[0]!;
    let b = openBranch(main, "turn");
    const rename = branchCommit(b, tx("ai-rename", [{ op: "space.set", id: room as never, name: "From the AI" }], "AI", "ai-1"));
    if (!rename.ok) throw new Error("rename");
    const taken = undo(rename.branch.history, { id: "ai-undo", at: AT, author: { ai: "ai-1" } });
    if (!taken.ok) throw new Error("undo");
    b = { ...rename.branch, history: taken.history };
    expect(b.history.head.spaces[room]!.name).toBe("Studio");
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.history.head.spaces[room]!.name).toBe("Studio");
    // The undo is an entry on the main line too, marked as merged, and the two entries are chained.
    expect(m.history.entries.map((e) => e.kind)).toEqual(expect.arrayContaining(["tx", "undo"]));
    const last = m.history.entries.at(-1)!;
    expect(last.kind === "undo" && last.mergedFrom?.branch).toBe("turn");
    expect(verifyChain(m.history.base, m.history.entries)).toEqual({ ok: true });
    expect(canonical(m.history.head)).toBe(canonical(main.head));
  });

  it("an undo that does not apply on the main line stops the merge, with the reasons", () => {
    const main = studio();
    const room = Object.keys(main.head.spaces)[0]!;
    let b = openBranch(main, "turn");
    for (const [id, name] of [["a1", "One"], ["a2", "Two"]] as const) {
      const r = branchCommit(b, tx(id, [{ op: "space.set", id: room as never, name }], "AI", "ai-1"));
      if (!r.ok) throw new Error(id);
      b = r.branch;
    }
    // A branch that undoes its first rename after its second one touched the same room: the undo cannot apply (a hand-made history; no turn makes one).
    const [first, second] = b.history.entries as [Entry, Entry];
    const forged = seal({ kind: "undo" as const, seq: 3, parent: second.digest, id: "forged-undo", at: AT, author: { ai: "ai-1" }, undoes: first.seq, patch: invert(first.patch) });
    b = { ...b, history: { ...b.history, entries: [first, second, forged] } };
    const m = mergeBranch(main, b);
    expect(m.ok).toBe(false);
    expect(!m.ok && m.stop.code).toBe("merge.rejected");
    expect(!m.ok && m.stop.code === "merge.rejected" && m.stop.tx).toBe("forged-undo");
    expect(!m.ok && m.stop.code === "merge.rejected" && m.stop.reasons.map((r) => r.code)).toContain("undo.conflict");
  });

  it("a corner that is the free end of a half wall reaches the room it stands in: a basin put in the room meets a turn that moves the corner", () => {
    let main = studio();
    const room = Object.keys(main.head.spaces)[0]!;
    // A half wall from the north wall into the room, ending free.
    main = must(main, tx("half", [{ op: "wall.add", id: "peninsula" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 1800), as: "tip" as never }, type: "wt" as never, role: { kind: "half", height: mm(900) } }]));
    let b = openBranch(main, "turn");
    const step = branchCommit(b, tx("ai-move", [{ op: "node.move", id: "tip" as never, to: P(2000, 1500) }], "AI", "ai-1"));
    if (!step.ok) throw new Error("move");
    b = step.branch;
    const person = must(main, tx("basin", [{ op: "fixture.add", id: "fx" as never, storey: "s0" as never, kind: "lavatory", at: P(3000, 2000) }]));
    const m = mergeBranch(person, b);
    expect(m.ok).toBe(false);
    expect(!m.ok && m.stop.code === "merge.touched" && m.stop.entities).toContain(`spaces/${room}`);
    // And the half wall itself reaches the room: a person renaming the room while the AI moves the wall.
    const renamed = must(main, tx("rename", [{ op: "space.set", id: room as never, name: "Kitchen" }]));
    const moved = openBranch(main, "turn2");
    const step2 = branchCommit(moved, tx("ai-wall", [{ op: "node.move", id: "tip" as never, to: P(2000, 1200) }], "AI", "ai-1"));
    if (!step2.ok) throw new Error("move 2");
    const m2 = mergeBranch(renamed, step2.branch);
    expect(m2.ok).toBe(false);
  });

  it("two people working in different rooms still merge", () => {
    const { history, spaces } = buildSlice();
    const b0 = openBranch(history, "turn");
    const s = branchCommit(b0, tx("ai-r", [{ op: "space.set", id: spaces.bathroom as never, name: "Ensuite" }], "AI", "ai-1"));
    if (!s.ok) throw new Error("step");
    const person = must(history, tx("p", [{ op: "space.set", id: spaces.living as never, name: "Lounge" }]));
    expect(mergeBranch(person, s.branch).ok).toBe(true);
  });
});

describe("5. catalogue ids are open, and transaction ids are unique in a history", () => {
  it("an unknown fixture kind is stored, reported in the result and in the diagnostics, and never refused", () => {
    const h = must(studio(), tx("wh", [{ op: "fixture.add", id: "heater" as never, storey: "s0" as never, kind: "grease-trap", at: P(1000, 1000) }]));
    expect(h.head.fixtures["heater"]!.kind).toBe("grease-trap");
    const e = h.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects).toContainEqual({ code: "catalogue.unknown", op: 0, at: "fixtures/heater", params: { id: "grease-trap" } });
    expect(unknownCatalogueIds(h.head)).toEqual([{ code: "catalogue.unknown", at: "fixtures/heater", id: "grease-trap" }]);
    // It round-trips, is judged by every structural check as any fixture is (it must stand in a room), and has nothing to draw in today's shape.
    const back = load(save(h));
    expect(back.ok && save(back.history)).toBe(save(h));
    expect(commit(h, tx("out", [{ op: "fixture.add", id: "lost" as never, storey: "s0" as never, kind: "toilet", at: P(20000, 20000) }])).ok).toBe(false);
    expect(Object.keys(toEngine(h.head, { stamp: STAMP }).elements).some((k) => k === "heater")).toBe(false);
  });

  it("the kinds the saved houses have are in the catalogue, with the demand of the verified record", () => {
    for (const kind of ["kitchen-sink", "washing-machine", "utility-sink", "floor-drain", "dishwasher"]) {
      expect(CATALOGUE[kind], kind).toBeDefined();
      const h = must(studio(), tx("k", [{ op: "fixture.add", id: "fx" as never, storey: "s0" as never, kind, at: P(1000, 1000) }]));
      const e = h.entries.at(-1)!;
      expect(e.kind === "tx" && e.effects.map((x) => x.code)).not.toContain("catalogue.unknown");
      expect(toEngine(h.head, { stamp: STAMP }).elements["fx"], kind).toBeDefined();
    }
  });

  it("a pipe of any system is stored; the four systems the model knows are judged by their ports (v1.7), and an unknown system or fixture is reported", () => {
    let h = must(studio(), tx("f", [
      { op: "fixture.add", id: "sink" as never, storey: "s0" as never, kind: "kitchen-sink", at: P(1000, 1000) },
      { op: "datum.add", id: "d_low" as never, name: "Low", elevation: mm(-1800) },
      { op: "datum.add", id: "d_high" as never, name: "High", elevation: mm(5400) },
      { op: "stack.add", id: "stk" as never, at: P(3000, 2500), from: "d_low" as never, to: "d_high" as never, diameter: mm(100) },
    ]));
    const pipe = (id: string, system: string, port: string, to: unknown) => tx(id, [{ op: "run.add", id: id as never, system: system as never, material: "PEX", from: { fixture: "sink" as never, port }, to: to as never, path: [], drop: 0 as never, diameter: mm(20) }]);
    const stack = { stack: "stk" as never, storey: "s0" as never };
    // a supply pipe from the cold port to an open end, a vent from the vent port to the stack
    h = must(h, pipe("supply", "supply-cold", "cold", { open: true }));
    h = must(h, pipe("vent", "vent", "vent", stack));
    const odd = must(h, pipe("steam", "steam", "cold", stack));
    const e = odd.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects).toContainEqual({ code: "catalogue.unknown", op: 0, at: "runs/steam", params: { id: "steam" } });
    expect(unknownCatalogueIds(odd.head)).toEqual([{ code: "catalogue.unknown", at: "runs/steam", id: "steam" }]);
    // The ports are judged: a cold-water port is not a drain port, nor a vent port; a supply pipe does not end at a stack
    expect(commit(h, pipe("drainage", "drain", "cold", stack)).ok).toBe(false);
    const wrongPort = commit(h, pipe("badvent", "vent", "cold", stack));
    expect(!wrongPort.ok && wrongPort.reasons.map((r) => r.code)).toContain("run.port-type");
    const atStack = commit(h, pipe("badsupply", "supply-cold", "cold", stack));
    expect(!atStack.ok && atStack.reasons.map((r) => r.code)).toContain("run.end-kind");
  });

  it("a transaction id is unique in a history: the same id with the same operations is an idempotent success", () => {
    const h = studio();
    const t = tx("once", [{ op: "datum.add", id: "d_x" as never, name: "X", elevation: mm(100) }]);
    const first = must(h, t);
    const again = commit(first, t);
    expect(again.ok).toBe(true);
    expect(again.ok && again.history).toBe(first);
    expect(again.ok && again.history.entries.length).toBe(first.entries.length);
    // Also from a loaded copy of the history, and after the entry has been undone.
    const loaded = load(save(first));
    if (!loaded.ok) throw new Error("load");
    const viaLoaded = commit(loaded.history, t);
    expect(viaLoaded.ok && viaLoaded.history.entries.length).toBe(first.entries.length);
  });

  it("the same id with different operations is tx.id-in-use, and stores nothing", () => {
    const first = must(studio(), tx("once", [{ op: "datum.add", id: "d_x" as never, name: "X", elevation: mm(100) }]));
    const r = commit(first, tx("once", [{ op: "datum.add", id: "d_y" as never, name: "Y", elevation: mm(200) }]));
    expect(r.ok === false && r.reasons).toEqual([{ code: "tx.id-in-use", op: null, at: "tx/once", params: { seq: first.entries.length } }]);
    expect(first.head.datums["d_y"]).toBeUndefined();
  });

  it("a branch merged twice is merged once", () => {
    const { history, spaces } = buildSlice();
    const b = branchCommit(openBranch(history, "turn"), tx("ai-r", [{ op: "space.set", id: spaces.bathroom as never, name: "Ensuite" }], "AI", "ai-1"));
    if (!b.ok) throw new Error("step");
    const once = mergeBranch(history, b.branch);
    if (!once.ok) throw new Error("merge");
    const twice = mergeBranch(once.history, b.branch);
    expect(twice.ok && twice.history.entries.length).toBe(once.history.entries.length);
  });
});

describe("6. roofs name their spaces; a wall may have its own height; three more uses", () => {
  /** A 8 m x 3 m studio cut into two rooms at x = 4 m. */
  const twoRooms = () => {
    const h = must(studio(8000, 3000), tx("cut", [{ op: "wall.add", id: "mid" as never, storey: "s0" as never, a: { at: P(4000, 0) }, b: { at: P(4000, 3000) }, type: "wt" as never }]));
    const [a, b] = Object.values(h.head.spaces).sort((x, y) => x.anchor.x - y.anchor.x).map((s) => s.id);
    return { h, west: a!, east: b! };
  };
  const roof = (id: string, spaces: string[], pitch: number) => ({ op: "roof.set" as const, id: id as never, storey: "s0" as never, form: "gable" as const, pitch: pitch as never, overhang: mm(300), spaces: spaces as never });

  it("two roofs on one storey, with two pitches, each over its own rooms (five saved houses have this)", () => {
    const { h, west, east } = twoRooms();
    const roofed = must(h, tx("roofs", [roof("r_low", [west], 140), roof("r_steep", [east], 577)]));
    expect(checkEverything(roofed.head)).toEqual([]);
    const low = roofPlates(roofed.head, roofed.head.roofs["r_low"]!);
    const steep = roofPlates(roofed.head, roofed.head.roofs["r_steep"]!);
    expect(low).toHaveLength(1);
    expect(low[0]!.outer.map((p) => p.x).sort((a, b) => a - b)[0]).toBe(-mm(300 + 50));
    expect(Math.max(...steep[0]!.outer.map((p) => p.x))).toBe(mm(8000 + 300 + 50));
    // In today's shape: two roofs with two pitches.
    const roofsOut = Object.values(toEngine(roofed.head, { stamp: STAMP }).elements).filter((e) => e.kind === "roof") as { id: string; pitchDeg: number }[];
    expect(roofsOut.map((r) => Math.round(r.pitchDeg)).sort((a, b) => a - b)).toEqual([8, 30]);
  });

  it("two roofs of a storey share no space; one that names an open space or a space of another storey is refused", () => {
    const { h, west, east } = twoRooms();
    const one = must(h, tx("one", [roof("r1", [west, east], 300)]));
    const shared = commit(one, tx("two", [roof("r2", [east], 500)]));
    expect(codes(shared)).toEqual(["roof.shared-space"]);
    const sky = commit(h, tx("sky", [{ op: "space.set", id: west as never, intent: "open-to-sky" }, roof("r3", [west], 300)]));
    expect(codes(sky)).toEqual(["roof.space"]);
    const { history, spaces } = buildSlice();
    const wrongStorey = commit(history, tx("w", [{ op: "roof.set", id: "r4" as never, storey: "s_upper" as never, form: "gable", pitch: 300 as never, overhang: mm(300), spaces: [spaces.living] as never }]));
    expect(codes(wrongStorey)).toEqual(["roof.space"]);
  });

  it("a roof without a list covers what is covered and under no other roof", () => {
    const { h, west, east } = twoRooms();
    const bare = (id: string) => ({ op: "roof.set" as const, id: id as never, storey: "s0" as never, form: "flat" as const, pitch: 0 as never, overhang: 0 as never });
    const first = must(h, tx("a", [roof("ra", [west], 200), bare("rb")]));
    expect(first.head.roofs["rb"]!.spaces).toEqual([east]);
    const none = commit(first, tx("c", [bare("rc")]));
    expect(codes(none)).toEqual(["roof.space"]);
  });

  describe("a roof follows its spaces", () => {
    it("a room cut from a covered room is covered by the same roof, and the roof says it followed", () => {
      const h = must(studio(6000, 3000), tx("r", [{ op: "roof.set", id: "r" as never, storey: "s0" as never, form: "gable", pitch: 300 as never, overhang: mm(300) }]));
      const room = Object.keys(h.head.spaces)[0]!;
      const cut = must(h, tx("cut", [{ op: "wall.add", id: "m" as never, storey: "s0" as never, a: { at: P(1500, 0) }, b: { at: P(1500, 3000) }, type: "wt" as never }]));
      const child = Object.values(cut.head.spaces).find((s) => s.id !== room)!.id;
      expect(cut.head.roofs["r"]!.spaces.slice().sort()).toEqual([room, child].sort());
      const e = cut.entries.at(-1)!;
      expect(e.kind === "tx" && e.effects).toContainEqual(expect.objectContaining({ code: "roof.followed", at: "roofs/r", params: { added: 1, dropped: 0 } }));
      expect(roofPlates(cut.head, cut.head.roofs["r"]!)[0]!.holes).toEqual([]);
    });

    it("a space joined into another: the roof names the one that survived", () => {
      const { h, west, east } = twoRooms();
      const roofed = must(h, tx("r", [roof("r", [west, east], 300)]));
      const joined = must(roofed, tx("join", [{ op: "wall.remove", id: "mid" as never, survivor: east as never }]));
      expect(joined.head.roofs["r"]!.spaces).toEqual([east]);
      expect(checkEverything(joined.head)).toEqual([]);
    });

    it("a roof whose last space ends ends with it, and says so", () => {
      const h = must(studio(), tx("r", [{ op: "roof.set", id: "r" as never, storey: "s0" as never, form: "flat", pitch: 0 as never, overhang: 0 as never }]));
      const gone = must(h, tx("gone", [0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `cw${i}` as never }))));
      expect(gone.head.roofs["r"]).toBeUndefined();
      const e = gone.entries.at(-1)!;
      expect(e.kind === "tx" && e.effects.map((x) => x.code)).toContain("roof.ended");
    });

    it("a space made open to the sky is taken out of its roof", () => {
      const { history, courtyard, ring } = courtyardHouse();
      const covered = must(history, tx("cover", [{ op: "space.set", id: courtyard as never, intent: "covered" }, { op: "roof.set", id: "roof_main" as never, storey: "s_ground" as never, form: "flat", pitch: 0 as never, overhang: mm(450), spaces: [ring, courtyard] as never }]));
      const open = must(covered, tx("open", [{ op: "space.set", id: courtyard as never, intent: "open-to-sky" }]));
      expect(open.head.roofs["roof_main"]!.spaces).toEqual([ring]);
    });
  });

  describe("a wall's own height", () => {
    const gable = (height?: number, role?: { kind: "half"; height: never }) =>
      tx("g", [{ op: "wall.add", id: "end" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never, ...(height !== undefined ? { height: mm(height) } : {}), ...(role ? { role } : {}) }]);

    it("is optional, and a wall without one is as tall as its storey", () => {
      const h = must(studio(), gable());
      expect(h.head.walls["end"]!.height).toBeUndefined();
      const out = toEngine(h.head, { stamp: STAMP }).elements["end"] as { heightMm: number };
      expect(out.heightMm).toBe(2700);
    });

    it("a gable end taller than its storey is accepted, carries a taller opening, and is that tall in today's shape", () => {
      let h = must(studio(), gable(3600));
      h = must(h, tx("win", [{ op: "opening.add", id: "high" as never, wall: "end" as never, kind: "window", style: "fixed", from: mm(500), to: mm(1500), sill: mm(1800), head: mm(3300) }]));
      expect((toEngine(h.head, { stamp: STAMP }).elements["end"] as { heightMm: number }).heightMm).toBe(3600);
      // On a wall as tall as the storey the same window is too high.
      const plain = must(studio(), gable());
      expect(codes(commit(plain, tx("win", [{ op: "opening.add", id: "high" as never, wall: "end" as never, kind: "window", style: "fixed", from: mm(500), to: mm(1500), sill: mm(1800), head: mm(3300) }])))).toContain("opening.height");
    });

    it("must be positive, at most two storeys, and not on a half wall, counter or guard (they have their role's height)", () => {
      expect(codes(commit(studio(), gable(5600)))).toEqual(["wall.height"]);
      expect(codes(commit(studio(), tx("z", [{ op: "wall.add", id: "end" as never, storey: "s0" as never, a: { at: P(2000, 0) }, b: { at: P(2000, 3000) }, type: "wt" as never, height: 0 as never }])))).toEqual(["wall.height"]);
      expect(codes(commit(studio(), gable(3000, { kind: "half", height: mm(900) } as never)))).toEqual(["wall.height"]);
    });

    it("can be set and cleared, and round-trips", () => {
      let h = must(studio(), gable());
      h = must(h, tx("tall", [{ op: "wall.setHeight", id: "end" as never, height: mm(3300) }]));
      expect(h.head.walls["end"]!.height).toBe(mm(3300));
      const back = load(save(h));
      expect(back.ok && save(back.history)).toBe(save(h));
      h = must(h, tx("clear", [{ op: "wall.setHeight", id: "end" as never, height: null }]));
      expect(h.head.walls["end"]!.height).toBeUndefined();
      expect(codes(commit(h, tx("nope", [{ op: "wall.setHeight", id: "ghost" as never, height: mm(3000) }])))).toEqual(["ref.missing"]);
    });
  });

  it("an elevator, a pantry and an outdoor space are uses, and are carried to today's shape (an elevator room is not made `other`)", () => {
    const h = must(studio(), tx("cut", [{ op: "wall.add", id: "m1" as never, storey: "s0" as never, a: { at: P(1000, 0) }, b: { at: P(1000, 3000) }, type: "wt" as never }, { op: "wall.add", id: "m2" as never, storey: "s0" as never, a: { at: P(2500, 0) }, b: { at: P(2500, 3000) }, type: "wt" as never }]));
    const ids = Object.values(h.head.spaces).sort((a, b) => a.anchor.x - b.anchor.x).map((s) => s.id);
    const set = must(h, tx("uses", [
      { op: "space.set", id: ids[0] as never, use: "elevator" },
      { op: "space.set", id: ids[1] as never, use: "pantry" },
      { op: "space.set", id: ids[2] as never, use: "outdoor", intent: "open-to-sky" },
    ]));
    const rooms = Object.values(toEngine(set.head, { stamp: STAMP }).elements).filter((e) => e.kind === "room") as { id: string; roomType: string }[];
    expect(Object.fromEntries(rooms.map((r) => [r.id, r.roomType]))).toEqual({ [ids[0]!]: "elevator", [ids[1]!]: "pantry", [ids[2]!]: "other" });
  });
});

describe("7. the operations the slice lacked, and datums in reach", () => {
  it("datum.set changes a height or a name: everything on it follows, and the checks run again", () => {
    const h = must(studio(), tx("win", [{ op: "opening.add", id: "win" as never, wall: "cw0" as never, kind: "window", style: "fixed", from: mm(500), to: mm(1500), sill: mm(900), head: mm(2400) }]));
    const lower = commit(h, tx("low", [{ op: "datum.set", id: "d1" as never, elevation: mm(2300) }]), undefined, { crossCheck: true });
    expect(codes(lower)).toEqual(["opening.height"]);
    const lowered = must(h, tx("ok", [{ op: "datum.set", id: "d1" as never, elevation: mm(3000), name: "Higher plate" }]));
    expect(lowered.head.datums["d1"]).toMatchObject({ elevation: mm(3000), name: "Higher plate" });
    expect(codes(commit(h, tx("squat", [{ op: "datum.set", id: "d1" as never, elevation: mm(1000) }])))).toContain("storey.height");
    expect(codes(commit(h, tx("ghost", [{ op: "datum.set", id: "ghost" as never, name: "x" }])))).toEqual(["ref.missing"]);
  });

  it("fixture.move moves a fixture, and refuses to leave it outside every room", () => {
    const h = must(studio(), tx("basin", [{ op: "fixture.add", id: "fx" as never, storey: "s0" as never, kind: "lavatory", at: P(1000, 1000) }]));
    const moved = must(h, tx("move", [{ op: "fixture.move", id: "fx" as never, at: P(3000, 2000), rotation: 90 }]));
    expect(moved.head.fixtures["fx"]).toMatchObject({ at: P(3000, 2000), rotation: 90 });
    expect(codes(commit(h, tx("out", [{ op: "fixture.move", id: "fx" as never, at: P(9000, 9000) }]), undefined, { crossCheck: true }))).toEqual(["fixture.outside-space"]);
    expect(codes(commit(h, tx("ghost", [{ op: "fixture.move", id: "ghost" as never, at: P(1000, 1000) }])))).toEqual(["ref.missing"]);
  });

  it("wallType.set changes a thickness: the room inside the walls follows, and a wall too thin is refused", () => {
    const h = studio(4000, 3000);
    const room = Object.keys(h.head.spaces)[0]!;
    const before = toEngine(h.head, { stamp: STAMP }).elements[room] as { polygon: { x: number }[] };
    const thick = must(h, tx("thick", [{ op: "wallType.set", id: "wt" as never, thickness: mm(300), name: "Thick" }]));
    const after = toEngine(thick.head, { stamp: STAMP }).elements[room] as { polygon: { x: number }[] };
    expect(Math.min(...after.polygon.map((p) => p.x))).toBeGreaterThan(Math.min(...before.polygon.map((p) => p.x)));
    expect(codes(commit(h, tx("thin", [{ op: "wallType.set", id: "wt" as never, thickness: mm(2) }])))).toEqual(["wall.thickness"]);
    expect(codes(commit(h, tx("ghost", [{ op: "wallType.set", id: "ghost" as never, name: "x" }])))).toEqual(["ref.missing"]);
  });

  it("node.remove heals a corner two walls run straight through, and says which walls hold one that is in use", () => {
    // A wall from a corner into the room and another continuing it: the corner between them is straight.
    const h = must(studio(), tx("line", [
      { op: "wall.add", id: "w1" as never, storey: "s0" as never, a: { node: "c0" as never }, b: { at: P(1000, 1000), as: "mid" as never }, type: "wt" as never },
      { op: "wall.add", id: "w2" as never, storey: "s0" as never, a: { node: "mid" as never }, b: { at: P(2000, 2000), as: "end" as never }, type: "wt" as never },
    ]));
    expect(Object.keys(h.head.nodes)).toContain("mid");
    const healed = must(h, tx("heal", [{ op: "node.remove", id: "mid" as never }]));
    expect(healed.head.nodes["mid"]).toBeUndefined();
    expect(Object.values(healed.head.walls).filter((w) => w.id === "w1" || w.id === "w2")).toHaveLength(1);
    const e = healed.entries.at(-1)!;
    expect(e.kind === "tx" && e.effects.map((x) => x.code)).toContain("wall.healed");
    // A corner that is a real corner (the room's), or one with three walls, is held by its walls.
    const held = commit(h, tx("held", [{ op: "node.remove", id: "c1" as never }]));
    expect(held.ok === false && held.reasons).toEqual([{ code: "node.in-use", op: 0, at: "nodes/c1", params: { walls: 2 } }]);
    expect(codes(commit(h, tx("ghost", [{ op: "node.remove", id: "ghost" as never }])))).toEqual(["ref.missing"]);
  });

  it("storey.remove takes away a storey with nothing on it, and refuses one with something, counting it", () => {
    const base = studio();
    const upper = must(base, tx("up", [{ op: "datum.add", id: "d2" as never, name: "Plate 2", elevation: mm(5400) }, { op: "storey.add", id: "s1" as never, name: "Upper", floor: "d1" as never, top: "d2" as never }]));
    const gone = must(upper, tx("gone", [{ op: "storey.remove", id: "s1" as never }]));
    expect(gone.head.storeys["s1"]).toBeUndefined();
    expect(gone.head.datums["d2"]).toBeDefined();
    const busy = commit(base, tx("busy", [{ op: "storey.remove", id: "s0" as never }]));
    expect(busy.ok === false && busy.reasons[0]).toMatchObject({ code: "storey.in-use", params: { nodes: 4, walls: 4, spaces: 1 } });
    expect(codes(commit(base, tx("ghost", [{ op: "storey.remove", id: "ghost" as never }])))).toEqual(["ref.missing"]);
    // The history of what happened on a removed storey stays: the ids it retired are still never reused.
    const emptied = must(base, tx("empty", [0, 1, 2, 3].map((i): Operation => ({ op: "wall.remove", id: `cw${i}` as never }))));
    const removed = must(emptied, tx("rm", [{ op: "storey.remove", id: "s0" as never }]));
    expect(Object.keys(removed.head.retired)).toHaveLength(1);
    expect(checkEverything(removed.head)).toEqual([]);
  });

  it("a datum changed by the person meets whatever the turn did on a storey that stands on it, though the turn never touched the datum", () => {
    const { history, spaces } = buildSlice();
    const b = branchCommit(openBranch(history, "turn"), tx("ai-wall", [{ op: "space.set", id: spaces.bedroom as never, name: "Bedroom 1" }, { op: "wall.setHeight", id: "u_ext_0" as never, height: mm(3000) }], "AI", "ai-1"));
    if (!b.ok) throw new Error("turn");
    const person = must(history, tx("raise", [{ op: "datum.set", id: "d_plate" as never, elevation: mm(5600) }]));
    const m = mergeBranch(person, b.branch);
    expect(m.ok).toBe(false);
    expect(!m.ok && m.stop.code === "merge.touched" && m.stop.entities).toEqual(expect.arrayContaining(["datums/d_plate"]));
    // On a storey that stands on other datums the same turn merges.
    const elsewhere = must(history, tx("ground", [{ op: "datum.set", id: "d_slab" as never, elevation: mm(-1900) }]));
    expect(mergeBranch(elsewhere, b.branch).ok).toBe(true);
  });
});

describe("9. slivers", () => {
  const triangle = (apexMm: number) => tx("tri", [
    { op: "wall.add", id: "t0" as never, storey: "s0" as never, a: { at: P(0, 0), as: "ta" as never }, b: { at: P(1000, 0), as: "tb" as never }, type: "wt" as never },
    { op: "wall.add", id: "t1" as never, storey: "s0" as never, a: { node: "tb" as never }, b: { at: P(500, apexMm), as: "tc" as never }, type: "wt" as never },
    { op: "wall.add", id: "t2" as never, storey: "s0" as never, a: { node: "tc" as never }, b: { node: "ta" as never }, type: "wt" as never },
  ]);
  const flat = () => must(createHistory(emptyDoc("Lab")), tx("l1", setup));

  it("a face under 0.01 m2 cannot take a space: it is refused, with its area", () => {
    // 1000 mm along the base and 15 mm up: 7 500 mm2, a thin triangle whose walls are all long enough and whose corners are all clear of each other.
    const r = commit(flat(), triangle(15), undefined, { crossCheck: true });
    expect(r.ok === false && r.reasons.map((x) => x.code)).toEqual(["space.sliver"]);
    expect(r.ok === false && r.reasons[0]!.params).toMatchObject({ area: 750_000, least: 1_000_000 });
  });

  it("a face just over it is a room", () => {
    // 25 mm up: 12 500 mm2.
    const r = commit(flat(), triangle(25));
    expect(r.ok).toBe(true);
  });
});
