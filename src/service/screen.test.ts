import { completeTestTurn } from "./turn-test-fixtures";
// A turn's actions that need a screen, through the service and a window's client: asked of the window, in order, with words where there is none.
import "@hearth/checks";
import { describe, expect, it } from "vitest";
import { loadHouse } from "@hearth/compiler/testing";
import { HouseClient, inProcessTransport, type AskHandler } from "./client";
import { HouseService } from "./house-service";
import { houseText } from "./house-text";
import { MemoryStorage } from "./storage";
import { NO_SCREEN } from "./screen-desk";
import { TurnRunner } from "./turns";

const HEADER = { id: "house_a", createdAt: "2026-11-18T09:00:00.000Z" };
const copyOf = () => ({ id: "house_a", name: "x", elements: {}, levels: [] }) as never;
const call = (turnId: string, tool: string, args: unknown, callId: string) => ({ type: "tool.call" as const, threadId: "th", turnId, callId, itemId: callId, tool, args, houseId: "house_a" });
const quiet = new AbortController().signal;
const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));

async function start(askMs?: number) {
  const svc = new HouseService({ storage: new MemoryStorage(), host: "desktop", saveDelayMs: 0, turns: (host) => new TurnRunner(host), ...(askMs ? { askMs } : {}) });
  const history = loadHouse("slice");
  const w = svc.connect(() => undefined);
  await w.request("create", { id: "house_a", name: history.head.name, text: houseText(HEADER, history), copy: copyOf(), origin: "scratch" });
  const window = async (on: string | null, handler: AskHandler | null, offer = true) => {
    const client = new HouseClient(inProcessTransport(svc));
    client.onAsk(handler);
    if (offer) await client.request("screenOffer", { offer: true, on });
    return client;
  };
  return { svc, window, w };
}

