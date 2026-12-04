// The service's requests to a window for what needs a screen: one window asked, one answer taken, a bounded wait, and words where no window can.
import { describe, expect, it } from "vitest";
import { NO_OPENER_FOR_SEND, NO_SCREEN, SCREEN_CANCELLED, SCREEN_TOO_SLOW, SCREEN_WENT_AWAY, ScreenDesk, isPlain } from "./screen-desk";
import type { AskMessage, ServiceMessage } from "./protocol";

function window(desk: ScreenDesk, on: string | null, offering = true) {
  const sent: ServiceMessage[] = [];
  let broken = false;
  const peer = desk.add((m) => {
    if (broken) throw new Error("gone");
    sent.push(m);
  });
  desk.offer(peer, offering, on);
  const asks = () => sent.filter((m): m is AskMessage => m.kind === "ask");
  return { peer, sent, asks, break: () => { broken = true; } };
}
const base = { house: "A", turn: "t1", tool: "editor_capture_plan", args: {} };
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("the service's requests for the screen", () => {
  it("says at once, in words, that there is no screen to ask, and waits for nothing", async () => {
    const desk = new ScreenDesk();
    expect(await desk.ask({ ...base, opener: null })).toEqual({ ok: false, text: NO_SCREEN });
    // a window that never said it can answer is not asked
    const w = window(desk, "A", false);
    expect(await desk.ask({ ...base, opener: w.peer })).toEqual({ ok: false, text: NO_SCREEN });
    expect(w.asks()).toEqual([]);
    expect(desk.waiting).toBe(0);
  });

  it("asks one window, and gives the AI that window's answer", async () => {
    const desk = new ScreenDesk();
    const w = window(desk, "A");
    const running = desk.ask({ ...base, opener: null });
    expect(w.asks()).toHaveLength(1);
    expect(w.asks()[0]).toMatchObject({ turn: "t1", house: "A", tool: "editor_capture_plan" });
    desk.answer(w.peer, { kind: "answer", id: w.asks()[0]!.id, ok: true, value: { ok: true, text: "a picture" } });
    expect(await running).toEqual({ ok: true, text: "a picture" });
    expect(desk.waiting).toBe(0);
  });

  it("asks the window that has the house on its screen, the one that began the turn first, and never two at once", async () => {
    const desk = new ScreenDesk();
    const elsewhere = window(desk, "B");
    const first = window(desk, "A");
    const opener = window(desk, "A");
    const running = desk.ask({ ...base, opener: opener.peer });
    expect(opener.asks()).toHaveLength(1);
    expect(first.asks()).toEqual([]);
    expect(elsewhere.asks()).toEqual([]);
    desk.answer(opener.peer, { kind: "answer", id: opener.asks()[0]!.id, ok: true, value: { ok: true, text: "from the opener" } });
    expect(await running).toMatchObject({ text: "from the opener" });
  });

  it("asks the window that began the turn when no window has the house on its screen (the person went to another house)", async () => {
    const desk = new ScreenDesk();
    const other = window(desk, "B");
    const opener = window(desk, "B");
    const running = desk.ask({ ...base, opener: opener.peer });
    expect(opener.asks()).toHaveLength(1);
    desk.answer(opener.peer, { kind: "answer", id: opener.asks()[0]!.id, ok: true, value: { ok: false, text: "that house is not on screen" } });
    expect(await running).toEqual({ ok: false, text: "that house is not on screen" });
    expect(other.asks()).toEqual([]);
  });

  it("takes an answer from the window that was asked only, and only once", async () => {
    const desk = new ScreenDesk();
    const asked = window(desk, "A");
    const bystander = window(desk, "B");
    const running = desk.ask({ ...base, opener: null });
    const id = asked.asks()[0]!.id;
    desk.answer(bystander.peer, { kind: "answer", id, ok: true, value: { ok: true, text: "forged" } });
    expect(desk.waiting).toBe(1);
    desk.answer(asked.peer, { kind: "answer", id, ok: true, value: { ok: true, text: "real" } });
    desk.answer(asked.peer, { kind: "answer", id, ok: true, value: { ok: true, text: "again" } });
    expect(await running).toEqual({ ok: true, text: "real" });
  });

  it("does not take a malformed answer for a picture", async () => {
    const desk = new ScreenDesk();
    const w = window(desk, "A");
    const running = desk.ask({ ...base, opener: null });
    desk.answer(w.peer, { kind: "answer", id: w.asks()[0]!.id, ok: true, value: { nothing: true } as never });
    expect(await running).toMatchObject({ ok: false });
    const again = desk.ask({ ...base, opener: null });
    desk.answer(w.peer, { kind: "answer", id: w.asks()[1]!.id, ok: false, message: "boom" });
    expect(await again).toMatchObject({ ok: false });
  });

  it("goes to the next window when the asked one goes away before it answers, and says so in words when there is none", async () => {
    const desk = new ScreenDesk();
    const a = window(desk, "A");
    const b = window(desk, "A");
    const running = desk.ask({ ...base, opener: null });
    expect(a.asks()).toHaveLength(1);
    desk.remove(a.peer);
    expect(b.asks()).toHaveLength(1);
    desk.remove(b.peer);
    expect(await running).toEqual({ ok: false, text: SCREEN_WENT_AWAY });
    expect(desk.waiting).toBe(0);
  });

  it("skips a window it cannot reach, and a window that says it can no longer answer is as good as gone", async () => {
    const desk = new ScreenDesk();
    const dead = window(desk, "A");
    dead.break();
    const live = window(desk, "A");
    const running = desk.ask({ ...base, opener: dead.peer });
    expect(live.asks()).toHaveLength(1);
    desk.offer(live.peer, false, null);
    expect(await running).toEqual({ ok: false, text: SCREEN_WENT_AWAY });
  });

  it("waits only as long as it is given, then answers in words, tells the window to stop, and takes no late answer", async () => {
    const desk = new ScreenDesk(10_000);
    const w = window(desk, "A");
    const running = desk.ask({ ...base, opener: null, timeoutMs: 20 });
    const id = w.asks()[0]!.id;
    expect(await running).toEqual({ ok: false, text: SCREEN_TOO_SLOW });
    expect(w.sent.at(-1)).toEqual({ kind: "cancel", id });
    desk.answer(w.peer, { kind: "answer", id, ok: true, value: { ok: true, text: "late" } });
    expect(desk.waiting).toBe(0);
  });

  it("is given up when the caller gives up, and tells the window", async () => {
    const desk = new ScreenDesk();
    const w = window(desk, "A");
    const gave = new AbortController();
    const running = desk.ask({ ...base, opener: null, signal: gave.signal });
    gave.abort();
    expect(await running).toEqual({ ok: false, text: SCREEN_CANCELLED });
    expect(w.sent.at(-1)).toMatchObject({ kind: "cancel" });
    const before = new AbortController();
    before.abort();
    expect(await desk.ask({ ...base, opener: null, signal: before.signal })).toEqual({ ok: false, text: SCREEN_CANCELLED });
    expect(w.asks()).toHaveLength(1);
    await tick();
  });

  it("review of #191: a window that is replaced while it is still there is told to stop, so that two windows never do one action", async () => {
    const desk = new ScreenDesk();
    const first = window(desk, "A");
    const second = window(desk, "A");
    const running = desk.ask({ ...base, opener: first.peer });
    const id = first.asks()[0]!.id;
    // the first window says it can no longer answer (its executor went away) while it has the request
    desk.offer(first.peer, false, null);
    expect(first.sent.at(-1)).toEqual({ kind: "cancel", id });
    expect(second.asks()).toHaveLength(1);
    // its late answer is not taken, and the second's is
    desk.answer(first.peer, { kind: "answer", id, ok: true, value: { ok: true, text: "from the first" } });
    desk.answer(second.peer, { kind: "answer", id, ok: true, value: { ok: true, text: "from the second" } });
    expect(await running).toEqual({ ok: true, text: "from the second" });
  });

  it("review of #191: sending the house out is asked only of the window the request was made in, and says so in words when that one is gone", async () => {
    const desk = new ScreenDesk();
    const bystander = window(desk, "A");
    const opener = window(desk, "B");
    const running = desk.ask({ ...base, tool: "house_send_out", opener: opener.peer, openerOnly: true });
    expect(opener.asks()).toHaveLength(1);
    expect(bystander.asks()).toEqual([]);
    desk.answer(opener.peer, { kind: "answer", id: opener.asks()[0]!.id, ok: true, value: { ok: true, text: "sent" } });
    expect(await running).toEqual({ ok: true, text: "sent" });
    // the opener is gone: a window that has the house on screen is not asked to download it
    desk.remove(opener.peer);
    expect(await desk.ask({ ...base, tool: "house_send_out", opener: opener.peer, openerOnly: true })).toEqual({ ok: false, text: NO_OPENER_FOR_SEND });
    expect(bystander.asks()).toEqual([]);
    expect(NO_OPENER_FOR_SEND).not.toBe(NO_SCREEN);
  });

  it("review of #191: a window's own plain words reach the AI; a message a program wrote does not", async () => {
    const desk = new ScreenDesk();
    const w = window(desk, "A");
    const plainAsk = desk.ask({ ...base, opener: null });
    desk.answer(w.peer, { kind: "answer", id: w.asks()[0]!.id, ok: false, message: "This design pass lost its house. Open the house and ask again to continue." });
    expect(await plainAsk).toEqual({ ok: false, text: "This design pass lost its house. Open the house and ask again to continue." });
    const technical = desk.ask({ ...base, opener: null });
    desk.answer(w.peer, { kind: "answer", id: w.asks()[1]!.id, ok: false, message: "TypeError: Cannot read properties of undefined (reading 'editor')" });
    expect(await technical).toEqual({ ok: false, text: "That could not be done on the screen." });
    expect(isPlain("")).toBe(false);
    expect(isPlain("a\nb")).toBe(false);
    expect(isPlain("x".repeat(400))).toBe(false);
    expect(isPlain("    at run (file.js:10:3)")).toBe(false);
    expect(isPlain("That house isn't on screen, so no picture was taken.")).toBe(true);
  });

  it("review of #191: one window asked by two turns on two houses at once answers each on its own", async () => {
    const desk = new ScreenDesk();
    const w = window(desk, "A");
    desk.offer(w.peer, true, "A");
    const one = desk.ask({ house: "A", turn: "t_a", tool: "editor_capture_plan", args: {}, opener: w.peer });
    const two = desk.ask({ house: "B", turn: "t_b", tool: "editor_capture_three", args: {}, opener: w.peer });
    expect(w.asks().map((a) => [a.turn, a.house])).toEqual([["t_a", "A"], ["t_b", "B"]]);
    const [first, second] = w.asks();
    // answered in the other order
    desk.answer(w.peer, { kind: "answer", id: second!.id, ok: true, value: { ok: true, text: "three of B" } });
    desk.answer(w.peer, { kind: "answer", id: first!.id, ok: true, value: { ok: true, text: "plan of A" } });
    expect(await one).toEqual({ ok: true, text: "plan of A" });
    expect(await two).toEqual({ ok: true, text: "three of B" });
  });

  it("review of #191: finds the window by the id it keeps, whichever connection it has now", () => {
    const desk = new ScreenDesk();
    const before = window(desk, "A");
    desk.offer(before.peer, true, "A", "w_1");
    desk.remove(before.peer);
    expect(desk.peerOfWindow("w_1")).toBeNull();
    const after = window(desk, "A");
    desk.offer(after.peer, true, "A", "w_1");
    expect(desk.peerOfWindow("w_1")).toBe(after.peer);
  });
});
