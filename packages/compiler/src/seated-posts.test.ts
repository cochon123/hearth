/** A post stands up to the beams it carries, and everything that reads the building reads that one length. */
import { describe, expect, it } from "vitest";
import { commit } from "@hearth/model";
import { compile, compileFull, compileIncremental } from "./index";
import { dirtyKeys } from "./invalidate";
import { structureHouse } from "./testing";

describe("a post and the beams it carries are settled once", () => {
  const share = (depth: number) => {
    const r = commit(structureHouse(), { id: "shared", at: "2026-11-28T10:00:00.000Z", author: { person: "t" }, ops: [
      { op: "beam.add", id: "b_shallow", storey: "s_ground", a: { x: 30000, y: 35000 }, b: { x: 30000, y: 0 }, width: 890, depth, material: "lvl", supports: [{ post: "p_living" }, { wall: "g_ext_0" }] },
    ] } as never);
    if (!r.ok) throw new Error(JSON.stringify(r.reasons));
    return compile(r.history.head);
  };

  it("the post stands to the deepest beam on it, and a shallower beam, clear of it, has no bearing there", () => {
    const b = share(2500);
    const post = b.posts.find((p) => p.post === "p_living")!;
    expect(post.head).toBe(24000);
    const shallow = b.beams.find((m) => m.beam === "b_shallow")!;
    // it hangs 50 mm above the post: over it in plan, but it bears nothing on it, whatever the model says it rests on
    expect(shallow.z0).toBe(24500);
    expect(shallow.seats.filter((s) => s.support === "post:p_living")).toHaveLength(1);
    // the end on the post has no bearing; its other end, on the wall, keeps its own
    expect(shallow.bearing).toEqual({ a: 0, b: 1000 });
    // the deeper beam still sits over the post
    expect(b.beams.find((m) => m.beam === "b_living")!.seats.some((s) => s.support === "post:p_living")).toBe(true);
  });

  it("beams as deep as each other all keep their seat on the post", () => {
    const b = share(3000);
    expect(b.posts.find((p) => p.post === "p_living")!.head).toBe(24000);
    expect(b.beams.find((m) => m.beam === "b_shallow")!.seats.some((s) => s.support === "post:p_living")).toBe(true);
  });

  // The framing schedule's length of each post is held in drawings/seated-posts.test.ts.
  it("the structure's height, the physical member and the drawn post are the one length", () => {
    for (const b of [compile(structureHouse().head), share(2500)]) {
      expect(b.posts.length).toBeGreaterThan(0);
      for (const post of b.posts) {
        const length = post.head - post.z0;
        const fact = b.structure.posts.find((v) => v.post === post.post)!;
        // the model's own height is kept for the rules: the post as tall as its storey
        expect(fact.height, post.id).toBe(post.z1 - post.z0);
        const member = b.physicalStructure.members.find((m) => m.id === `post/${post.post}`)!;
        expect(fact.length, post.id).toBe(length);
        expect(Math.hypot(member.b.x - member.a.x, member.b.y - member.a.y, member.b.z - member.a.z), post.id).toBeCloseTo(length, 6);
      }
    }
  });

  it("a changed beam is announced to the post it stands up to, so an incremental compile is the compile from nothing", () => {
    const first = structureHouse();
    const next = commit(first, { id: "deeper", at: "2026-11-28T11:00:00.000Z", author: { person: "t" }, ops: [{ op: "beam.set", id: "b_living", depth: 3500 }] } as never);
    expect(next.ok, JSON.stringify(!next.ok && next.reasons)).toBe(true);
    if (!next.ok) return;
    const patch = next.entry.patch;
    const incremental = compileIncremental(compileFull(first.head), next.history.head, patch);
    expect(incremental.building.posts.find((p) => p.post === "p_living")!.head).toBe(23500);
    expect(JSON.stringify(incremental.building)).toBe(JSON.stringify(compileFull(next.history.head).building));
    expect(dirtyKeys(next.history.head, first.head, patch).has("post/p_living")).toBe(true);
    expect(incremental.changed.has("post/p_living")).toBe(true);
  });
});