describe("an action of a turn that needs a screen", () => {
  it("is asked of the window that has the house on its screen, in its place among the turn's other actions", async () => {
    const { svc, window, w } = await start();
    const seen: string[] = [];
    const client = await window("house_a", async (ask) => {
      seen.push(`${ask.tool} on ${ask.house} for ${ask.turn}`);
      return { ok: true, text: "a picture of the plan" };
    });
    const opener = await window(null, null, false);
    await opener.request("turnOpen", { turn: "tu_s", id: "house_a" });
    const order: string[] = [];
    const run = (tool: string, args: unknown, id: string) => svc.houseTools.run(call("tu_s", tool, args, id), quiet)!.then((r) => { order.push(`${tool}:${r.ok}`); return r; });
    const results = await Promise.all([
      run("house_set_name", { name: "First" }, "c1"),
      run("editor_capture_plan", {}, "c2"),
      run("house_set_name", { name: "Second" }, "c3"),
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, true, true]);
    expect(results[1]).toEqual({ ok: true, text: "a picture of the plan" });
    expect(order).toEqual(["house_set_name:true", "editor_capture_plan:true", "house_set_name:true"]);
    expect(seen).toEqual(["editor_capture_plan on house_a for tu_s"]);
    client.close();
    opener.close();
    void w;
  });

  it("says in words that there is no screen, at once, and the turn goes on and merges", async () => {
    const { svc, window, w } = await start();
    const client = await window(null, null, false);
    await client.request("turnOpen", { turn: "tu_n", id: "house_a" });
    const t0 = Date.now();
    const asked = await svc.houseTools.run(call("tu_n", "editor_capture_plan", {}, "c1"), quiet)!;
    expect(asked).toEqual({ ok: false, text: NO_SCREEN });
    expect(Date.now() - t0).toBeLessThan(500);
    expect((await svc.houseTools.run(call("tu_n", "house_set_name", { name: "Still changed" }, "c2"), quiet)!).ok).toBe(true);
    await completeTestTurn(svc, "tu_n");
    expect(await client.request("turnMerge", { turn: "tu_n" })).toMatchObject({ ok: true });
    void w;
  });

  it("is answered in words when the window that was asked closes before it answers, and the one that comes next is asked instead", async () => {
    const { svc, window } = await start();
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => { release = r; });
    const first = await window("house_a", async () => { await held; return { ok: true, text: "too late" }; });
    const opener = await window(null, null, false);
    await opener.request("turnOpen", { turn: "tu_c", id: "house_a" });
    const running = svc.houseTools.run(call("tu_c", "editor_capture_three", {}, "c1"), quiet)!;
    await settle();
    const second = await window("house_a", async () => ({ ok: true, text: "from the second window" }));
    first.close();
    expect(await running).toEqual({ ok: true, text: "from the second window" });
    release();
    second.close();
  });

  it("tells the window to stop when the loop gives up on the action, and takes nothing from it afterwards", async () => {
    const { svc, window } = await start();
    let stopped = false;
    let finish: () => void = () => undefined;
    const client = await window("house_a", (_ask, signal) => new Promise((resolve) => {
      signal.addEventListener("abort", () => { stopped = true; });
      finish = () => resolve({ ok: true, text: "very late" });
    }));
    await client.request("turnOpen", { turn: "tu_g", id: "house_a" });
    const gaveUp = new AbortController();
    const running = svc.houseTools.run(call("tu_g", "editor_capture_plan", {}, "c1"), gaveUp.signal)!;
    await settle();
    gaveUp.abort();
    expect(await running).toMatchObject({ ok: false });
    await settle();
    expect(stopped).toBe(true);
    finish();
    await settle();
    // the turn goes on with the next action
    expect((await svc.houseTools.run(call("tu_g", "house_inspect", {}, "c2"), quiet)!).ok).toBe(true);
  });

  it("is answered in words after the time a window is given, so nothing hangs", async () => {
    const { svc, window } = await start(30);
    const client = await window("house_a", () => new Promise(() => undefined));
    await client.request("turnOpen", { turn: "tu_t", id: "house_a" });
    const t0 = Date.now();
    const result = await svc.houseTools.run(call("tu_t", "editor_capture_plan", {}, "c1"), quiet)!;
    expect(result).toMatchObject({ ok: false, text: expect.stringContaining("did not answer in time") });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("is answered in words when the window cannot do it, and a connection that cannot be asked cannot offer", async () => {
    const { svc, window, w } = await start();
    const client = await window("house_a", null);
    await client.request("turnOpen", { turn: "tu_x", id: "house_a" });
    expect(await svc.houseTools.run(call("tu_x", "explore_go_to", {}, "c1"), quiet)!).toMatchObject({ ok: false });
    await expect(w.request("screenOffer", { offer: true, on: "house_a" })).rejects.toThrow("cannot be asked");
  });

  it("leaves a window that began a turn asked first, and gives the turn on to the window that takes over", async () => {
    const { svc, window } = await start();
    const answers: string[] = [];
    const mine = await window("house_a", async () => { answers.push("mine"); return { ok: true, text: "mine" }; });
    const theirs = await window("house_a", async () => { answers.push("theirs"); return { ok: true, text: "theirs" }; });
    await theirs.request("turnOpen", { turn: "tu_o", id: "house_a" });
    await svc.houseTools.run(call("tu_o", "editor_capture_plan", {}, "c1"), quiet);
    expect(svc.turns!.handOver("tu_o", "tu_o2")).toBe(true);
    await svc.houseTools.run(call("tu_o2", "editor_capture_plan", {}, "c2"), quiet);
    expect(answers).toEqual(["theirs", "theirs"]);
    void mine;
  });

  it("review of #191: a window that reloads in the middle of its own request is still the one that began it, and is asked first, not another window that has the house open", async () => {
    const { svc, window } = await start();
    const answers: string[] = [];
    const bystander = await window("house_a", async () => { answers.push("bystander"); return { ok: true, text: "bystander" }; });
    // the window begins a turn, and is known by the id it keeps for its life
    const before = new HouseClient(inProcessTransport(svc));
    await before.request("screenOffer", { offer: true, on: "house_a", window: "w_mine" });
    await before.request("turnOpen", { turn: "tu_reload", id: "house_a", window: "w_mine" });
    // ... and reloads: the old connection goes, a new one comes, with the same id
    before.close();
    expect((await bystander.request("turnList", { id: "house_a" }))[0]).toMatchObject({ turn: "tu_reload", attended: false });
    const after = new HouseClient(inProcessTransport(svc));
    after.onAsk(async () => { answers.push("reloaded"); return { ok: true, text: "reloaded" }; });
    await after.request("screenOffer", { offer: true, on: "house_a", window: "w_mine" });
    expect((await bystander.request("turnList", { id: "house_a" }))[0]).toMatchObject({ turn: "tu_reload", attended: true });
    const result = await svc.houseTools.run(call("tu_reload", "editor_capture_plan", {}, "c1"), quiet)!;
    expect(result).toEqual({ ok: true, text: "reloaded" });
    expect(answers).toEqual(["reloaded"]);
  });

  it("review of #191: an action Hearth has not got is told so, with no window asked; sending the house out with the window gone has words of its own", async () => {
    const { svc, window } = await start();
    const asked: string[] = [];
    const looker = await window("house_a", async (ask) => { asked.push(ask.tool); return { ok: true, text: "done" }; });
    const opener = new HouseClient(inProcessTransport(svc));
    await opener.request("turnOpen", { turn: "tu_words", id: "house_a", window: "w_gone" });
    expect(await svc.houseTools.run(call("tu_words", "editor_do_a_cartwheel", {}, "c1"), quiet)!).toEqual({ ok: false, text: "That action is not available." });
    expect(await svc.houseTools.run(call("tu_words", "whatever_unknown", {}, "c2"), quiet)!).toEqual({ ok: false, text: "That action is not available." });
    expect(asked).toEqual([]);
    // the window the request was made in is gone: the other window that has the house is not made to download it
    opener.close();
    const out = await svc.houseTools.run(call("tu_words", "house_send_out", { platform: "freecad" }, "c3"), quiet)!;
    expect(out).toMatchObject({ ok: false, text: expect.stringContaining("send the house out") });
    expect(asked).toEqual([]);
    looker.close();
  });
});
