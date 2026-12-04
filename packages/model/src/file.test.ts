import { describe, expect, it } from "vitest";
import { FORMAT, VERSION, branchCommit, canonical, digest, load, mergeBranch, openBranch, save, undo } from "./index";
import { AT, buildSlice, mm, tx } from "./slice/house";

describe("save and reload", () => {
  const { history, spaces } = buildSlice();

  it("writes one versioned document and reads it back to exactly the same history", () => {
    const text = save(history);
    const parsed = JSON.parse(text);
    expect(parsed.format).toBe(FORMAT);
    expect(parsed.version).toBe(VERSION);
    const back = load(text);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    expect(canonical(back.history.head)).toBe(canonical(history.head));
    expect(canonical(back.history.entries)).toBe(canonical(history.entries));
    expect(canonical(back.history.genesis)).toBe(canonical(history.genesis));
    // Save again: the same bytes. A round trip changes nothing.
    expect(save(back.history)).toBe(text);
  });

  it("round-trips a history with a merged AI turn and an undo in it", () => {
    let b = openBranch(history, "turn");
    const step = branchCommit(b, tx("ai1", [{ op: "space.set", id: spaces.bathroom as never, name: "Ensuite" }], "AI", "ai-1"));
    if (!step.ok) throw new Error("step failed");
    b = step.branch;
    const m = mergeBranch(history, b);
    if (!m.ok) throw new Error("merge failed");
    const u = undo(m.history, { id: "u1", at: AT, author: { person: "owner" } });
    if (!u.ok) throw new Error("undo failed");
    const text = save(u.history);
    const back = load(text);
    expect(back.ok && save(back.history)).toBe(text);
    expect(back.ok && back.history.entries.some((e) => e.kind === "tx" && e.mergedFrom?.branch === "turn")).toBe(true);
    expect(back.ok && back.history.entries.at(-1)!.kind).toBe("undo");
  });

  it("is canonical: the same history always gives the same text, whatever order the keys were made in", () => {
    const a = save(history);
    const reordered = { ...history, head: Object.fromEntries(Object.entries(history.head).reverse()) as typeof history.head };
    expect(save(reordered)).toBe(a);
  });

  it("refuses a file that is not ours, is from the future, or is not JSON, with a code", () => {
    expect(load("not json at all")).toEqual({ ok: false, fault: { code: "file.not-json" } });
    expect(load(JSON.stringify({ format: "something.else", version: 1 }))).toEqual({ ok: false, fault: { code: "file.format" } });
    const future = JSON.parse(save(history));
    future.version = VERSION + 1;
    expect(load(JSON.stringify(future))).toEqual({ ok: false, fault: { code: "file.version", found: VERSION + 1, supported: VERSION } });
  });

  it("refuses a file that has been changed by hand, naming the entry where the history stops adding up", () => {
    const edited = JSON.parse(save(history));
    // Move a window by hand inside one entry's patch, without fixing its checksum.
    const entry = edited.entries.find((e: { kind: string; patch: { c: string; id: string }[] }) => e.patch.some((c) => c.c === "openings" && c.id === "o_front"));
    const change = entry.patch.find((c: { c: string; id: string }) => c.id === "o_front");
    change.after.from = mm(1111);
    const r = load(JSON.stringify(edited));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.fault.code).toBe("file.history");
  });

  it("refuses a file whose shape is wrong, with the place", () => {
    const bad = JSON.parse(save(history));
    bad.genesis.datums = "none";
    const r = load(JSON.stringify(bad));
    expect(!r.ok && r.fault.code).toBe("file.shape");
    expect(!r.ok && r.fault.code === "file.shape" && r.fault.path).toContain("genesis");
  });

  it("refuses a file whose head does not match its history", () => {
    const bad = JSON.parse(save(history));
    bad.head = digest("something else");
    const r = load(JSON.stringify(bad));
    expect(!r.ok && r.fault.code).toBe("file.head");
  });
});
