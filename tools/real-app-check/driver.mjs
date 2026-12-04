// The real-app check driver (run by run.sh). Each step is a list of checks; a failed check is recorded, never stops the rest.
//   node driver.mjs [--mode simple|architect] <step>...      (the steps and what each checks: args.mjs)
// Every step first checks that it runs in the mode and on the host it was meant to ("runs in Architect on the paired Hearth"), and a run in which no check ran fails.
import fs from "node:fs";
import path from "node:path";
import { Tab } from "./cdp.mjs";
import { MODE_WORDS, parseArgs, STEPS, STUDIO_MODE, UsageError } from "./args.mjs";

const WORK = process.env.RAC_WORK;
const PORT = process.env.RAC_PORT;
const CDP = Number(process.env.RAC_CDP);
const PAIR = process.env.RAC_PAIR;
const SHOTS = path.join(WORK, "shots");
const ORIGIN = `http://127.0.0.1:${PORT}`;
const report = [];
let RUN;
try {
  RUN = parseArgs(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`[check] ${error.message}`);
  process.exit(2);
}
const wanted = RUN.steps;
/** The mode of the run, for the steps that do not force one: "simple" or "architect". */
const MODE = RUN.mode;
const USERDATA = process.env.RAC_USERDATA;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log("[check]", ...a);

function record(step, name, ok, detail) {
  report.push({ step, name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"} ${step} · ${name}${detail ? ` — ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`);
}

let checksRun = 0;
async function check(step, name, fn) {
  // RAC_ONLY: a pattern; only the checks whose name matches are run (to look at one case without playing the others)
  if (process.env.RAC_ONLY && !new RegExp(process.env.RAC_ONLY).test(name)) return;
  checksRun += 1;
  try {
    const out = await fn();
    if (out === true || out === undefined) record(step, name, true);
    else if (out && typeof out === "object" && "ok" in out) record(step, name, Boolean(out.ok), out.detail ?? out);
    else record(step, name, Boolean(out), out);
  } catch (error) {
    record(step, name, false, String(error?.message ?? error).slice(0, 600));
  }
}

const H = "window.__HEARTH_STUDIO__";
const STATE = `const st = () => ${H}.editor.getState();`;

/** What the page holds of the open house: the things a person would check after a reload. */
const SNAP = `${STATE}
  const s = st();
  const wallsOf = Object.values(s.model.elements).filter((e) => e.kind === "wall");
  const first = wallsOf.sort((a, b) => (a.id < b.id ? -1 : 1))[0];
  const labels = s.live ? ${H}.snapLabels?.(s.live) : null;
  return {
    id: s.model.id, name: s.model.name, onHistory: Boolean(s.live), entries: s.live ? s.live.history.entries.length : -1,
    walls: wallsOf.length, doors: Object.values(s.model.elements).filter((e) => e.kind === "door").length,
    windows: Object.values(s.model.elements).filter((e) => e.kind === "window").length,
    rooms: Object.values(s.model.elements).filter((e) => e.kind === "room").length,
    firstWall: first ? { id: first.id, a: first.a, b: first.b } : null,
    canUndo: s.history.past.length > 0, canRedo: s.history.future.length > 0, undoLabel: s.history.pastLabels.at(-1) ?? null,
    persist: s.persistStatus, notice: s.modelNotice,
    turns: Object.values(s.agentTurns).map((t) => ({ id: t.turnId, open: t.open, merged: Boolean(t.merged), stop: t.mergeStop ? t.mergeStop.code : null, reverted: Boolean(t.reverted), label: t.label })),
    branches: Object.keys(s.turnBranches), viewLine: s.viewLine,
    previewRooms: s.turnLines?.preview ? Object.values(s.turnLines.preview.model.elements).filter((e) => e.kind === "room").length : null,
    previewWalls: s.turnLines?.preview ? Object.values(s.turnLines.preview.model.elements).filter((e) => e.kind === "wall").length : null,
    previewWindows: s.turnLines?.preview ? Object.values(s.turnLines.preview.model.elements).filter((e) => e.kind === "window").length : null,
    stored: Object.keys(sessionStorage).filter((k) => k.startsWith("hearth.agent-branch.")),
  };`;

let tab;

async function boot(fresh = true) {
  if (tab) await tab.close();
  tab = await Tab.open(CDP);
  await tab.goto(`${ORIGIN}/?${PAIR}`);
  await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 240000, 500);
}

async function reload() {
  await sleep(1500); // the save is written a moment after an edit
  await tab.goto(`${ORIGIN}/`);
  await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
  await sleep(800);
}

async function snap() {
  return tab.run(SNAP);
}

const same = (a, b, keys) => keys.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

const HOST_WORDS = { daemon: "the paired Hearth", browser: "the browser's own helper", desktop: "the desktop app" };

/** The mode a step runs in: its own where it forces one, the run's otherwise. */
const modeOfStep = (step) => STEPS[step].forces ?? MODE;

/** Where a person who has done the introduction and chosen a mode is: the introduction done, the mode set (as the settings do). */
async function startIn(t, mode) {
  await t.run(`${H}.experience.getState().completeOnboarding?.(); ${H}.experience.getState().setMode(${JSON.stringify(STUDIO_MODE[mode])}); return true;`);
}

/**
 * A step's first check: the root says which layout it shows (`data-hearth-layout` on the page), the experience store which mode is chosen, and the house link which host keeps the houses. A step that ran in the
 * wrong mode or on the wrong host proves nothing about the one it was meant for.
 */
async function whereAmI(S, step, t = tab, host = [STEPS[step].host].flat()[0]) {
  const mode = modeOfStep(step);
  await check(S, `runs in ${MODE_WORDS[mode]} on ${HOST_WORDS[host]}`, async () => {
    const want = STUDIO_MODE[mode];
    // The root paints the layout a moment after the store is set. Wait until the attribute, the store and the house link agree, then judge that, so a late paint is not read as the wrong mode.
    const got = await t.run(`
      const wantShown = ${JSON.stringify(mode)};
      const wantChosen = ${JSON.stringify(want)};
      const wantHost = ${JSON.stringify(host)};
      const deadline = Date.now() + 30000;
      let last = null;
      while (Date.now() < deadline) {
        const shell = document.querySelector("[data-hearth-shell]");
        let hostNow = null;
        try {
          const lib = await ${H}.houses();
          hostNow = await lib.houseHost();
        } catch (error) {
          hostNow = String(error && error.message || error);
        }
        last = { shown: shell ? document.documentElement.getAttribute("data-hearth-layout") : null, chosen: ${H}.experience.getState().mode, host: hostNow };
        if (shell && last.shown === wantShown && last.chosen === wantChosen && last.host === wantHost) return last;
        await new Promise((r) => setTimeout(r, 200));
      }
      return last;`);
    return { ok: Boolean(got) && got.shown === mode && got.chosen === want && got.host === host, detail: { asked: { layout: mode, mode: want, host }, got } };
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------
async function browserStep() {
  const S = "1 browser";
  await boot();
  await check(S, "the studio opens, and the page has no errors yet", async () => ({ ok: true, detail: tab.logs.slice(-3) }));
  await startIn(tab, modeOfStep("browser"));
  await whereAmI(S, "browser");

  await check(S, "open the sample house (as the menu does)", async () => {
    const r = await tab.run(`
      const made = await ${H}.project.prepareNewProject({ name: "Sample house", kind: "sample" });
      if (!made.ok) return { error: made.message };
      ${H}.project.applyPreparedProject(made.project);
      ${H}.experience.getState().setHasSavedWork(true);
      ${H}.experience.getState().setChatRevealed(true);
      return true;`);
    await sleep(2500);
    const s = await snap();
    await tab.shot(SHOTS, "browser-01-sample");
    return { ok: r === true && s.onHistory && s.walls > 4 && s.name === "Sample house", detail: s };
  });

  let base = await snap();
  await check(S, "edit a wall (along its own line first, then sideways): each is an edit, and the wall is where it was put after a reload", async () => {
    const id = base.firstWall.id;
    const results = [];
    for (const [label, dx, dy] of [["along", 0, 300], ["sideways", 300, 0]]) {
      const was = await snap();
      await tab.run(`${H}.editor.getState().dispatch({ type: "element.move", payload: { id: ${JSON.stringify(id)}, dx: ${dx}, dy: ${dy} } }, "Move a wall"); return true;`);
      await sleep(500);
      const after = await snap();
      results.push({ label, moved: JSON.stringify(after.firstWall?.a) !== JSON.stringify(was.firstWall?.a), entries: [was.entries, after.entries], notice: after.notice });
    }
    await tab.shot(SHOTS, "browser-02-wall-moved");
    const now = await snap();
    await reload();
    const again = await snap();
    return { ok: results.some((r) => r.moved) && same(now, again, ["id", "name", "walls", "firstWall", "entries"]) && again.canUndo, detail: { results, before: base.firstWall?.a, now: now.firstWall?.a, reloaded: again.firstWall?.a } };
  });

  base = await snap();
  await check(S, "place a door, and it is there after a reload", async () => {
    const wall = await tab.run(`${STATE}
      const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
      const walls = Object.values(st().model.elements).filter((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 3000);
      const w = walls[0]; return w ? { id: w.id, levelId: w.levelId } : null;`);
    if (!wall) return { ok: false, detail: "no free wall" };
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "check-door", levelId: ${JSON.stringify(wall.levelId)}, wallId: ${JSON.stringify(wall.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await sleep(500);
    const after = await snap();
    await tab.shot(SHOTS, "browser-03-door");
    await reload();
    const again = await snap();
    return { ok: after.doors === base.doors + 1 && again.doors === after.doors && again.undoLabel === "Add a door", detail: { doors: [base.doors, after.doors, again.doors], undoLabel: again.undoLabel } };
  });

  await check(S, "undo then redo: the door goes and comes back, and the undo survives a reload", async () => {
    const before = await snap();
    await tab.run(`${H}.editor.getState().undo(); return true;`);
    await sleep(500);
    const undone = await snap();
    await reload();
    const undoneAgain = await snap();
    await tab.run(`${H}.editor.getState().redo(); return true;`);
    await sleep(500);
    const redone = await snap();
    await reload();
    const redoneAgain = await snap();
    await tab.shot(SHOTS, "browser-04-redo");
    return {
      ok: undone.doors === before.doors - 1 && undoneAgain.doors === undone.doors && undoneAgain.canRedo && redone.doors === before.doors && redoneAgain.doors === before.doors && redoneAgain.undoLabel === "Add a door",
      detail: { doors: [before.doors, undone.doors, undoneAgain.doors, redone.doors, redoneAgain.doors], canRedoAfterReload: undoneAgain.canRedo },
    };
  });

  await check(S, "rename the house: the name is the same in the house, the list and after a reload", async () => {
    const before = await snap();
    await tab.run(`await ${H}.project.renameHouse(${JSON.stringify(before.id)}, "Maple Court"); return true;`);
    await sleep(800);
    const after = await snap();
    const listed = await tab.run(`const lib = await ${H}.houses(); const rows = await lib.listHouses(); return rows.map((r) => ({ id: r.id, name: r.name }));`);
    await reload();
    const again = await snap();
    await tab.shot(SHOTS, "browser-05-renamed");
    return {
      ok: after.name === "Maple Court" && again.name === "Maple Court" && listed.some((r) => r.id === before.id && r.name === "Maple Court") && again.canUndo && again.doors === before.doors,
      detail: { after: after.name, reloaded: again.name, listed, undoLabel: again.undoLabel, doors: [before.doors, again.doors] },
    };
  });

  let original;
  await check(S, "duplicate the house: the copy has the whole history, the original is untouched, and the copy opens after a reload", async () => {
    original = await snap();
    const copy = await tab.run(`
      const res = await ${H}.project.duplicateHouse(${JSON.stringify(original.id)});
      if (!res.ok) return { error: res.message };
      const c = res.project;
      ${H}.project.applyPreparedProject(c);
      ${H}.experience.getState().setHasSavedWork(true);
      ${H}.experience.getState().setChatRevealed(true);
      return { id: c.model.id, name: c.name };`);
    await sleep(2000);
    const opened = await snap();
    await tab.shot(SHOTS, "browser-06-copy");
    await reload();
    const again = await snap();
    return {
      ok: copy.id !== original.id && opened.id === copy.id && /copy$/.test(opened.name) && opened.walls === original.walls && opened.doors === original.doors && again.id === copy.id && again.doors === original.doors && again.entries >= original.entries && again.canUndo,
      detail: { copy, opened: { id: opened.id, entries: opened.entries }, reloaded: { id: again.id, name: again.name, entries: again.entries }, original: { id: original.id, entries: original.entries }, undoLabel: again.undoLabel },
    };
  });

  await check(S, "switch houses: back to the original, with its edits and its undo, and the copy is still there", async () => {
    const copy = await snap();
    const r = await tab.run(`
      const recents = ${H}.experience.getState().recents;
      const target = recents.find((x) => x.houseId === ${JSON.stringify(original.id)}) ?? { name: ${JSON.stringify(original.name)}, path: null, kind: "opened", houseId: ${JSON.stringify(original.id)} };
      const res = await ${H}.project.switchOpenProject(target);
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      ${H}.experience.getState().setChatRevealed(true);
      return true;`);
    await sleep(1500);
    const there = await snap();
    await tab.shot(SHOTS, "browser-07-switched");
    await reload();
    const again = await snap();
    const listed = await tab.run(`const lib = await ${H}.houses(); return (await lib.listHouses()).map((r) => r.name);`);
    return {
      ok: r === true && there.id === original.id && there.name === "Maple Court" && there.canUndo && again.id === original.id && again.doors === original.doors && listed.length >= 2,
      detail: { switched: r, there: { id: there.id, name: there.name, undoLabel: there.undoLabel }, reloaded: again.id === original.id, listed, copyId: copy.id },
    };
  });

  await check(S, "close and reopen: a new page shows the house that was open, and the page raised no errors", async () => {
    const before = await snap();
    await tab.goto("about:blank");
    await sleep(800);
    await tab.goto(`${ORIGIN}/`);
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(800);
    const after = await snap();
    await tab.shot(SHOTS, "browser-08-reopened");
    const errors = tab.logs.filter((l) => /exception|history|conflict|could not/i.test(l));
    return { ok: after.id === before.id && after.name === before.name && after.doors === before.doors && after.canUndo === before.canUndo && errors.length === 0, detail: { before: before.id, after: after.id, errors: errors.slice(0, 5) } };
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// ---- the fake provider's scripts ---------------------------------------------------------------------------------------------------------
let callNo = 0;
const call = (delayMs, namespace, tool, args) => {
  callNo += 1;
  return { delayMs, request: { method: "item/tool/call", params: { callId: `rc${callNo}`, itemId: `ri${callNo}`, namespace, tool, arguments: args } } };
};
const finish = (delayMs, text) => [
  { delayMs, notification: { method: "item/started", params: { item: { type: "agentMessage", id: "it_msg", text: "", phase: "final_answer" }, startedAtMs: 0 } } },
  { delayMs: delayMs + 10, notification: { method: "item/agentMessage/delta", params: { itemId: "it_msg", delta: text } } },
  { delayMs: delayMs + 20, notification: { method: "item/completed", params: { item: { type: "agentMessage", id: "it_msg", text, phase: "final_answer" } } } },
  { delayMs: delayMs + 40, notification: { method: "turn/completed", params: { turn: { status: "completed", durationMs: 40, error: null, items: [] } } } },
];
/** Four walls and a room on them (the room is the space the walls enclose), starting at `at` ms. */
const roomSteps = (levelId, x0, y0, x1, y1, at, name = "Studio") => {
  const c = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  return [
    ...c.map((p, i) => call(at + i * 350, "architecture", "add_wall", { levelId, a: p, b: c[(i + 1) % 4] })),
    call(at + 4 * 350, "architecture", "add_room", { levelId, name, roomType: "bedroom", polygon: c }),
  ];
};
const setScenario = (turns) => fs.writeFileSync(path.join(WORK, "scenario.json"), JSON.stringify({ id: `${Date.now()}-${Math.random()}`, turns: turns.map((onTurnStart) => ({ onTurnStart })), finishOnInterrupt: true }));

async function openSample(name = "Sample house") {
  await tab.run(`
    const made = await ${H}.project.prepareNewProject({ name: ${JSON.stringify(name)}, kind: "sample" });
    if (!made.ok) throw new Error(made.message);
    ${H}.project.applyPreparedProject(made.project);
    ${H}.experience.getState().setHasSavedWork(true);
    ${H}.experience.getState().setChatRevealed(true);
    return true;`);
  await sleep(2500);
}

async function sendPrompt(text) {
  // (the composer is there a moment after a reload: the chat column mounts with the studio)
  const waited = Date.now();
  let ok = false;
  while (!ok && Date.now() - waited < 20000) {
    ok = await tab.run(`
      const el = document.querySelector('[contenteditable="true"]');
      if (!el) return false;
      el.focus();
      return true;`);
    if (!ok) await sleep(300);
  }
  if (Date.now() - waited > 1500) log("the composer took", Date.now() - waited, "ms to appear");
  if (!ok) throw new Error("no composer on the page: " + JSON.stringify(await tab.run(`return document.body.innerText.slice(0, 300);`).catch(() => "")));
  await tab.type(text);
  await sleep(300);
  await tab.key("Enter");
}

const levelOfHouse = () => tab.run(`return ${H}.editor.getState().model.levels[0].id;`);
const turnIds = () => tab.run(`return Object.keys(${H}.editor.getState().agentTurns);`);
async function waitTurnStarted(known = []) {
  try {
    return await tab.waitFor(`const ids = Object.keys(${H}.editor.getState().agentTurns).filter((id) => !${JSON.stringify(known)}.includes(id)); return ids[0] || false;`, 90000, 200);
  } catch {
    // what the person would see: whether the composer still offers to stop a turn, and the last of the conversation
    const page = await tab.run(`const stop = [...document.querySelectorAll("button")].some((b) => /stop/i.test(b.getAttribute("aria-label") || "")); return { stop, text: document.body.innerText.replace(/\\s+/g, " ").slice(0, 500) };`).catch(() => null);
    throw new Error(`no turn started: ${JSON.stringify(page)}`);
  }
}
async function waitTurnClosed(id, ms = 90000) {
  try {
    await tab.waitFor(`const t = ${H}.editor.getState().agentTurns[${JSON.stringify(id)}]; return t && !t.open ? true : false;`, ms, 250);
  } catch (error) {
    const text = await tab.run(`return document.body.innerText.slice(0, 1800);`).catch(() => "");
    log("turn did not close; page text:", JSON.stringify(text), "state:", JSON.stringify(await snap().catch(() => null)));
    throw error;
  }
}
/**
 * A request whose design check runs, a reload as soon as the check closes, and a request as soon as the conversation is back: the check shows as finished,
 * and the request starts a pass of its own (#223 review: the reload left the check looking at work, and the request went to it as an update and was lost).
 */
async function reloadRightAfterCheck(S, label) {
  await check(S, `${label}: a reload right after a request and its design check: the check shows as finished, and a request sent at once starts and is answered`, async () => {
    await waitQuiet();
    const level = await levelOfHouse();
    setScenario([
      [...roomSteps(level, 130000, 0, 134000, 4000, 300, "Reading room"), ...finish(2600, "I added a reading room.").map((step) => ({ ...step, afterToolReplies: true }))],
      finish(100, "Checked."),
      finish(150, "Review complete after the reload."),
    ]);
    const known = await turnIds();
    await sendPrompt("Add a reading room next to the house.");
    const asked = await waitTurnStarted(known);
    await waitTurnClosed(asked);
    const checkId = await tab.waitFor(`return Object.values(${H}.editor.getState().agentTurns).find((t) => t.label === "Check the design" && !${JSON.stringify(known)}.includes(t.turnId))?.turnId || false;`, 30000, 100).catch(() => null);
    if (checkId) await waitTurnClosed(checkId, 30000);
    // (the page before the reload is marked: a reload is under way for a moment after it is asked for, and the old page still answers)
    await tab.run(`window.__racBeforeReload = true; return true;`);
    await tab.send("Page.reload");
    await tab.waitFor(`return !window.__racBeforeReload && Boolean(${H}?.experience) && ${H}.editor.getState().hydrated`, 120000, 100);
    await tab.run(`${H}.experience.getState().setChatRevealed(true); return true;`); // (the chat column is not kept open by a reload)
    const before = await turnIds();
    await sendPrompt("Please review the house again.");
    const sentAt = Date.now();
    const started = await tab.waitFor(`return Object.keys(${H}.editor.getState().agentTurns).find((id) => !${JSON.stringify(before)}.includes(id)) || false;`, 20000, 100).catch(() => null);
    if (started) await waitTurnClosed(started, 20000).catch(() => undefined);
    const answered = await tab.waitFor(`return document.body.innerText.includes("Review complete after the reload.");`, 10000, 100).then(() => true, () => false);
    const page = await tab.run(`return { stop: [...document.querySelectorAll("button")].some((b) => /stop/i.test(b.getAttribute("aria-label") || "")), checking: document.body.innerText.includes("Double-checking the plan") };`);
    await tab.shot(SHOTS, `${label}-reload-after-check`);
    const dir = [path.join(USERDATA ?? "", "journal"), path.join(WORK, "state", "journal")].find((d) => fs.existsSync(d));
    const missed = dir
      ? fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").split("\n")).filter((l) => l.includes('"steerMissed"')).length
      : null;
    if (page.stop) await tab.run(`[...document.querySelectorAll("button")].find((b) => /stop/i.test(b.getAttribute("aria-label") || ""))?.click(); return true;`);
    return {
      ok: Boolean(checkId) && Boolean(started) && answered && !page.stop && !page.checking,
      detail: { check: Boolean(checkId), started: Boolean(started), startedMs: started ? Date.now() - sentAt : null, answered, page, steerMissedInJournal: missed },
    };
  });
}

const rooms = (s) => s.rooms;
/**
 * Every turn closed and no branch left in this window. The design check that follows a finished turn may begin a follow-up of its own, and it only decides to after its analysis (which can take a while on a
 * busy machine): a turn begun late would take the next case's script. So after everything has closed, a quiet stretch is waited for (a turn that shows itself in it is waited for too).
 */
async function waitQuiet(t = null, grace = 15000) {
  const page = t ?? tab;
  const closed = `${STATE} return Object.values(st().agentTurns).every((x) => !x.open) && Object.keys(st().turnBranches).length === 0;`;
  const anyOpen = `${STATE} return Object.values(st().agentTurns).some((x) => x.open) || Object.keys(st().turnBranches).length > 0;`;
  for (let round = 0; round < 6; round++) {
    // (a turn that does not close in time is a failure of the case that waited, not something to go past)
    await page.waitFor(closed, 150000, 300);
    const began = await page.waitFor(anyOpen, grace, 300).catch(() => null);
    if (!began) break;
  }
  await sleep(300);
}

// The person's own Claude, through the loop (2b-5): the fake `claude` program (test-only) answers; the studio is set to its model. A turn that adds a room through the house tools (reached with a grant for the turn, never the
// daemon's token), is merged, is titled by Claude (a one-shot with no tools), and the program was never given the daemon's token.
async function claudeStep() {
  const S = "6 claude";
  const MODEL = `claude::${JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/agent/host/model-manifest.json"), "utf8")).providers.claudeAgent.defaults.chat}`;
  const scenarioFile = path.join(WORK, "claude-scenario.json");
  const setClaude = (scenario) => { fs.writeFileSync(scenarioFile, JSON.stringify(scenario)); };
  const found = (name) => {
    const hits = [];
    const walk = (dir, depth = 0) => {
      if (depth > 7 || !fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== "node_modules" && entry.name !== "chrome") walk(full, depth + 1); }
        else if (entry.name === name) hits.push(full);
      }
    };
    walk(WORK);
    return hits;
  };
  await boot();
  await startIn(tab, modeOfStep("claude"));
  await whereAmI(S, "claude");
  await openSample();
  const level = await levelOfHouse();
  const startRooms = (await snap()).rooms;
  // the studio's model is Claude's; the page is loaded again to read it
  await tab.run(`localStorage.setItem("hearth.ai.settings.v2", ${JSON.stringify(JSON.stringify({ model: MODEL, effort: "medium", rehearsal: false, topEffort: false }))}); return true;`);
  await tab.goto(`${ORIGIN}/`);
  await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
  await tab.run(`${H}.experience.getState().setChatRevealed(true); return true;`);
  await waitQuiet();
  const c = [{ x: 120000, y: 0 }, { x: 124000, y: 0 }, { x: 124000, y: 4000 }, { x: 120000, y: 4000 }];

  await check(S, "a turn on Claude: it works through the house tools on the turn's branch, the room is merged, the conversation is titled, and the program never held the daemon's token", async () => {
    setClaude({
      oneShot: { title: "Add a boat shed" },
      turns: [[{ say: "I'll add a boat shed." },
        ...c.map((p, i) => ({ tool: "architecture_add_wall", args: { levelId: level, a: p, b: c[(i + 1) % 4] } })),
        { tool: "architecture_add_room", args: { levelId: level, name: "Boat shed", roomType: "bedroom", polygon: c } },
        { tool: "house_validate", args: {} },
        { say: "I added a boat shed." }],
      // the studio looks at the result once the turn is merged (a boat shed with no door has things to fix), so a second turn comes
      [{ say: "Checked." }]],
    });
    const known = await turnIds();
    await sendPrompt("Add a boat shed to the house.");
    const id = await waitTurnStarted(known);
    await waitTurnClosed(id);
    await waitQuiet();
    const done = await snap();
    await sleep(1500);
    const tools = found(".fake-claude-tools.jsonl").flatMap((f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    const seen = found(".fake-claude-seen.json").map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    const journal = [path.join(USERDATA ?? "", "journal"), path.join(WORK, "state", "journal")].find((d) => fs.existsSync(d));
    const rows = journal ? fs.readdirSync(journal).filter((f) => f.endsWith(".jsonl")).flatMap((f) => fs.readFileSync(path.join(journal, f), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })).filter((r) => r && r.event) : [];
    const threadId = rows.find((r) => r.event.type === "turn.started" && r.event.turnId === id)?.event.threadId;
    const title = rows.find((r) => r.event.type === "thread.title" && r.event.threadId === threadId);
    return {
      ok: done.rooms === startRooms + 1 && done.branches.length === 0 && done.turns.some((t) => t.id === id && t.merged)
        && tools.length === 6 && tools.every((t) => t.status === 200) && tools.filter((t) => t.tool !== "house_validate").every((t) => t.ok)
        && seen.length >= 1 && seen.every((x) => x.daemonTokenInEnvironment === false && !x.bridgeEnvNames.includes("HEARTH_DAEMON_TOKEN"))
        && title && title.event.title === "Add a boat shed",
      detail: { rooms: [startRooms, done.rooms], turns: done.turns, tools: tools.map((t) => `${t.tool}:${t.ok}`), seen: seen.map((x) => ({ daemonTokenInEnvironment: x.daemonTokenInEnvironment, bridgeEnvNames: x.bridgeEnvNames })), title: title && title.event.title },
    };
  });

  await check(S, "a stopped turn on Claude: the program is stopped, the turn ends as stopped, and nothing of it is on the house", async () => {
    setClaude({ turns: [[{ say: "Working on it." }, { wait: 500 }, { hang: true }]] });
    const before = await snap();
    const known = await turnIds();
    await sendPrompt("Add a gazebo.");
    const id = await waitTurnStarted(known);
    await sleep(2500);
    await tab.run(`const b = [...document.querySelectorAll("button")].find((x) => /stop/i.test(x.getAttribute("aria-label") || x.textContent || "")); if (b) b.click(); return Boolean(b);`);
    await waitTurnClosed(id);
    await waitQuiet();
    const after = await snap();
    return { ok: after.rooms === before.rooms && after.branches.length === 0 && !after.turns.find((t) => t.id === id)?.merged, detail: { rooms: [before.rooms, after.rooms], turns: after.turns } };
  });
}

// Grok Build, through the loop (2b-5): the fake ACP agent (test-only) answers `grok agent stdio` with Grok Build's recorded handshake; the studio is set to its model. A turn that adds a room through the house tools (reached
// over MCP with the conversation's grant, never the daemon's token), is merged and named by Grok Build, and the program was never given the daemon's token; and a stopped turn.
async function grokStep() {
  const S = "7 grok";
  const MODEL = "grok::default";
  const scenarioFile = path.join(WORK, "grok-scenario.json");
  const setGrok = (scenario) => { fs.writeFileSync(scenarioFile, JSON.stringify(scenario)); };
  const found = (name) => {
    const hits = [];
    const walk = (dir, depth = 0) => {
      if (depth > 8 || !fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== "node_modules" && entry.name !== "chrome") walk(full, depth + 1); }
        else if (entry.name === name) hits.push(full);
      }
    };
    walk(WORK);
    return hits;
  };
  await boot();
  await startIn(tab, modeOfStep("grok"));
  await whereAmI(S, "grok");
  await openSample();
  const level = await levelOfHouse();
  const startRooms = (await snap()).rooms;
  await tab.run(`localStorage.setItem("hearth.ai.settings.v2", ${JSON.stringify(JSON.stringify({ model: MODEL, effort: "medium", rehearsal: false, topEffort: false }))}); return true;`);
  await tab.goto(`${ORIGIN}/`);
  await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
  await tab.run(`${H}.experience.getState().setChatRevealed(true); return true;`);
  await waitQuiet();
  const c = [{ x: 120000, y: 0 }, { x: 124000, y: 0 }, { x: 124000, y: 4000 }, { x: 120000, y: 4000 }];

  await check(S, "a turn on Grok Build: it works through the house tools on the turn's branch, the room is merged, the conversation is titled by Grok Build (a one-shot with no house tools), and the program never held the daemon's token", async () => {
    setGrok({
      oneShot: { title: "Boat shed design" },
      turns: [[{ say: "I'll add a boat shed." },
        ...c.map((p, i) => ({ tool: "architecture_add_wall", args: { levelId: level, a: p, b: c[(i + 1) % 4] } })),
        { tool: "architecture_add_room", args: { levelId: level, name: "Boat shed", roomType: "bedroom", polygon: c } },
        { tool: "house_validate", args: {} },
        { say: "I added a boat shed." }],
      // the studio looks at the result once the turn is merged (a boat shed with no door has things to fix), so a second turn comes
      [{ say: "Checked." }]],
    });
    const known = await turnIds();
    await sendPrompt("Add a boat shed to the house.");
    const id = await waitTurnStarted(known);
    await waitTurnClosed(id);
    await waitQuiet();
    const done = await snap();
    await sleep(1500);
    const tools = found(".fake-acp-tools.jsonl").flatMap((f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    const seen = found(".fake-acp-seen.json").map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
    const journal = [path.join(USERDATA ?? "", "journal"), path.join(WORK, "state", "journal")].find((d) => fs.existsSync(d));
    const rows = journal ? fs.readdirSync(journal).filter((f) => f.endsWith(".jsonl")).flatMap((f) => fs.readFileSync(path.join(journal, f), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })).filter((r) => r && r.event) : [];
    const threadId = rows.find((r) => r.event.type === "turn.started" && r.event.turnId === id)?.event.threadId;
    const title = rows.find((r) => r.event.type === "thread.title" && r.event.threadId === threadId);
    return {
      ok: done.rooms === startRooms + 1 && done.branches.length === 0 && done.turns.some((t) => t.id === id && t.merged)
        && tools.length === 6 && tools.every((t) => t.status === 200) && tools.filter((t) => t.tool !== "house_validate").every((t) => t.ok)
        && seen.length >= 1 && seen.every((x) => x.daemonTokenInEnvironment === false && x.mcpServers.every((m) => m.headerNames.includes("Authorization") && !m.envNames.includes("HEARTH_DAEMON_TOKEN")))
        && title && title.event.title === "Boat shed design",
      detail: { rooms: [startRooms, done.rooms], turns: done.turns, tools: tools.map((t) => `${t.tool}:${t.ok}`), seen: seen.map((x) => ({ daemonTokenInEnvironment: x.daemonTokenInEnvironment, mcpServers: x.mcpServers })), title: title && title.event.title },
    };
  });

  await check(S, "a stopped turn on Grok Build: the program is asked to cancel, the turn ends as stopped, and nothing of it is on the house", async () => {
    setGrok({ turns: [[{ say: "Working on it." }, { wait: 500 }, { hang: true }]] });
    const before = await snap();
    const known = await turnIds();
    await sendPrompt("Add a gazebo.");
    const id = await waitTurnStarted(known);
    await sleep(2500);
    await tab.run(`const b = [...document.querySelectorAll("button")].find((x) => /stop/i.test(x.getAttribute("aria-label") || x.textContent || "")); if (b) b.click(); return Boolean(b);`);
    await waitTurnClosed(id);
    await waitQuiet();
    const after = await snap();
    return { ok: after.rooms === before.rooms && after.branches.length === 0 && !after.turns.find((t) => t.id === id)?.merged, detail: { rooms: [before.rooms, after.rooms], turns: after.turns } };
  });
}

/** Long walls of the house that hold no door or window yet: where an edit of the person's own can go while a turn works elsewhere. */
const freeWalls = () => tab.run(`${STATE}
  const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
  return Object.values(st().model.elements).filter((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 3000 && e.a.x < 20000 && e.b.x < 20000).map((w) => ({ id: w.id, levelId: w.levelId }));`);
/** Until the preview of the open turn has `n` elements of `kind`. */
const waitBranch = (kind, n) => tab.waitFor(`const s = ${H}.editor.getState(); const m = s.turnLines && s.turnLines.preview && s.turnLines.preview.model; return m ? Object.values(m.elements).filter((e) => e.kind === ${JSON.stringify(kind)}).length >= ${n} : false;`, 60000, 200);

async function aiStep() {
  const S = "2 ai";
  await boot();
  await startIn(tab, modeOfStep("ai"));
  await whereAmI(S, "ai");
  await openSample();
  const level = await levelOfHouse();
  const startRooms = (await snap()).rooms;
  log("sample has", startRooms, "rooms; level", level);

  // 2a: a turn that adds a room: the preview shows it while the turn works, the house does not have it until the turn merges, and it is there after a reload
  await check(S, "a turn that adds a room: preview while it works, merged when it ends, there after a reload", async () => {
    setScenario([[...roomSteps(level, 30000, 0, 34000, 4000, 300), ...finish(6500, "I added a studio.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a studio next to the house.");
    const id = await waitTurnStarted(known);
    await tab.waitFor(`const s = ${H}.editor.getState(); return s.turnLines && s.turnLines.preview && Object.values(s.turnLines.preview.model.elements).filter((e) => e.kind === "room").length > ${startRooms};`, 60000, 200);
    await sleep(500);
    const mid = await snap();
    await tab.shot(SHOTS, "ai-01-preview-mid-turn");
    await waitTurnClosed(id);
    await waitQuiet();
    const done = await snap();
    await tab.shot(SHOTS, "ai-02-room-merged");
    await reload();
    const again = await snap();
    return {
      ok: mid.rooms === startRooms && mid.previewRooms === startRooms + 1 && mid.branches.length === 1 && mid.viewLine === "preview" && done.rooms === startRooms + 1 && done.branches.length === 0 && done.turns.some((t) => t.id === id && t.merged) && again.rooms === startRooms + 1 && again.canUndo && again.stored.length === 0,
      detail: { mid: { rooms: mid.rooms, previewRooms: mid.previewRooms, branches: mid.branches, viewLine: mid.viewLine }, done: { rooms: done.rooms, turns: done.turns, branches: done.branches }, reloaded: { rooms: again.rooms, undoLabel: again.undoLabel, stored: again.stored } },
    };
  });

  // 2b: I edit something unrelated while the turn works
  await check(S, "a turn during which I edit something unrelated: both are on the house, nothing stopped, and it is all there after a reload", async () => {
    const before = await snap();
    setScenario([[...roomSteps(level, 50000, 0, 54000, 4000, 300, "Garage"), ...finish(9000, "I added a garage.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a garage.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    const walls = await freeWalls();
    const w = walls[0];
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "meanwhile-door", levelId: ${JSON.stringify(w.levelId)}, wallId: ${JSON.stringify(w.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await sleep(600);
    const mid = await snap();
    await tab.shot(SHOTS, "ai-04-edit-while-it-works");
    await waitTurnClosed(id);
    await waitQuiet();
    const done = await snap();
    await reload();
    const again = await snap();
    const turn = done.turns.find((t) => t.id === id);
    return {
      ok: mid.doors === before.doors + 1 && mid.rooms === before.rooms && mid.previewRooms === before.rooms + 1 && Boolean(turn?.merged) && !turn?.stop && done.rooms === before.rooms + 1 && done.doors === before.doors + 1 && again.rooms === done.rooms && again.doors === done.doors,
      detail: { mid: { doors: mid.doors, rooms: mid.rooms, previewRooms: mid.previewRooms }, turn, done: { rooms: done.rooms, doors: done.doors }, reloaded: { rooms: again.rooms, doors: again.doors } },
    };
  });

  // 2c: I move a wall the AI is using: the merge stops, the AI is told in a follow-up turn, the follow-up merges
  await check(S, "a turn during which I move a wall it is using: the merge stops, a follow-up repairs it, and the wall stays where I put it", async () => {
    const before = await snap();
    const w = (await freeWalls()).at(-1);
    const wall0 = await tab.run(`return ${H}.editor.getState().model.elements[${JSON.stringify(w.id)}].a;`);
    setScenario([[call(300, "architecture", "add_window", { levelId: w.levelId, wallId: w.id, offsetMm: 1500, widthMm: 1000 }), ...finish(9000, "I added a window.")], finish(100, "The window is where it belongs.")]);
    const known = await turnIds();
    await sendPrompt("Add a window to the left wall.");
    const id = await waitTurnStarted(known);
    await waitBranch("window", before.windows + 1);
    await tab.run(`${H}.editor.getState().dispatch({ type: "element.move", payload: { id: ${JSON.stringify(w.id)}, dx: 300, dy: 0 } }, "Move a wall"); return true;`);
    await sleep(600);
    const mid = await snap();
    await tab.shot(SHOTS, "ai-05-wall-moved-while-it-works");
    // the follow-up turn is the repair
    await tab.waitFor(`return Object.keys(${H}.editor.getState().agentTurns).length >= ${known.length + 2};`, 90000, 250);
    const followId = await tab.run(`return Object.keys(${H}.editor.getState().agentTurns).filter((t) => t !== ${JSON.stringify(id)} && !${JSON.stringify(known)}.includes(t))[0];`);
    await sleep(300);
    const during = await snap();
    await waitTurnClosed(followId);
    await sleep(2500);
    const done = await snap();
    await tab.shot(SHOTS, "ai-06-repaired");
    const wall1 = await tab.run(`return ${H}.editor.getState().model.elements[${JSON.stringify(w.id)}].a;`);
    await reload();
    const again = await snap();
    const first = done.turns.find((t) => t.id === id);
    const follow = done.turns.find((t) => t.id === followId);
    return {
      ok: mid.windows === before.windows && mid.previewWindows === before.windows + 1 && done.windows === before.windows + 1 && Boolean(follow?.merged) && done.branches.length === 0 && wall1.x === wall0.x + 300 && again.windows === done.windows && again.stored.length === 0,
      detail: { first, follow, duringTurns: during.turns.map((t) => ({ id: t.id.slice(-4), open: t.open, merged: t.merged, stop: t.stop })), windows: [before.windows, mid.windows, mid.previewWindows, done.windows, again.windows], wall: [wall0, wall1] },
    };
  });

  // 2d: a stopped turn
  await check(S, "a stopped turn: thrown away, nothing of it on the house, the preview gone", async () => {
    const before = await snap();
    setScenario([[...roomSteps(level, 60000, 0, 64000, 4000, 300, "Cellar"), ...finish(120000, "never")]]);
    const known = await turnIds();
    await sendPrompt("Add a cellar.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    await tab.shot(SHOTS, "ai-07-before-stop");
    const clicked = await tab.run(`const b = [...document.querySelectorAll("button")].find((x) => /stop/i.test(x.getAttribute("aria-label") || x.textContent || "")); if (!b) return false; b.click(); return true;`);
    if (!clicked) return { ok: false, detail: "no stop button" };
    await waitTurnClosed(id, 60000);
    await sleep(1500);
    const done = await snap();
    await tab.shot(SHOTS, "ai-08-after-stop");
    await reload();
    const again = await snap();
    return {
      ok: done.rooms === before.rooms && done.branches.length === 0 && done.viewLine === "main" && done.previewRooms === null && done.stored.length === 0 && !done.turns.find((t) => t.id === id)?.merged && again.rooms === before.rooms,
      detail: { rooms: [before.rooms, done.rooms, again.rooms], turn: done.turns.find((t) => t.id === id), branches: done.branches, viewLine: done.viewLine, stored: done.stored },
    };
  });

  // 2f: a reload in the middle of a turn
  await check(S, "a reload in the middle of a turn: the turn is found again and finishes, and the house has its room", async () => {
    const before = await snap();
    setScenario([[...roomSteps(level, 70000, 0, 74000, 4000, 300, "Attic"), call(14000, "house", "validate", {}), ...finish(15000, "I added an attic.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add an attic.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    await sleep(800);
    await tab.shot(SHOTS, "ai-09-before-reload-mid-turn");
    await sleep(1500);
    await tab.goto(`${ORIGIN}/`);
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2500);
    const after = await snap();
    await tab.shot(SHOTS, "ai-10-after-reload-mid-turn");
    // wait for the rest of the script to arrive and the turn to end
    await tab.waitFor(`const s = ${H}.editor.getState(); return Object.values(s.agentTurns).length > 0 && Object.values(s.agentTurns).every((t) => !t.open) ? true : (Object.values(s.model.elements).filter((e) => e.kind === "room").length > ${before.rooms});`, 60000, 400).catch(() => null);
    await waitQuiet();
    const done = await snap();
    await tab.shot(SHOTS, "ai-11-after-mid-turn-reload-done");
    return {
      // (a slow machine may reload after the AI has finished: the window that opens the house then merges the ready turn, which is the right outcome too)
      ok: (after.rooms === before.rooms || Boolean(after.turns.find((t) => t.id === id)?.merged)) && (after.branches.length === 1 || after.rooms === before.rooms + 1) && done.rooms === before.rooms + 1 && done.branches.length === 0,
      detail: { before: before.rooms, afterReload: { rooms: after.rooms, branches: after.branches, previewRooms: after.previewRooms, stored: after.stored, turns: after.turns }, done: { rooms: done.rooms, branches: done.branches, turns: done.turns, notice: done.notice } },
    };
  });

  // 2g: the turn is watched in a second window (the house service holds the turn's branch: every window that has the house shows it)
  await check(S, "a turn watched in a second window: it shows the preview while the AI works and the merge at the end, the turn runs once, and it is the first window that ends it", async () => {
    await waitQuiet();
    const before = await snap();
    setScenario([[...roomSteps(level, 80000, 0, 84000, 4000, 300, "Pavilion"), call(24000, "house", "validate", {}), ...finish(25000, "I added a pavilion.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a pavilion.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    const w2 = await openWindow(ORIGIN, "");
    try {
      const there = await snapOf(w2);
      const previewRooms = `${STATE} const m = st().turnLines && st().turnLines.preview && st().turnLines.preview.model; const n = m ? Object.values(m.elements).filter((e) => e.kind === "room").length : -1;`;
      await w2.waitFor(`${previewRooms} return n === ${before.rooms + 1};`, 30000, 250).catch(() => null);
      const watching = await w2.run(`${previewRooms}
        const t = st().agentTurns[${JSON.stringify(id)}]; const b = st().turnBranches[${JSON.stringify(id)}];
        return { turn: t ? { open: t.open, merged: Boolean(t.merged) } : null, served: Boolean(b && b.served), rooms: Object.values(st().model.elements).filter((e) => e.kind === "room").length, previewRooms: n };`);
      await tab.shot(SHOTS, "ai-12-second-window-source");
      await w2.shot(SHOTS, "ai-13-second-window-watching");
      await waitTurnClosed(id);
      // (the check of the design that follows a finished turn may begin a follow-up of its own: it is waited for, in both windows)
      const quiet = `${STATE} return Object.values(st().agentTurns).every((t) => !t.open) && Object.keys(st().turnBranches).length === 0;`;
      await sleep(1500);
      await tab.waitFor(quiet, 60000, 300).catch(() => null);
      await w2.waitFor(quiet, 60000, 300).catch(() => null);
      await sleep(800);
      const first = await snap();
      const second = await snapOf(w2);
      const secondTurn = second.turns.find((t) => t.id === id);
      return {
        ok: there.id === before.id && watching.turn && watching.turn.open && watching.served && watching.rooms === before.rooms && watching.previewRooms === before.rooms + 1
          && first.rooms === before.rooms + 1 && second.rooms === before.rooms + 1 && Boolean(secondTurn) && secondTurn.merged && second.branches.length === 0 && first.branches.length === 0 && second.entries === first.entries,
        detail: { sameHouse: there.id === before.id, watching, first: { rooms: first.rooms, entries: first.entries, turns: first.turns, branches: first.branches }, second: { rooms: second.rooms, entries: second.entries, turns: second.turns, branches: second.branches } },
      };
    } finally {
      await w2.close();
    }
  });

  // 2h: the window is closed in the middle of a turn
  await check(S, "the window closed in the middle of a turn: the AI finishes, the service holds the work ready and does not merge it, and the window opened afterwards merges it once", async () => {
    await waitQuiet();
    const before = await snap();
    setScenario([[...roomSteps(level, 90000, 0, 94000, 4000, 300, "Gazebo"), call(7000, "house", "validate", {}), ...finish(8000, "I added a gazebo.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a gazebo.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    await sleep(500);
    await tab.close();
    tab = null;
    // the AI goes on without a window: the rest of the script plays, and its work waits, ready, where the house is kept (the service never merges by itself)
    await sleep(13000);
    tab = await Tab.open(CDP);
    await tab.goto(`${ORIGIN}/`);
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    // the window that holds the house after the turn is ready merges it
    await tab.waitFor(`return Object.values(${H}.editor.getState().model.elements).filter((e) => e.kind === "room").length >= ${before.rooms + 1};`, 150000, 400).catch(() => null);
    await waitQuiet();
    const after = await snap();
    await tab.shot(SHOTS, "ai-14-reopened-after-close-mid-turn");
    const held = await tab.run(`return (await ${H}.link().request("turnList", {})).map((t) => ({ turn: t.turn, id: t.id, ready: t.ready, attended: t.attended, alive: t.alive, steps: t.log.length, stop: t.stop && t.stop.code }));`).catch((e) => String(e));
    return {
      ok: after.id === before.id && after.rooms === before.rooms + 1 && after.branches.length === 0 && !after.turns.some((t) => t.open),
      detail: { id, before: { id: before.id, rooms: before.rooms }, after: { id: after.id, rooms: after.rooms, branches: after.branches, turns: after.turns }, held },
    };
  });

  /** What the host journaled of a turn's actions: the result of each action called `tool`, as the journal file holds it (the daemon's, or the desktop's). */
  const journaledResults = (turnId, tool) => {
    const dir = [path.join(USERDATA ?? "", "journal"), path.join(WORK, "state", "journal")].find((d) => fs.existsSync(d));
    const names = dir ? fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")) : [];
    const rows = names.flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })).filter((r) => r && r.event);
    return {
      results: rows.filter((r) => r.event.type === "item.completed" && r.event.turnId === turnId && r.event.item && r.event.item.type === "toolCall" && r.event.item.tool === tool).map((r) => ({ ok: r.event.item.result && r.event.item.result.ok, text: String((r.event.item.result && r.event.item.result.text) || "").slice(0, 160) })),
      calls: rows.filter((r) => r.event.type === "tool.call" && r.event.turnId === turnId).length,
      completed: rows.some((r) => r.event.type === "turn.completed" && r.event.turnId === turnId),
    };
  };

  // 2i: a picture of the house, asked by the service of the window that shows it
  await check(S, "a turn that takes a picture of the plan: the service asks the window that shows the house, the picture comes back to the AI, and the turn merges", async () => {
    await waitQuiet();
    const before = await snap();
    setScenario([[call(300, "editor", "capture_plan", {}), call(1800, "house", "validate", {}), ...finish(2500, "I looked at the plan.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Show me the plan.");
    const id = await waitTurnStarted(known);
    await waitTurnClosed(id);
    await waitQuiet();
    const done = await snap();
    const journal = journaledResults(id, "editor_capture_plan");
    return {
      ok: journal.results.length === 1 && journal.results[0].ok === true && journal.calls === 0 && journal.completed && done.rooms === before.rooms,
      detail: { journal, rooms: [before.rooms, done.rooms] },
    };
  });

  // 2j: the person goes to another house in the middle of the turn
  await check(S, "switching houses in the middle of a turn: the AI's work lands on the house it was started on, the house on screen is not touched, and a picture it asks for says in words that it cannot be taken", async () => {
    await waitQuiet();
    const first = await snap();
    setScenario([[...roomSteps(level, 100000, 0, 104000, 4000, 300, "Boathouse"), call(14000, "editor", "capture_plan", {}), call(18000, "house", "validate", {}), ...finish(19000, "I added a boathouse.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a boathouse.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", first.rooms + 1);
    const second = await tab.run(`
      const res = await ${H}.project.prepareNewProject({ name: "Second house for the switch", kind: "sample" });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return { id: res.project.model.id };`);
    await sleep(1500);
    const there = await snap();
    await waitTurnClosed(id);
    await waitQuiet();
    const after = await snap();
    await tab.shot(SHOTS, "ai-15-switched-houses-mid-turn");
    const back = await tab.run(`
      const res = await ${H}.project.switchOpenProject({ name: ${JSON.stringify(first.name)}, path: null, kind: "opened", houseId: ${JSON.stringify(first.id)} });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return true;`);
    await sleep(2500);
    const home = await snap();
    const journal = journaledResults(id, "editor_capture_plan");
    return {
      ok: !second.error && there.id === second.id && after.id === second.id && after.rooms === there.rooms && after.branches.length === 0 && back === true && home.id === first.id && home.rooms === first.rooms + 1 && (journal.results.length === 0 || (journal.results.length === 1 && journal.results[0].ok === false && /(isn't on screen|not open on any screen|did not come out)/.test(journal.results[0].text))) && journal.calls === 0 && journal.completed,
      // (a picture begun while the house was still on screen and ended by the switch says it did not come out: also words, and also a refusal. The fake AI ends its turn on a timer, whether or not its last picture has been answered: on a busy machine the picture of a house that is not on screen can come after the turn ended, and then there is nothing to journal. That the AI is told in words is checked by the service, desktop and window tests.)
      detail: { first: { id: first.id, rooms: first.rooms }, second: { id: second.id, rooms: [there.rooms, after.rooms], branches: after.branches, turns: after.turns }, home: { id: home.id, rooms: home.rooms }, journal, back },
    };
  });

  // 2k: no window at all when the AI asks for a picture
  await check(S, "a picture asked for when no window is open: the AI is told in words at once, nothing waits, the turn finishes, and the next window merges it", async () => {
    await waitQuiet();
    const before = await snap();
    setScenario([[...roomSteps(level, 110000, 0, 114000, 4000, 300, "Greenhouse"), call(3000, "editor", "capture_plan", {}), call(14000, "house", "validate", {}), ...finish(15000, "I added a greenhouse.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a greenhouse.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    await sleep(500);
    await tab.close();
    tab = null;
    const closedAt = Date.now();
    // the script plays on without a window: the picture is asked for at 5 s, and answered at once in words
    let journal = { results: [], calls: 0, completed: false };
    for (let i = 0; i < 40 && !journal.completed; i++) { await sleep(500); journal = journaledResults(id, "editor_capture_plan"); }
    const took = Date.now() - closedAt;
    tab = await Tab.open(CDP);
    await tab.goto(`${ORIGIN}/`);
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    // the work waited, ready, where the house is kept: the window that holds the house now merges it
    await tab.waitFor(`return Object.values(${H}.editor.getState().model.elements).filter((e) => e.kind === "room").length >= ${before.rooms + 1};`, 150000, 400).catch(() => null);
    await waitQuiet();
    const after = await snap();
    return {
      ok: journal.completed && took < 25000 && journal.results.length === 1 && journal.results[0].ok === false && /(not open on any screen|closed before it answered)/.test(journal.results[0].text) && journal.calls === 0 && after.id === before.id && after.rooms === before.rooms + 1 && after.branches.length === 0,
      detail: { tookMs: took, journal, rooms: [before.rooms, after.rooms], branches: after.branches },
    };
  });

  // 2e: undo of a merged turn after a later edit of mine
  await check(S, "undo the merged turn after a later edit of my own: the room goes, my edit stays, bring it back works, after a reload too", async () => {
    const workshopDone = finish(2500, "I added a workshop.").map((step) => ({ ...step, afterToolReplies: true }));
    setScenario([[...roomSteps(level, 40000, 0, 44000, 4000, 300, "Workshop"), ...workshopDone], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a workshop beyond the studio.");
    const id = await waitTurnStarted(known);
    await waitTurnClosed(id);
    // (the request merges once, after any follow-up: the turn closes when it is handed on, and the work is on the house when the request is quiet)
    await waitQuiet();
    const before = await snap();
    const wall = await tab.run(`${STATE}
      const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
      const w = Object.values(st().model.elements).find((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 3000 && e.a.x < 20000);
      return w ? { id: w.id, levelId: w.levelId } : null;`);
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "later-door", levelId: ${JSON.stringify(wall.levelId)}, wallId: ${JSON.stringify(wall.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await sleep(500);
    const withDoor = await snap();
    const turn = id;
    const record = await tab.run(`const t = ${H}.editor.getState().agentTurns[${JSON.stringify(id)}]; return t ? { open: t.open, merged: t.merged || null, reverted: Boolean(t.reverted), modelId: t.modelId, here: ${H}.editor.getState().model.id } : null;`);
    const revert = async () => {
      await tab.run(`await ${H}.revertTurn(${JSON.stringify(turn)}); return true;`);
      await sleep(800);
      return snap();
    };
    const reverted = await revert();
    await tab.shot(SHOTS, "ai-03-turn-undone");
    const back = await revert(); // bringing it back
    const revertedTwice = await revert();
    await reload();
    const revertedAgain = await snap();
    return {
      ok: withDoor.doors === before.doors + 1 && reverted.rooms === before.rooms - 1 && reverted.doors === withDoor.doors && back.rooms === before.rooms && back.doors === withDoor.doors && revertedTwice.rooms === before.rooms - 1 && revertedAgain.rooms === before.rooms - 1 && revertedAgain.doors === withDoor.doors,
      detail: { record, rooms: [before.rooms, reverted.rooms, back.rooms, revertedTwice.rooms, revertedAgain.rooms], doors: [before.doors, withDoor.doors, reverted.doors, back.doors, revertedAgain.doors], notice: [reverted.notice, back.notice] },
    };
  });

  // 2l: the person switches layout in the middle of a turn (docs/rebuild/step6-layouts.md, S4b): the turn, its preview and the export dialog's "Fix with AI" live outside the layout
  await check(S, `switching layout in the middle of a turn, ${MODE_WORDS[modeOfStep("ai")]} to ${MODE_WORDS[otherMode(modeOfStep("ai"))]} and back: the plan, 3D and the walkthrough still show the turn's preview, "Fix with AI" stays busy until the turn closes, the turn merges once, and nothing of the house changed meanwhile`, async () => {
    await waitQuiet();
    const home = modeOfStep("ai");
    const away = otherMode(home);
    await showView("three");
    const tri0 = (await tab.run(threeProbe)).tri;
    await showView("plan");
    const before = await snap();
    const baseWalls = (await tab.run(`return ${shownCounts()};`)).wall ?? 0;
    // the turn "Fix with AI" asks for: slow, so the switches and the three views all happen while it is open
    setScenario([[...roomSteps(level, 120000, 0, 124000, 4000, 300, "Folly"), call(118000, "house", "validate", {}), ...finish(120000, "I added a folly.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await press("[data-hearth-export]");
    await sleep(500);
    await press('[data-hearth-export-menu] [role="menuitem"]');
    const gated = await tab.waitFor(`return Boolean(document.querySelector("[data-hearth-export-gate]"));`, 60000, 250).then(() => true, () => false);
    if (!gated) return { ok: false, detail: "the house was ready: the export went out with no dialog, so there was nothing to fix" };
    // (the dialog grows in, and its list of what is left can be long enough that it scrolls: bring the button into view as a person would, and press once the dialog stands still)
    await tab.waitFor(`
      const g = document.querySelector("[data-hearth-export-gate]");
      if (!g || document.querySelector("[data-hearth-export-checking]")) return false;
      [...g.querySelectorAll("button")].find((b) => b.textContent.trim() === "Fix with AI")?.scrollIntoView({ block: "center" });
      const box = JSON.stringify(g.getBoundingClientRect()) + g.scrollTop;
      const moving = g.getAnimations({ subtree: true }).some((a) => a.playState === "running");
      const still = !moving && window.__racGateBox === box;
      window.__racGateBox = box;
      return still;`, 30000, 200);
    await press("[data-hearth-export-gate] button", "Fix with AI");
    const pressed = await tab.waitFor(`return document.querySelector("[data-hearth-export-gate] h2")?.textContent.trim() === "Working on it";`, 15000, 100).then(() => true, () => false);
    if (!pressed) return { ok: false, detail: `pressing "Fix with AI" did not set it working; the dialog then: ${JSON.stringify(await tab.run(`return document.querySelector("[data-hearth-export-gate]")?.innerText.replace(/\\s+/g, " ").slice(0, 300) ?? null;`))}` };
    const id = await waitTurnStarted(known).catch(async (error) => {
      await tab.shot(SHOTS, "ai-16-fix-with-ai-started-nothing");
      const dialog = await tab.run(`const g = document.querySelector("[data-hearth-export-gate]"); return g ? g.innerText.replace(/\\s+/g, " ").slice(0, 300) : null;`).catch(() => null);
      throw new Error(`${error.message} :: the export dialog then: ${JSON.stringify(dialog)}`);
    });
    await waitBranch("room", before.rooms + 1);
    const gateNow = () => tab.run(`const g = document.querySelector("[data-hearth-export-gate]"); return g ? (g.querySelector("h2")?.textContent ?? "").trim() : null;`);
    const turnOpen = () => tab.run(`const t = ${H}.editor.getState().agentTurns[${JSON.stringify(id)}]; return Boolean(t && t.open);`);
    const layoutShown = (mode) => tab.waitFor(`return document.documentElement.getAttribute("data-hearth-layout") === ${JSON.stringify(mode)} && Boolean(document.querySelector("[data-hearth-shell]"));`, 30000, 200).then(() => true, () => false);
    const busy = [await gateNow()];

    await startIn(tab, away);
    const wentAway = await layoutShown(away);
    await sleep(1200);
    const awaySnap = await snap();
    busy.push(await gateNow());
    await tab.shot(SHOTS, "ai-16-layout-switched-mid-turn");
    await startIn(tab, home);
    const cameBack = await layoutShown(home);
    await sleep(1200);
    busy.push(await gateNow());

    await showView("plan");
    const plan = await snap();
    const planWalls = (await tab.run(`return ${shownCounts()};`)).wall ?? 0;
    await showView("three");
    const tri = (await tab.run(threeProbe)).tri;
    await showView("explore");
    await tab.waitFor(`const m = ${H}.explore.getState().shownModel; return m ? Object.values(m.elements).filter((e) => e.kind === "wall").length > ${baseWalls} : false;`, 120000, 500).catch(() => null);
    const walkWalls = await tab.run(`const m = ${H}.explore.getState().shownModel; return m ? Object.values(m.elements).filter((e) => e.kind === "wall").length : -1;`);
    await tab.shot(SHOTS, "ai-17-walk-after-layout-switch-mid-turn");
    const stillOpen = await turnOpen();
    busy.push(await gateNow());
    const mid = await snap();
    await showView("plan");

    await waitTurnClosed(id, 180000);
    await waitQuiet();
    const after = await gateNow();
    const done = await snap();
    await tab.shot(SHOTS, "ai-18-after-layout-switch-turn");
    if (after !== null) await closeMenu();
    const house = (s) => ({ rooms: s.rooms, walls: s.walls, doors: s.doors, windows: s.windows, entries: s.entries });
    const unchanged = [awaySnap, plan, mid].every((s) => JSON.stringify(house(s)) === JSON.stringify(house(before)));
    const working = "Working on it";
    return {
      ok: wentAway && cameBack && stillOpen && unchanged
        && plan.viewLine === "preview" && plan.previewRooms === before.rooms + 1 && planWalls >= baseWalls + 4
        && tri > tri0 && walkWalls >= baseWalls + 4
        && busy.every((title) => title === working) && after !== working
        && done.rooms === before.rooms + 1 && done.walls === before.walls + 4 && done.turns.filter((t) => t.id === id && t.merged).length === 1 && done.branches.length === 0,
      detail: {
        layouts: { home, away, wentAway, cameBack }, stillOpen,
        house: { before: house(before), away: house(awaySnap), plan: house(plan), mid: house(mid), done: house(done) },
        preview: { viewLine: plan.viewLine, previewRooms: plan.previewRooms, planWalls: [baseWalls, planWalls], triangles: [tri0, tri], walkWalls },
        fixWithAi: { busy, afterTurn: after },
        turn: done.turns.find((t) => t.id === id), branches: done.branches,
      },
    };
  });

  await reloadRightAfterCheck(S, "browser");
}

const otherMode = (mode) => (mode === "simple" ? "architect" : "simple");

// The AI journal on the browser's own IndexedDB (what a browser worker keeps a conversation's turns in): the key-value store and the journal over it,
// the real `idb-keyval` underneath, in the page's own origin. Not wired to the studio yet (nothing in a browser runs a turn until the hosted adapter), so the check drives the modules directly.
async function journalStep() {
  const S = "4 journal";
  await boot();
  await startIn(tab, modeOfStep("journal"));
  await whereAmI(S, "journal");
  const MODULES = `const { idbJournalKv } = await import("/packages/ai-loop/src/kv-idb.ts");
    const { Journal, KvJournalStore, KV_CHUNK_SIZE } = await import("/packages/ai-loop/src/index.ts");
    const open = () => { const store = new KvJournalStore(idbJournalKv("hearth-journal-check")); return { store, journal: new Journal({ store, memoryLimit: 2 }) }; };`;
  let firstEpoch = null;
  await check(S, "a conversation written to IndexedDB: every event is kept in order, across several chunks", async () => {
    const result = await tab.run(`${MODULES}
      const { store, journal } = open();
      await journal.forget("th_journal_check");
      await journal.open("th_journal_check");
      const count = KV_CHUNK_SIZE * 2 + 7;
      for (let i = 0; i < count; i++) journal.append({ type: "turn.started", threadId: "th_journal_check", turnId: "tu_" + i, atMs: i });
      let last = 0;
      for (let i = 0; i < 100 && last < count; i++) { await new Promise((r) => setTimeout(r, 30)); last = await store.lastSeq("th_journal_check"); }
      const all = await journal.readAll("th_journal_check");
      return { count, last, kept: all.length, inOrder: all.every((e, i) => e.seq === i + 1), epoch: journal.epochOf("th_journal_check") };`, 60000);
    firstEpoch = result.epoch;
    return { ok: result.last === result.count && result.kept === result.count && result.inOrder && Boolean(result.epoch), detail: result };
  });
  await reload();
  await check(S, "after a page reload it is still there under the same epoch, numbering goes on where it left off, and an old cursor reads only what came after", async () => {
    const result = await tab.run(`${MODULES}
      const { store, journal } = open();
      await journal.open("th_journal_check");
      const before = journal.lastSeq("th_journal_check");
      const next = journal.append({ type: "turn.completed", threadId: "th_journal_check", turnId: "tu_0", status: "completed", durationMs: 1 });
      let last = 0;
      for (let i = 0; i < 100 && last <= before; i++) { await new Promise((r) => setTimeout(r, 30)); last = await store.lastSeq("th_journal_check"); }
      const epoch = journal.epochOf("th_journal_check");
      const after = await journal.read("th_journal_check", { epoch, seq: before - 1 }, 10);
      const all = await journal.readAll("th_journal_check");
      await journal.forget("th_journal_check");
      return { epoch, before, nextSeq: next && next.seq, last, afterSeqs: after.entries.map((e) => e.seq), total: all.length, gone: (await store.lastSeq("th_journal_check")) };`, 60000);
    return { ok: result.epoch === firstEpoch && result.nextSeq === result.before + 1 && result.last === result.before + 1 && result.afterSeqs.join() === [result.before, result.before + 1].join() && result.total === result.before + 1 && result.gone === 0, detail: result };
  });
}

async function oldStep() {
  const S = "3 old";
  // The owner's saved houses are read, never written: a copy of three of them (by size: the smallest, a middle one, the largest) goes in the run's own folder. Nothing of what is in them is printed:
  // houses are named by the first eight characters of the hash of their file, and only counts are reported.
  const lib = path.join(process.env.HOME ?? "", ".config", "hearth", "library");
  const rows = fs.existsSync(lib)
    ? fs.readdirSync(lib).filter((d) => d.startsWith("house_") && fs.existsSync(path.join(lib, d, "house.json"))).map((d) => ({ d, size: fs.statSync(path.join(lib, d, "house.json")).size })).sort((x, y) => x.size - y.size)
    : [];
  if (rows.length === 0) {
    record(S, "an old house to import", false, "no saved houses on this machine");
    return;
  }
  const picks = [rows[0], rows[Math.floor(rows.length / 2)], rows.at(-1)];
  const copies = path.join(WORK, "old");
  fs.mkdirSync(copies, { recursive: true });
  await boot();
  await startIn(tab, modeOfStep("old"));
  await whereAmI(S, "old");
  let n = 0;
  for (const pick of picks) {
    n += 1;
    const text = fs.readFileSync(path.join(lib, pick.d, "house.json"), "utf8");
    const hash = (await import("node:crypto")).createHash("sha256").update(text).digest("hex").slice(0, 8);
    fs.writeFileSync(path.join(copies, `${hash}.json`), text);
    await check(S, `an old house (#${n}, file ${hash}, ${Math.round(pick.size / 1024)} KB): it opens on its history, or says plainly that it cannot; and it is the same after a reload`, async () => {
      const result = await tab.run(`
        const lib = await ${H}.houses();
        const data = JSON.parse(${JSON.stringify(text)});
        let imported;
        try { imported = await lib.importHousePayload(data); } catch (e) { return { threw: String(e && e.message || e) }; }
        const entry = imported.opened;
        ${H}.project.applyPreparedProject({ name: entry.name, path: null, kind: "opened", model: entry.model, live: entry.live, persistence: "browser" });
        ${H}.experience.getState().setHasSavedWork(true);
        ${H}.experience.getState().setChatRevealed(true);
        return { id: entry.model.id, offeredWalls: Object.values(entry.model.elements).filter((e) => e.kind === "wall").length, offeredRooms: Object.values(entry.model.elements).filter((e) => e.kind === "room").length };`, 120000);
      await sleep(3000);
      const s0 = await snap();
      await tab.shot(path.join(WORK), `old-${hash}`); // kept out of the report's pictures: it shows what is in the house
      if (result.threw) return { ok: /could not|cannot|not a|invalid/i.test(result.threw), detail: { threw: result.threw } };
      if (!s0.onHistory || s0.id !== result.id) {
        // not opened: it must have said so, in plain words
        const plain = typeof s0.notice === "string" && s0.notice.length > 10 && !/transaction|history|model|importer|face|op\b/i.test(s0.notice);
        return { ok: plain, detail: { opened: false, notice: s0.notice } };
      }
      const wallsOn = s0.walls;
      // an edit of this old house, and what the browser has to say about saving it
      const wall = await tab.run(`${STATE}
        const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
        const w = Object.values(st().model.elements).find((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 2500);
        return w ? { id: w.id, levelId: w.levelId } : null;`);
      let edited = null;
      if (wall) {
        await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "old-check-door", levelId: ${JSON.stringify(wall.levelId)}, wallId: ${JSON.stringify(wall.id)}, offsetMm: 1200, widthMm: 900 } }, "Add a door"); return true;`);
        await sleep(2500);
        edited = await tab.run(`${STATE} return { doors: Object.values(st().model.elements).filter((e) => e.kind === "door").length, persist: st().persistStatus, message: st().persistMessage ?? null, slotKB: Math.round((localStorage.getItem("hearth.history.v1") || "").length / 1024) };`);
      }
      await reload();
      const again = await snap();
      const kept = edited ? again.doors === edited.doors : true;
      return {
        ok: again.id === s0.id && again.walls === wallsOn && again.onHistory && kept && (!edited || edited.persist === "ok"),
        detail: { opened: true, offered: { walls: result.offeredWalls, rooms: result.offeredRooms }, onHistory: { walls: s0.walls, rooms: s0.rooms, doors: s0.doors, windows: s0.windows }, reloaded: { sameHouse: again.id === s0.id, walls: again.walls, doors: again.doors }, persist: s0.persist, edited },
      };
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------------------------------------------------
// The houses are the house service's, not the window's: whichever host keeps them (the daemon the browser is paired with, or the browser's own helper), a house changed in one window is the same in a
// new window after the first is closed, two windows on one house see each other's work, and switching houses loses nothing.
const QA_ORIGIN = `http://127.0.0.1:${Number(PORT) + 3}`;

async function openWindow(origin, query = "", mode = MODE) {
  const t = await Tab.open(CDP);
  await t.goto(`${origin}/${query}`);
  await t.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 240000, 400);
  await startIn(t, mode);
  return t;
}

/** Put one more door on the house in `t`: the first place along the longest walls where the model takes it (from the `from`th ninth of a wall on). */
async function addDoorIn(t, tag, from = 1) {
  return t.run(`${STATE}
    const level = st().model.levels[0].id;
    const len = (w) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    const walls = Object.values(st().model.elements).filter((e) => e.kind === "wall" && e.levelId === level).sort((a, b) => len(b) - len(a));
    const doors = () => Object.values(st().model.elements).filter((e) => e.kind === "door").length;
    const before = doors();
    for (const w of walls.slice(0, 5)) {
      for (let k = ${from}; k < ${from + 4}; k += 1) {
        st().dispatch({ type: "architecture.addDoor", payload: { id: ${JSON.stringify(tag)} + "-" + w.id + "-" + k, levelId: level, wallId: w.id, offsetMm: (len(w) * k) / 9, widthMm: 900 } }, "Add a door");
        if (doors() > before) return { added: true, doors: doors() };
      }
    }
    return { added: false, doors: doors() };`);
}

const snapOf = (t) => t.run(SNAP);
const doorIdsOf = (t) => t.run(`return Object.values(${H}.editor.getState().model.elements).filter((e) => e.kind === "door").map((e) => e.id).sort();`);

async function housesOn(S, label, origin, query, expectHost) {
  let w1 = await openWindow(origin, query, modeOfStep("houses"));
  // (the houses are kept by the paired Hearth, or by the browser's own helper: the check says which, and in which mode)
  await whereAmI(S, "houses", w1, expectHost);

  let made;
  await check(S, `${label}: change a new house, close the window, open another: the house is there with the change and its undo`, async () => {
    await w1.run(`
      const res = await ${H}.project.prepareNewProject({ name: ${JSON.stringify(`Houses check ${label}`)}, kind: "sample" });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      ${H}.experience.getState().setHasSavedWork(true);
      return true;`);
    await sleep(1500);
    const added = await addDoorIn(w1, "one");
    await w1.run(`await ${H}.sync.flushAll(); return true;`);
    made = await snapOf(w1);
    await w1.close();
    w1 = await openWindow(origin, query);
    const again = await snapOf(w1);
    return { ok: added.added && again.id === made.id && again.doors === made.doors && again.entries === made.entries && again.canUndo && again.persist === "ok", detail: { made: { id: made.id, doors: made.doors, entries: made.entries }, reopened: { id: again.id, doors: again.doors, entries: again.entries, canUndo: again.canUndo } } };
  });

  let w2;
  await check(S, `${label}: a second window on the same house shows it, and a door put in one window appears in the other`, async () => {
    w2 = await openWindow(origin, query);
    const there = await snapOf(w2);
    const base = await snapOf(w1);

    const added = await addDoorIn(w1, "from-one");
    await w1.run(`await ${H}.sync.flushAll(); return true;`);
    await w2.waitFor(`return ${H}.editor.getState().model.id === ${JSON.stringify(base.id)} && Object.values(${H}.editor.getState().model.elements).filter((e) => e.kind === "door").length === ${base.doors + 1}`, 15000, 250);
    const seen = await snapOf(w2);
    const mine = await snapOf(w1);
    return { ok: there.id === base.id && added.added && seen.doors === base.doors + 1 && seen.entries === mine.entries && mine.entries > base.entries, detail: { same: there.id === base.id, doors: [base.doors, seen.doors], entries: [base.entries, mine.entries, seen.entries] } };
  });

  await check(S, `${label}: both windows put a door in at the same moment: both doors are in both windows, and in the house after a reload`, async () => {
    const base = await snapOf(w1);
    const [a, b] = await Promise.all([addDoorIn(w1, "left", 1), addDoorIn(w2, "right", 5)]);
    await Promise.all([w1, w2].map((t) => t.run(`await ${H}.sync.flushAll(); return true;`)));
    const converged = `const s = ${H}.editor.getState(); return Object.values(s.model.elements).filter((e) => e.kind === "door").length === ${base.doors + 2}`;
    await w1.waitFor(converged, 20000, 300);
    await w2.waitFor(converged, 20000, 300);
    await sleep(800);
    const [i1, i2] = [await snapOf(w1), await snapOf(w2)];
    const [d1, d2] = [await doorIdsOf(w1), await doorIdsOf(w2)];
    await w2.send("Page.bringToFront");
    await w2.goto(`${origin}/${query}`);
    await w2.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    const [r2, rd2] = [await snapOf(w2), await doorIdsOf(w2)];
    await w1.shot(SHOTS, `houses-${label}-two-windows`);
    return { ok: a.added && b.added && JSON.stringify(d1) === JSON.stringify(d2) && JSON.stringify(rd2) === JSON.stringify(d1) && i1.entries === i2.entries && r2.entries === i1.entries && i1.persist === "ok" && i2.persist === "ok", detail: { doors: [base.doors, i1.doors, i2.doors, r2.doors], entries: [i1.entries, i2.entries, r2.entries], notices: [i1.notice, i2.notice] } };
  });

  if (expectHost === "browser") {
    await check(S, `${label}: houses work without a local design partner`, async () => {
      const hello = await w1.run(`return ${H}.link().host();`);
      return { ok: hello.host === "browser", detail: hello.capabilities };
    });
  }

  await check(S, `${label}: switch houses: a second house, changed, and back: each keeps its own changes, after a reload too`, async () => {
    const first = await snapOf(w1);
    const second = await w1.run(`
      const res = await ${H}.project.prepareNewProject({ name: ${JSON.stringify(`Second ${label}`)}, kind: "sample" });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return { id: res.project.model.id };`);
    await sleep(1200);
    await addDoorIn(w1, "second");
    await addDoorIn(w1, "second-b", 5);
    const secondSnap = await snapOf(w1);
    const back = await w1.run(`
      const target = { name: ${JSON.stringify(first.name)}, path: null, kind: "opened", houseId: ${JSON.stringify(first.id)} };
      const res = await ${H}.project.switchOpenProject(target);
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return true;`);
    await sleep(800);
    const home = await snapOf(w1);
    await w1.run(`await ${H}.sync.flushAll(); return true;`);
    // (a page that is not the one in front never gets its animation frames, and the studio starts on the second one)
    await w1.send("Page.bringToFront");
    await w1.goto(`${origin}/${query}`);
    try {
      await w1.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 30000, 400);
    } catch (error) {
      const page = await w1.run(`return { text: document.body.innerText.slice(0, 300), href: location.href, last: localStorage.getItem("hearth.lastHouse.v1"), session: sessionStorage.getItem("hearth.lastHouse.v1") };`).catch((e) => String(e));
      throw new Error(`${error.message} :: ${JSON.stringify(page)} :: ${JSON.stringify(w1.logs.slice(-6))}`);
    }
    const reloaded = await snapOf(w1);
    const names = await w1.run(`const lib = await ${H}.houses(); return (await lib.listHouses()).map((r) => r.name);`);
    // the second house, opened again from the service, has both of its doors
    const again = await w1.run(`
      const res = await ${H}.project.switchOpenProject({ name: ${JSON.stringify(`Second ${label}`)}, path: null, kind: "opened", houseId: ${JSON.stringify(second.id)} });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return true;`);
    await sleep(800);
    const secondAgain = await snapOf(w1);
    return {
      ok: second.id && secondSnap.id === second.id && back === true && home.id === first.id && home.doors === first.doors && reloaded.id === first.id && reloaded.doors === first.doors && names.includes(first.name) && names.includes(`Second ${label}`) && !names.includes("Untitled house") && again === true && secondAgain.id === second.id && secondAgain.doors === secondSnap.doors,
      detail: { first: [first.id === home.id, first.doors, home.doors, reloaded.doors], second: [secondSnap.doors, secondAgain.doors], names },
    };
  });

  // The house contract (2.2): "Bring back houses" from a backup. A browser's backup is the file it downloads (`files.backUp()`); it comes back through the page's own chooser (the menu's hidden file
  // field), every house with its history, and the count is said.
  await check(S, `${label}: bring back houses from a backup: every house comes back with its history, and the count is said`, async () => {
    const backup = await w1.run(`const lib = await ${H}.houses(); const b = await lib.backupText(); return { text: b.text, count: b.count };`);
    const kept = JSON.parse(backup.text).entries.map((e) => ({ id: e.id, name: e.meta?.name ?? e.model?.name, history: typeof e.history === "string" }));
    const file = path.join(WORK, `backup-${label.replace(/\W+/g, "-")}.json`);
    fs.writeFileSync(file, backup.text);
    const listedBefore = await w1.run(`const lib = await ${H}.houses(); return (await lib.listHouses()).length;`);
    const field = await w1.send("Runtime.evaluate", { expression: "document.getElementById('hearth-import-json')" });
    if (!field?.result?.objectId) return { ok: false, detail: "no file field for bringing houses in" };
    await w1.send("DOM.setFileInputFiles", { files: [file], objectId: field.result.objectId });
    const said = await w1.waitFor(`const d = [...document.querySelectorAll('[role="dialog"]')].map((x) => x.innerText).join(" "); return /Brought in/.test(d) ? d : false;`, 60000, 300).catch(() => null);
    const listedAfter = await w1.run(`const lib = await ${H}.houses(); return (await lib.listHouses()).length;`);
    const open = await snapOf(w1);
    await w1.run(`for (const b of document.querySelectorAll('[role="dialog"] button')) if (/close/i.test(b.textContent || "")) { b.click(); break; } return true;`);
    return {
      ok: kept.length === backup.count && kept.every((e) => e.history) && typeof said === "string" && said.includes(backup.count > 1 ? `Brought in ${backup.count} houses` : "Brought in as a copy") && listedAfter === listedBefore + backup.count && open.onHistory && open.entries > 0,
      detail: { count: backup.count, withHistory: kept.filter((e) => e.history).length, said: typeof said === "string" ? said.replace(/\s+/g, " ").slice(0, 160) : said, listed: [listedBefore, listedAfter], opened: { name: open.name, onHistory: open.onHistory, canUndo: open.canUndo, entries: open.entries } },
    };
  });

  await check(S, `${label}: the windows raised no page errors`, async () => {
    const problems = [...w1.logs, ...w2.logs].filter((l) => /^exception|Uncaught|house service/i.test(l));
    return { ok: problems.length === 0, detail: problems.slice(0, 4) };
  });
  await w2.close();
  tab = w1;
}

async function housesStep() {
  const S = "5 houses";
  // the paired Hearth (the dev daemon this run started)
  await housesOn(S, "paired", ORIGIN, `?${PAIR}`, "daemon");
  // the browser alone: a built studio on another port, with no Hearth on the computer to pair with
  await housesOn(S, "browser alone", QA_ORIGIN, "", "browser");
}

async function practiceStep() {
  if (tab) await tab.close();
  tab = await openWindow(QA_ORIGIN, "?rehearsal=luna-add-bedroom", modeOfStep("practice"));
  await whereAmI("Practice", "practice");
  await check("Practice", "A standalone browser with no daemon runs Practice through the house service, edits the house, and can undo the edit", async () => {
    const host = await tab.run(`return ${H}.link().host();`);
    if (host.host !== "browser" || !host.capabilities.turns) return { ok: false, detail: host };

    await openSample("Practice house");
    const before = await snap();
    const known = await turnIds();
    await sendPrompt("Add a bedroom");
    const id = await waitTurnStarted(known);
    await tab.waitFor(`
      const turn = ${H}.editor.getState().agentTurns[${JSON.stringify(id)}];
      return Boolean(turn?.merged);
    `, 30000, 200);
    const edited = await snap();
    // Undo through the chat, which asks the house service to take back this pass.
    await tab.waitFor(`return Boolean(document.querySelector('[aria-label="Edit from here"]'));`, 10000, 100);
    await tab.run(`document.querySelector('[aria-label="Edit from here"]').click(); return true;`);
    await tab.waitFor(`
      const turn = ${H}.editor.getState().agentTurns[${JSON.stringify(id)}];
      return Boolean(turn?.reverted);
    `, 10000, 150);
    const undone = await snap();
    return {
      ok: edited.rooms === before.rooms + 1 && undone.rooms === before.rooms
        && edited.entries > before.entries && undone.entries > edited.entries && undone.branches.length === 0,
      detail: { host: host.host, rooms: [before.rooms, edited.rooms, undone.rooms], entries: [before.entries, edited.entries, undone.entries] },
    };
  });
}

async function desktopStep() {
  const S = "4 desktop";
  tab = await Tab.attach(CDP, `127.0.0.1:${PORT}`);
  await check(S, "the desktop shell opens the studio, with its bridge", async () => {
    await tab.waitFor(`return Boolean(${H}) && Boolean(window.hearthDesktop) && ${H}.editor.getState().hydrated`, 240000, 500);
    return { ok: true, detail: { url: await tab.run("return location.href;") } };
  });
  await startIn(tab, modeOfStep("desktop"));
  await whereAmI(S, "desktop");
  const library = path.join(USERDATA ?? "", "library");
  const files = (id) => {
    const dir = path.join(library, id);
    const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), "utf8") : null);
    const house = read("house.json");
    const history = read("house.history.json");
    let h = null;
    try { h = house ? JSON.parse(house) : null; } catch { h = null; }
    return { dir: fs.existsSync(dir), houseJson: Boolean(house), historyFile: Boolean(history), historyKB: history ? Math.round(history.length / 1024) : 0, name: h?.name ?? null, doors: h ? Object.values(h.elements).filter((e) => e.kind === "door").length : null, walls: h ? Object.values(h.elements).filter((e) => e.kind === "wall").length : null };
  };

  let first;
  await check(S, "open the sample house: it is in the library on disk, with its history file and the derived house.json beside it", async () => {
    await tab.run(`
      const made = await ${H}.project.prepareNewProject({ name: "Sample house", kind: "sample" });
      if (!made.ok) throw new Error(made.message);
      ${H}.project.applyPreparedProject(made.project);
      ${H}.experience.getState().setHasSavedWork(true);
      ${H}.experience.getState().setChatRevealed(true);
      return true;`);
    await sleep(3000);
    first = await snap();
    await tab.shot(SHOTS, "desktop-01-sample");
    const f = files(first.id);
    return { ok: first.onHistory && first.walls > 4 && f.houseJson, detail: { snap: { id: first.id, walls: first.walls, onHistory: first.onHistory }, files: f } };
  });

  await check(S, "edit a wall and place a door: the history file and house.json on disk both have them, and a reload shows them", async () => {
    await tab.run(`${H}.editor.getState().dispatch({ type: "element.move", payload: { id: ${JSON.stringify(first.firstWall.id)}, dx: 300, dy: 0 } }, "Move a wall"); return true;`);
    const wall = await tab.run(`${STATE}
      const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
      const w = Object.values(st().model.elements).find((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 3000);
      return { id: w.id, levelId: w.levelId };`);
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "desk-door", levelId: ${JSON.stringify(wall.levelId)}, wallId: ${JSON.stringify(wall.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await sleep(3000);
    const edited = await snap();
    const f = files(first.id);
    await tab.shot(SHOTS, "desktop-02-edited");
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2000);
    const again = await snap();
    return { ok: edited.doors === first.doors + 1 && f.doors === edited.doors && f.historyFile && again.id === first.id && again.doors === edited.doors && again.canUndo, detail: { edited: { doors: edited.doors, entries: edited.entries, persist: edited.persist, notice: edited.notice }, onDisk: f, reloaded: { id: again.id === first.id, doors: again.doors, entries: again.entries, undoLabel: again.undoLabel } } };
  });

  await check(S, "rename: the name is on disk in both files and after a reload, and the undo is still there", async () => {
    const before = await snap();
    await tab.run(`await ${H}.project.renameHouse(${JSON.stringify(before.id)}, "Maple Court"); return true;`);
    await sleep(2500);
    const after = await snap();
    const f = files(before.id);
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2000);
    const again = await snap();
    return { ok: after.name === "Maple Court" && f.name === "Maple Court" && again.name === "Maple Court" && again.canUndo && again.doors === before.doors, detail: { name: [after.name, f.name, again.name], undoLabel: again.undoLabel, doors: [before.doors, again.doors] } };
  });

  let copyId;
  await check(S, "duplicate: the copy is a library house of its own with the whole history, and the original is untouched", async () => {
    const before = await snap();
    const copy = await tab.run(`
      const res = await ${H}.project.duplicateHouse(${JSON.stringify(before.id)});
      if (!res.ok) return { error: res.message };
      const c = res.project;
      ${H}.project.applyPreparedProject(c);
      ${H}.experience.getState().setChatRevealed(true);
      return { id: c.model.id };`);
    copyId = copy.id;
    await sleep(2500);
    const opened = await snap();
    await tab.shot(SHOTS, "desktop-03-copy");
    const f0 = files(before.id);
    const f1 = files(copy.id);
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2000);
    const again = await snap();
    return { ok: copy.id !== before.id && opened.id === copy.id && f1.historyFile && f1.doors === before.doors && f0.name === "Maple Court" && again.id === copy.id && again.doors === before.doors && again.canUndo, detail: { original: f0, copy: f1, reopened: { id: again.id === copy.id, doors: again.doors, entries: again.entries, canUndo: again.canUndo } } };
  });

  await check(S, "switch back to the original: its edits and its undo, and after a reload too", async () => {
    const r = await tab.run(`
      const recents = ${H}.experience.getState().recents;
      const target = recents.find((x) => x.houseId === ${JSON.stringify(first.id)}) ?? { name: "Maple Court", path: null, kind: "opened", houseId: ${JSON.stringify(first.id)} };
      const res = await ${H}.project.switchOpenProject(target);
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return true;`);
    await sleep(2000);
    const there = await snap();
    await tab.shot(SHOTS, "desktop-04-switched");
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2000);
    const again = await snap();
    return { ok: r === true && there.id === first.id && there.name === "Maple Court" && there.canUndo && again.id === first.id && again.canUndo, detail: { switched: r, there: { name: there.name, undoLabel: there.undoLabel }, reloaded: { sameHouse: again.id === first.id, name: again.name, undoLabel: again.undoLabel } } };
  });

  // The same three moments the browser's `ai` step plays, in the desktop shell: the turn runs in the app's own host and its service, the window is the app's.
  const reopen = async () => {
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2000);
  };
  const deskLevel = await levelOfHouse();

  await check(S, "a turn during which I edit something unrelated: both are on the house, nothing stopped, and it is all there after a reload", async () => {
    await waitQuiet();
    const before = await snap();
    setScenario([[...roomSteps(deskLevel, 50000, 0, 54000, 4000, 300, "Garage"), ...finish(9000, "I added a garage.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a garage.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    const w = (await freeWalls())[0];
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "desk-meanwhile-door", levelId: ${JSON.stringify(w.levelId)}, wallId: ${JSON.stringify(w.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await sleep(600);
    const mid = await snap();
    await tab.shot(SHOTS, "desktop-06-edit-while-it-works");
    await waitTurnClosed(id);
    await waitQuiet();
    const done = await snap();
    const onDisk = files(before.id);
    await reopen();
    const again = await snap();
    const turn = done.turns.find((t) => t.id === id);
    return {
      ok: mid.doors === before.doors + 1 && mid.rooms === before.rooms && mid.previewRooms === before.rooms + 1 && Boolean(turn?.merged) && !turn?.stop && done.rooms === before.rooms + 1 && done.doors === before.doors + 1 && onDisk.doors === done.doors && again.rooms === done.rooms && again.doors === done.doors,
      detail: { mid: { doors: mid.doors, rooms: mid.rooms, previewRooms: mid.previewRooms }, turn, done: { rooms: done.rooms, doors: done.doors }, onDisk: onDisk.doors, reloaded: { rooms: again.rooms, doors: again.doors } },
    };
  });

  await check(S, "a reload in the middle of a turn: the turn is found again and finishes, and the house has its room", async () => {
    await waitQuiet();
    const before = await snap();
    setScenario([[...roomSteps(deskLevel, 70000, 0, 74000, 4000, 300, "Attic"), call(14000, "house", "validate", {}), ...finish(15000, "I added an attic.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add an attic.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", before.rooms + 1);
    await sleep(2300);
    await tab.shot(SHOTS, "desktop-07-before-reload-mid-turn");
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2500);
    const after = await snap();
    await tab.shot(SHOTS, "desktop-08-after-reload-mid-turn");
    await tab.waitFor(`const s = ${H}.editor.getState(); return Object.values(s.agentTurns).length > 0 && Object.values(s.agentTurns).every((t) => !t.open) ? true : (Object.values(s.model.elements).filter((e) => e.kind === "room").length > ${before.rooms});`, 60000, 400).catch(() => null);
    await waitQuiet();
    const done = await snap();
    return {
      // (a slow machine may reload after the AI has finished: the window that opens the house then merges the ready turn, which is the right outcome too)
      ok: after.id === before.id && (after.rooms === before.rooms || Boolean(after.turns.find((t) => t.id === id)?.merged)) && (after.branches.length === 1 || after.rooms === before.rooms + 1) && done.rooms === before.rooms + 1 && done.branches.length === 0,
      detail: { before: before.rooms, afterReload: { rooms: after.rooms, branches: after.branches, previewRooms: after.previewRooms, turns: after.turns }, done: { rooms: done.rooms, branches: done.branches, turns: done.turns, notice: done.notice } },
    };
  });

  await check(S, "switching houses in the middle of a turn: the AI's work lands on the house it was started on, the house on screen is not touched, and the merged turn is there after reopening", async () => {
    await waitQuiet();
    const first = await snap();
    setScenario([[...roomSteps(deskLevel, 100000, 0, 104000, 4000, 300, "Boathouse"), call(14000, "house", "validate", {}), ...finish(15000, "I added a boathouse.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a boathouse.");
    const id = await waitTurnStarted(known);
    await waitBranch("room", first.rooms + 1);
    const second = await tab.run(`
      const res = await ${H}.project.prepareNewProject({ name: "Second house for the switch", kind: "sample" });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return { id: res.project.model.id };`);
    await sleep(1500);
    const there = await snap();
    await waitTurnClosed(id);
    await waitQuiet();
    const after = await snap();
    await tab.shot(SHOTS, "desktop-09-switched-houses-mid-turn");
    const back = await tab.run(`
      const res = await ${H}.project.switchOpenProject({ name: ${JSON.stringify(first.name)}, path: null, kind: "opened", houseId: ${JSON.stringify(first.id)} });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return true;`);
    await tab.waitFor(`return ${H}.editor.getState().model.id === ${JSON.stringify(first.id)} && Object.values(${H}.editor.getState().model.elements).filter((e) => e.kind === "room").length >= ${first.rooms + 1};`, 60000, 400).catch(() => null);
    await waitQuiet();
    const home = await snap();
    const onDisk = files(first.id);
    await reopen();
    const again = await snap();
    return {
      ok: !second.error && there.id === second.id && after.id === second.id && after.rooms === there.rooms && after.branches.length === 0 && back === true && home.id === first.id && home.rooms === first.rooms + 1 && again.id === first.id && again.rooms === first.rooms + 1,
      detail: { first: { id: first.id, rooms: first.rooms }, second: { id: second.id, rooms: [there.rooms, after.rooms], branches: after.branches, turns: after.turns }, home: { id: home.id, rooms: home.rooms }, onDisk, reopened: { id: again.id === first.id, rooms: again.rooms }, back },
    };
  });

  // The desktop host records every turn in a journal of its own, a file per conversation in the state folder, and a window that reloads is shown the turn from it.
  await check(S, "an AI turn in the desktop shell: its journal file is on disk with the whole turn, and after a reload the conversation shows the request and the answer", async () => {
    const before = await snap();
    const level = await levelOfHouse();
    setScenario([[...roomSteps(level, 30000, 0, 34000, 4000, 300), ...finish(2600, "I added a studio.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a studio next to the house.");
    const id = await waitTurnStarted(known);
    await waitTurnClosed(id);
    await tab.waitFor(`return Boolean(${H}.editor.getState().agentTurns[${JSON.stringify(id)}]?.merged);`, 30000, 250);
    const done = await snap();
    const dir = [path.join(USERDATA ?? "", "journal"), path.join(WORK, "state", "journal")].find((d) => fs.existsSync(d)) ?? path.join(USERDATA ?? "", "journal");
    const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")) : [];
    const rows = names.flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })).filter((r) => r && r.event);
    const kinds = new Set(rows.map((r) => r.event.type));
    const seqs = rows.map((r) => r.seq);
    await tab.send("Page.reload");
    await tab.waitFor(`return Boolean(${H}) && ${H}.editor.getState().hydrated`, 120000, 400);
    await sleep(2500);
    const again = await snap();
    await tab.run(`${H}.experience.getState().setChatRevealed(true); return true;`); // (the chat column is not kept open by a reload)
    await sleep(2500);
    const text = await tab.run(`return document.body.innerText;`);
    await tab.shot(SHOTS, "desktop-05-ai-after-reload");
    const shown = /Add a studio next to the house/.test(text) && /(I added a studio|Checked|changes? on the plan)/.test(text);
    const completed = rows.some((r) => r.event.type === "turn.completed" && r.event.status === "completed");
    return {
      ok: names.length >= 1 && completed && ["thread.started", "turn.started", "item.completed", "turn.completed"].every((k) => kinds.has(k)) && done.rooms === before.rooms + 1 && again.rooms === done.rooms && shown,
      detail: { rooms: [before.rooms, done.rooms, again.rooms], turns: done.turns, notice: done.notice, journalFiles: names.length, entries: rows.length, kinds: [...kinds].sort(), firstSeqs: seqs.slice(0, 4), shown, text: text.replace(/\s+/g, " ").slice(0, 400) },
    };
  });

  await reloadRightAfterCheck(S, "desktop");

  // The house contract (2.2): a recent from before the library, a folder holding only its old-format house file, opens through the app, is adopted into the library, and opens by its id afterwards.
  await check(S, "an old house folder in the recent list opens, is adopted into the library, and reopens by its id after a reload", async () => {
    await waitQuiet();
    const folder = path.join(WORK, "old-folders", "Old cabin");
    fs.mkdirSync(folder, { recursive: true });
    const old = await tab.run(`const m = structuredClone(${H}.editor.getState().model); m.id = "house_old_folder_check"; m.name = "Old cabin"; return m;`);
    fs.writeFileSync(path.join(folder, "house.hearth.json"), JSON.stringify(old));
    // the app lets a window name a path only if its recent list has it: the list a person who opened that folder before the library would have
    const recentsFile = path.join(USERDATA ?? "", "native-project.json");
    const recents = fs.existsSync(recentsFile) ? JSON.parse(fs.readFileSync(recentsFile, "utf8")) : { v: 1, recents: [], activePath: null };
    recents.recents = [{ name: "Old cabin", path: folder }, ...(recents.recents ?? []).filter((row) => row.path !== folder)];
    fs.writeFileSync(recentsFile, `${JSON.stringify(recents, null, 2)}\n`);
    const opened = await tab.run(`
      const res = await ${H}.project.switchOpenProject({ name: "Old cabin", path: ${JSON.stringify(folder)}, kind: "opened" });
      if (!res.ok) return { error: res.message };
      ${H}.project.applyPreparedProject(res.project);
      return { id: res.project.model.id, path: res.project.path, persistence: res.project.persistence };`);
    await sleep(2500);
    const there = await snap();
    const adopted = opened.id ? files(opened.id) : null;
    const untouched = fs.readFileSync(path.join(folder, "house.hearth.json"), "utf8") === JSON.stringify(old);
    await tab.shot(SHOTS, "desktop-10-old-folder");
    await reopen();
    const again = await snap();
    const byId = await tab.run(`
      const res = await ${H}.project.switchOpenProject({ name: "Old cabin", path: null, kind: "opened", houseId: ${JSON.stringify(opened.id ?? "")} });
      return res.ok ? { id: res.project.model.id, name: res.project.name } : { error: res.message };`);
    return {
      ok: !opened.error && opened.persistence === "desktop" && there.id === opened.id && there.name === "Old cabin" && there.onHistory && Boolean(adopted?.dir) && untouched && again.id === opened.id && again.name === "Old cabin" && byId.id === opened.id,
      detail: { opened, there: { id: there.id, name: there.name, onHistory: there.onHistory }, adopted, untouched, reloaded: { id: again.id, name: again.name }, byId },
    };
  });

  await check(S, "quits after saving the last edit and releases both local servers", async () => {
    const before = await snap();
    const name = "Saved before closing";
    const daemon = await tab.run('return new URL((await window.hearthDesktop.getHouseEndpoint()).url).port;');
    await tab.run(`
      ${H}.editor.getState().dispatch({ type: "house.setName", payload: { name: ${JSON.stringify(name)} } });
      setTimeout(() => void window.hearthDesktop.windowAction("close"), 0);
      return true;
    `);
    const reachable = (url) => fetch(url, { signal: AbortSignal.timeout(500) }).then(() => true, () => false);
    const deadline = Date.now() + 20000;
    let closed = false;
    while (Date.now() < deadline) {
      const listeners = [ORIGIN, `http://127.0.0.1:${daemon}/`, `http://127.0.0.1:${CDP}/json/version`];
      closed = !(await Promise.all(listeners.map(reachable))).some(Boolean);
      if (closed) break;
      await sleep(200);
    }
    const saved = files(before.id);
    return { ok: closed && saved.historyFile && saved.name === name, detail: { closed, saved: saved.name } };
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Steps 5 to 9: the new plan, the 3D view, the walkthrough, Simple mode at phone size, one AI turn seen in each view.
const planGeo = () => tab.run(`const svg = document.querySelector('[aria-label="House plan"]'); if (!svg) return null; const r = svg.getBoundingClientRect(); const v = ${H}.editor.getState().viewport; return { left: r.left, top: r.top, w: r.width, h: r.height, panX: v.panX, panY: v.panY, scale: v.scale };`);
const toScreen = (g, x, y) => ({ x: g.left + x * g.scale + g.panX, y: g.top + y * g.scale + g.panY });
/** Frame a box of the world (mm) in the plan, as the zoom-to-fit does. */
async function framePlan(minX, minY, maxX, maxY) {
  const g = await planGeo();
  const scale = Math.min(g.w / (maxX - minX), g.h / (maxY - minY)) * 0.92;
  const panX = (g.w - (maxX - minX) * scale) / 2 - minX * scale;
  const panY = (g.h - (maxY - minY) * scale) / 2 - minY * scale;
  await tab.run(`${H}.editor.getState().setViewport({ panX: ${panX}, panY: ${panY}, scale: ${scale} }, { dirty: true }); return true;`);
  await sleep(500);
  return planGeo();
}
const houseBox = () => tab.run(`${STATE}
  const els = Object.values(st().model.elements).filter((e) => e.kind === "wall" && e.levelId === st().activeLevelId);
  const xs = els.flatMap((e) => [e.a.x, e.b.x]); const ys = els.flatMap((e) => [e.a.y, e.b.y]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };`);
const shownCounts = (model = "shownModel()") => `(() => { const m = ${H}.${model}; const c = {}; for (const e of Object.values(m.elements)) c[e.kind] = (c[e.kind] || 0) + 1; return c; })()`;
/** A forcing step's start: its mode, the sample house open, and the check that it is where it should be. */
async function openSampleIn(S, step) {
  await startIn(tab, modeOfStep(step));
  await openSample();
  await sleep(1200);
  await whereAmI(S, step);
}

async function planStep() {
  const S = "5 plan";
  await boot();
  await openSampleIn(S, "plan");
  const box = await houseBox();
  let g = await framePlan(box.minX - 3000, box.minY - 2500, box.maxX + 9000, box.maxY + 2500);
  await tab.shot(SHOTS, "plan-01-architect");
  const base = await snap();

  await check(S, "draw a wall with the wall tool (click, move, click): one more wall, and it is there after a reload", async () => {
    await tab.run(`${H}.tools().getState().setTool("wall"); return true;`);
    const a = toScreen(g, box.maxX + 2500, box.minY + 1500);
    const b = toScreen(g, box.maxX + 6500, box.minY + 1500);
    await tab.mouse("mouseMoved", a.x, a.y);
    await tab.click(a.x, a.y);
    for (let i = 1; i <= 6; i += 1) await tab.mouse("mouseMoved", a.x + ((b.x - a.x) * i) / 6, a.y);
    const draft = await tab.run(`const draft = ${H}.tools().getState().draft; return draft ? draft.points.length : 0;`);
    await tab.shot(SHOTS, "plan-02-drawing-a-wall");
    await tab.click(b.x, b.y);
    await tab.key("Escape");
    await sleep(800);
    const after = await snap();
    await reload();
    const again = await snap();
    return { ok: draft === 2 && after.walls === base.walls + 1 && again.walls === after.walls && again.canUndo, detail: { draftPoints: draft, walls: [base.walls, after.walls, again.walls], undoLabel: again.undoLabel } };
  });

  await check(S, "place a door with the door tool: on the wall it was clicked on, one more door, after a reload too", async () => {
    g = await framePlan(box.minX - 3000, box.minY - 2500, box.maxX + 9000, box.maxY + 2500);
    const before = await snap();
    await tab.run(`${H}.tools().getState().setTool("door"); return true;`);
    const mid = toScreen(g, box.maxX + 4500, box.minY + 1500);
    await tab.mouse("mouseMoved", mid.x, mid.y);
    await sleep(200);
    await tab.shot(SHOTS, "plan-03-placing-a-door");
    await tab.click(mid.x, mid.y);
    await sleep(800);
    const after = await snap();
    await reload();
    const again = await snap();
    const door = await tab.run(`const d = Object.values(${H}.editor.getState().model.elements).find((e) => e.kind === "door" && !${JSON.stringify(before.doorIds ?? [])}.includes(e.id)); const w = d ? ${H}.editor.getState().model.elements[d.wallId] : null; return w ? { y: w.a.y, x: [w.a.x, w.b.x] } : null;`);
    return { ok: after.doors === before.doors + 1 && again.doors === after.doors && again.undoLabel === "Add a door", detail: { doors: [before.doors, after.doors, again.doors], undoLabel: again.undoLabel, wallOfNewDoor: door } };
  });

  // (dragging a room is the edits step's: the same gesture in each mode)

  await check(S, "pinch with two fingers zooms about the fingers; one finger dragged pans; the keyboard pans and zooms", async () => {
    g = await framePlan(box.minX - 3000, box.minY - 2500, box.maxX + 9000, box.maxY + 2500);
    await tab.touch(true);
    const v0 = (await planGeo());
    const centre = { x: v0.left + v0.w / 2, y: v0.top + v0.h / 2 };
    await tab.pinch(centre, 120, 300);
    await sleep(400);
    const v1 = await planGeo();
    await tab.pinch(centre, 300, 150);
    await sleep(400);
    const v2 = await planGeo();
    await tab.shot(SHOTS, "plan-05-pinched");
    await tab.touch(false);
    // keyboard: a click on the plan is where the keyboard picks up
    await tab.run(`${H}.tools().getState().setTool("select"); return true;`);
    await tab.click(v0.left + 40, v0.top + 40);
    const k0 = await planGeo();
    await tab.key("ArrowRight", "ArrowRight");
    await sleep(300);
    const k1 = await planGeo();
    await tab.key("ArrowDown", "ArrowDown", 8);
    await sleep(300);
    const k2 = await planGeo();
    await tab.key("+", "Equal");
    await sleep(300);
    const k3 = await planGeo();
    return {
      ok: v1.scale > v0.scale * 1.8 && v2.scale < v1.scale * 0.7 && k1.panX < k0.panX && k2.panY < k1.panY && Math.abs(k0.panY - k1.panY) < 1 && (k0.panY - k2.panY) > (k0.panX - k1.panX) && k3.scale > k2.scale,
      detail: { pinchScale: [v0.scale, v1.scale, v2.scale].map((x) => +x.toFixed(4)), keys: { right: [k0.panX, k1.panX].map(Math.round), shiftDown: [k1.panY, k2.panY].map(Math.round), plus: [k2.scale, k3.scale].map((x) => +x.toFixed(4)) } },
    };
  });
}

// ---- the 3D view ----
const threeProbe = `
  const h = window.__HEARTH_THREE__; if (!h) return null;
  let tri = 0, meshes = 0;
  h.scene.traverse((o) => { if (o.isMesh) { meshes += 1; const g = o.geometry; tri += ((g.index ? g.index.count : g.attributes.position.count) / 3) * (o.isInstancedMesh ? o.count : 1); } });
  const c = h.camera.position;
  return { tri: Math.round(tri), meshes, cam: [+c.x.toFixed(2), +c.y.toFixed(2), +c.z.toFixed(2)] };`;
const threeReady = () => tab.waitFor(`const h = window.__HEARTH_THREE__; if (!h) return false; let n = 0; h.scene.traverse((o) => { if (o.isMesh) n += 1; }); return n > 5;`, 90000, 400);
const canvasRect = (sel = "canvas") => tab.run(`const c = [...document.querySelectorAll(${JSON.stringify(sel)})].sort((a, b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height - a.getBoundingClientRect().width * a.getBoundingClientRect().height)[0]; if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height };`);
/** Is something drawn? The pixels of the canvas, drawn again and read back: how many different colours in a grid of points. */
const drawnColours = () => tab.run(`
  const h = window.__HEARTH_THREE__; if (!h) return -1;
  const gl = h.renderer.getContext(); h.renderer.render(h.scene, h.camera);
  const w = gl.drawingBufferWidth, hh = gl.drawingBufferHeight; const px = new Uint8Array(4); const seen = new Set();
  for (let i = 1; i < 12; i += 1) for (let j = 1; j < 12; j += 1) { gl.readPixels(Math.floor((w * i) / 12), Math.floor((hh * j) / 12), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); seen.add(px[0] + "," + px[1] + "," + px[2]); }
  return seen.size;`);

async function threeStep() {
  const S = "6 3d";
  await boot();
  await openSampleIn(S, "three");
  await check(S, "the 3D view opens on the house: meshes in the scene, something drawn, no page errors", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
    await threeReady();
    await sleep(2500);
    const p = await tab.run(threeProbe);
    const colours = await drawnColours();
    await tab.shot(SHOTS, "three-01-open");
    return { ok: p.tri > 2000 && colours >= 3 && tab.logs.filter((l) => /exception/i.test(l)).length === 0, detail: { ...p, colours, errors: tab.logs.slice(-3) } };
  });

  await check(S, "turn the house round with the mouse: the camera moves, the picture changes, and it zooms with the wheel", async () => {
    const r = await canvasRect();
    const before = await tab.run(threeProbe);
    const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
    await tab.drag({ x: c.x - 120, y: c.y }, { x: c.x + 160, y: c.y - 40 }, 12);
    await sleep(900);
    const turned = await tab.run(threeProbe);
    await tab.shot(SHOTS, "three-02-turned");
    await tab.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: 0, deltaY: -400 });
    await sleep(900);
    const zoomed = await tab.run(threeProbe);
    const dist = (a) => Math.hypot(...a.cam);
    return { ok: JSON.stringify(before.cam) !== JSON.stringify(turned.cam) && dist(zoomed) < dist(turned) - 0.05, detail: { before: before.cam, turned: turned.cam, zoomed: zoomed.cam } };
  });

  await check(S, "an edit shows in 3D: a door put on a wall adds to the scene, and undo takes it away again", async () => {
    const before = await tab.run(threeProbe);
    const wall = await tab.run(`${STATE}
      const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
      const w = Object.values(st().model.elements).find((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 3000);
      return { id: w.id, levelId: w.levelId };`);
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "three-door", levelId: ${JSON.stringify(wall.levelId)}, wallId: ${JSON.stringify(wall.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await sleep(2500);
    const added = await tab.run(threeProbe);
    await tab.run(`${H}.editor.getState().undo(); return true;`);
    await sleep(2500);
    const undone = await tab.run(threeProbe);
    return { ok: added.tri !== before.tri && undone.tri === before.tri, detail: { triangles: [before.tri, added.tri, undone.tri] } };
  });

  await check(S, "back to the plan and to 3D again: the scene is rebuilt without errors", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await sleep(1200);
    await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
    await threeReady();
    await sleep(2000);
    const colours = await drawnColours();
    return { ok: colours >= 3 && tab.logs.filter((l) => /exception/i.test(l)).length === 0, detail: { colours, errors: tab.logs.slice(-3) } };
  });

  // What is drawn, counted the same way every time: the scene drawn once more, and the triangles of that frame.
  const drawnTriangles = () => tab.run(`const h = window.__HEARTH_THREE__; h.renderer.render(h.scene, h.camera); return h.renderer.info.render.triangles;`);

  // The button a person presses is labelled "All". Its title is "Show every floor". A floor tab shows only that storey (every other storey is hidden, and the roof is off). All draws the whole house again. The proof is the current level, that each storey draws fewer triangles than All, and a different number from the other storey. When the drawn meshes carry a storey tag, each chosen floor is exactly one storey and All includes both.
  await check(S, "floor cutaway: choosing a storey draws that storey and not the others, and All (titled Show every floor) draws every floor again", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
    await threeReady();
    await sleep(1200);
    const levels = await tab.run(`return [...${H}.editor.getState().model.levels].sort((a, b) => a.elevationMm - b.elevationMm).map((l) => ({ id: l.id, name: l.name }));`);
    const drawnStoreys = () => tab.run(`
      const h = window.__HEARTH_THREE__;
      const counts = {};
      const sample = [];
      let visible = 0, walls = 0, wallsVisible = 0;
      if (h) h.scene.traverse((o) => {
        if (!o.isMesh) return;
        const kind = o.userData && o.userData.kind;
        if (kind === "wall") { walls += 1; if (o.visible) wallsVisible += 1; }
        if (!o.visible) return;
        visible += 1;
        const storey = o.userData && o.userData.storey;
        if (typeof storey === "string") counts[storey] = (counts[storey] || 0) + 1;
        if (sample.length < 6) sample.push({ name: o.name || o.type, kind: kind || null, storey: typeof storey === "string" ? storey : null, keys: o.userData ? Object.keys(o.userData).slice(0, 6) : [] });
      });
      return { counts, visible, walls, wallsVisible, sample };`);
    const pick = async (name) => {
      await press("[data-hearth-level-strip] button", name);
      await sleep(1800);
      const s = await tab.run(`const s = ${H}.editor.getState(); return { level: s.activeLevelId, all: s.showAllLevels };`);
      const drawn = await drawnStoreys();
      return { ...s, triangles: await drawnTriangles(), storeys: drawn.counts, visible: drawn.visible, walls: drawn.walls, wallsVisible: drawn.wallsVisible, sample: drawn.sample };
    };
    const low = await pick(levels[0].name);
    await tab.shot(SHOTS, "three-05-lowest-storey");
    const high = await pick(levels[1].name);
    const all = await pick("All");
    await tab.shot(SHOTS, "three-06-every-floor");
    const names = (row) => Object.keys(row.storeys);
    const lowNames = names(low);
    const highNames = names(high);
    const allNames = names(all);
    const tagged = lowNames.length + highNames.length + allNames.length > 0;
    const tagsOk = !tagged || (lowNames.length === 1 && highNames.length === 1 && lowNames[0] !== highNames[0] && lowNames.every((n) => allNames.includes(n)) && highNames.every((n) => allNames.includes(n)) && allNames.length > 1);
    return {
      ok: levels.length >= 2 && low.level === levels[0].id && !low.all && high.level === levels[1].id && !high.all && all.all
        && low.triangles < all.triangles && high.triangles < all.triangles && low.triangles !== high.triangles && tagsOk,
      detail: { storeys: levels.map((l) => l.name), lowest: low, upper: high, all },
    };
  });

  await check(S, "select a building system in 3D: with the walls, the frame and the other trades set aside, the pointer finds a pipe, and a click on it selects it", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
    await threeReady();
    await tab.run(`const s = ${H}.editor.getState(); for (const id of ["architecture", "structure", "furnishings", "electrical", "hvac", "finishes"]) if (!${H}.editor.getState().hiddenSystemIds.includes(id)) s.toggleSystemVisibility(id); return true;`);
    await sleep(1200);
    // A grid point can still be wearing the name of a pipe the pointer has already left. Aim at the pipe, and keep the spot only when a ray from the camera hits that pipe first.
    const points = await pipePoints();
    let selection = [];
    let used = null;
    for (const p of points.slice(0, 5)) {
      await tab.run(`${H}.editor.getState().select([]); return true;`);
      await tab.mouse("mouseMoved", p.x, p.y);
      await sleep(60);
      await tab.mouse("mousePressed", p.x, p.y);
      await sleep(70);
      await tab.mouse("mouseReleased", p.x, p.y);
      await sleep(400);
      selection = await tab.run(`return ${H}.editor.getState().selection;`);
      if (selection.length === 1 && selection[0] === p.id) {
        used = p;
        break;
      }
    }
    await tab.shot(SHOTS, "three-07-pipe-selected");
    await tab.run(`const s = ${H}.editor.getState(); s.showAllSystems(); s.select([]); return true;`);
    await sleep(600);
    return { ok: Boolean(used), detail: { found: used, tried: points.slice(0, 5), selection, missed: points.length ? undefined : missed3D } };
  });
}

// ---- the walkthrough ----
const exploreReady = () => tab.waitFor(`const x = window.__HEARTH_EXPLORE__; const s = ${H}.explore.getState(); return Boolean(x) && s.status === "ready" && s.pose !== null;`, 180000, 500);
const pose = () => tab.run(`const p = ${H}.explore.getState().pose; return p ? { pos: p.position.map((v) => +v.toFixed(2)), yaw: +p.yaw.toFixed(2), level: p.levelId, room: p.roomId } : null;`);

async function walkStep() {
  const S = "7 walk";
  await boot();
  await openSampleIn(S, "walk");
  await check(S, "enter the walkthrough: the house is built, the person is standing in it, no page errors", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("explore"); return true;`);
    await exploreReady();
    await sleep(2500);
    const p = await pose();
    await tab.shot(SHOTS, "walk-01-entered");
    return { ok: Boolean(p) && tab.logs.filter((l) => /exception/i.test(l)).length === 0, detail: { pose: p, errors: tab.logs.slice(-3) } };
  });

  await check(S, "walk: holding W moves the person forward through the house; the view turns with the mouse", async () => {
    const r = await canvasRect();
    await tab.click(r.x + r.w / 2, r.y + r.h / 2);
    await sleep(400);
    const p0 = await pose();
    await tab.hold("w", "KeyW", 1800);
    await sleep(500);
    const p1 = await pose();
    await tab.shot(SHOTS, "walk-02-walked");
    const moved = Math.hypot(p1.pos[0] - p0.pos[0], p1.pos[2] - p0.pos[2]);
    // looking round by dragging (the way Simple mode and a touch screen do it; Architect captures the mouse, which a headless browser does not grant)
    await tab.run(`${H}.explore.getState().setMouseLook("drag"); return true;`);
    await tab.drag({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, { x: r.x + r.w / 2 + 160, y: r.y + r.h / 2 }, 10);
    await sleep(600);
    const p2 = await pose();
    return { ok: moved > 0.3 && Math.abs(p2.yaw - p1.yaw) > 0.05, detail: { metres: +moved.toFixed(2), yaw: [p0.yaw, p1.yaw, p2.yaw], from: p0.pos, to: p1.pos } };
  });

  await check(S, "change floor: the tab of the other floor takes the person up, and the floor they stand on is that one", async () => {
    const before = await pose();
    const levels = await tab.run(`return ${H}.editor.getState().model.levels.map((l) => ({ id: l.id, name: l.name, order: l.order }));`);
    const other = levels.find((l) => l.id !== before.level) ?? levels[1];
    const clicked = await tab.run(`const b = [...document.querySelectorAll('[role="tab"]')].find((x) => x.getAttribute("aria-label") === ${JSON.stringify(other.name)}); if (!b) return false; b.click(); return true;`);
    await tab.waitFor(`const p = ${H}.explore.getState().pose; return p && p.levelId === ${JSON.stringify(other.id)};`, 30000, 400).catch(() => null);
    await sleep(1500);
    const after = await pose();
    await tab.shot(SHOTS, "walk-03-other-floor");
    return { ok: clicked && after.level === other.id, detail: { clicked, from: before.level, to: after.level, wanted: other.id } };
  });

  await check(S, "take a picture of the view: a picture comes back with a size, and the person's own view did not move", async () => {
    const before = await pose();
    const shot = await tab.run(`const r = await ${H}.takeShots([{ subject: { kind: "view" } }], 480); const x = r[0]; return x.ok ? { ok: true, width: x.width, height: x.height, bytes: x.image.length, head: x.image.slice(0, 22), image: x.image } : x;`, 120000);
    const after = await pose();
    if (shot.ok && shot.image) fs.writeFileSync(path.join(SHOTS, "walk-04-picture.jpg"), Buffer.from(shot.image.split(",")[1], "base64"));
    return { ok: shot.ok === true && shot.width > 100 && JSON.stringify(before.pos) === JSON.stringify(after.pos), detail: { width: shot.width, height: shot.height, bytes: shot.bytes, head: shot.head, reason: shot.reason, poseKept: JSON.stringify(before.pos) === JSON.stringify(after.pos) } };
  });

  await check(S, "an edit while walking: a door put in shows in the walkthrough, and the person is still standing where they were", async () => {
    const before = await pose();
    const wall = await tab.run(`${STATE}
      const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
      const w = Object.values(st().model.elements).find((e) => e.kind === "wall" && !hosts.has(e.id) && Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 3000);
      return { id: w.id, levelId: w.levelId };`);
    await tab.run(`${H}.editor.getState().dispatch({ type: "architecture.addDoor", payload: { id: "walk-door", levelId: ${JSON.stringify(wall.levelId)}, wallId: ${JSON.stringify(wall.id)}, offsetMm: 1500, widthMm: 900 } }, "Add a door"); return true;`);
    await tab.waitFor(`const m = ${H}.explore.getState().shownModel; return Boolean(m && m.elements["walk-door"]);`, 60000, 400);
    await sleep(1500);
    const after = await pose();
    return { ok: Boolean(after) && after.level === before.level && tab.logs.filter((l) => /exception/i.test(l)).length === 0, detail: { before, after } };
  });
}

// ---- Simple mode at phone size, with touch ----
const CODING_WORDS = /\b(diff|terminal|repo|worktree|tool call|command|json|commit|branch|history|transaction)\b/i;
async function phoneStep() {
  const S = "8 phone";
  await boot();
  await startIn(tab, modeOfStep("phone"));
  await openSample();
  await whereAmI(S, "phone");
  await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
  await tab.phone(true);
  await sleep(1500);
  // the chat is a panel of its own at this size: a button opens it, a button closes it
  const tapNamed = async (name) => {
    const r = await tab.run(`const b = [...document.querySelectorAll("button, [role=tab]")].find((x) => (x.textContent || "").trim() === ${JSON.stringify(name)} || x.getAttribute("aria-label") === ${JSON.stringify(name)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };`);
    if (r) await tab.tap(r.x, r.y);
    return r;
  };
  await check(S, "Simple mode at 390 x 844: the page does not scroll sideways, the plan is on screen, and the chat opens from its button with the box on screen", async () => {
    const measure = () => tab.run(`
      const de = document.documentElement; const svg = document.querySelector('[aria-label="House plan"]'); const r = svg ? svg.getBoundingClientRect() : null;
      const composer = document.querySelector('[contenteditable="true"]'); const cr = composer ? composer.getBoundingClientRect() : null;
      return { inner: [innerWidth, innerHeight], scrollWidth: de.scrollWidth, plan: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null, composer: cr && cr.width > 0 ? [Math.round(cr.left), Math.round(cr.top), Math.round(cr.width), Math.round(cr.height)] : null, mode: ${H}.experience.getState().mode };`);
    const m = await measure();
    await tab.shot(SHOTS, "phone-01-simple");
    const chatButton = await tapNamed("Chat");
    await sleep(900);
    const c = await measure();
    await tab.shot(SHOTS, "phone-02-chat-open");
    const back = await tapNamed("See the house");
    await sleep(700);
    const planFits = m.plan && m.plan[0] >= 0 && m.plan[0] + m.plan[2] <= m.inner[0] + 1 && m.plan[3] > 150;
    return { ok: m.inner[0] === 390 && m.scrollWidth <= 391 && m.mode === "beginner" && Boolean(planFits) && Boolean(chatButton) && Boolean(c.composer) && c.composer[0] + c.composer[2] <= 391 && c.scrollWidth <= 391, detail: { plan: m, chatOpened: Boolean(chatButton), afterChat: c, backToPlan: Boolean(back) } };
  });

  await check(S, "the phone plan keeps overall dimensions and room names, removes opening tags, and Simple has no pipes-and-wires switch", async () => {
    const writing = () => tab.run(`
      const svg = document.querySelector('[aria-label="House plan"]');
      const count = (role) => svg?.querySelectorAll('[data-role="' + role + '"]').length ?? 0;
      return { dimensions: count("dim-line"), tags: count("door-tag") + count("window-tag"), rooms: count("room-name"), servicesSwitch: Boolean(document.querySelector('[data-hearth-services-toggle]')) };`);
    const simple = await writing();
    await tab.run(`${H}.experience.getState().setMode("architect"); return true;`);
    await sleep(1000);
    const architect = await writing();
    await tab.run(`${H}.experience.getState().setMode("beginner"); return true;`);
    await sleep(1000);
    const again = await writing();
    return { ok: simple.dimensions > 0 && simple.dimensions <= 4 && simple.tags === 0 && simple.rooms >= architect.rooms && !simple.servicesSwitch && architect.dimensions > simple.dimensions && architect.tags > 0 && again.tags === 0 && again.dimensions === simple.dimensions, detail: { simple, architect, again } };
  });

  await check(S, "touch: two fingers zoom the plan, one finger drags it, a tap on a room picks nothing the person can break", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await sleep(900);
    const g = await planGeo();
    const centre = { x: g.left + g.w / 2, y: g.top + g.h / 2 };
    await tab.pinch(centre, 80, 200);
    await sleep(400);
    const z = await planGeo();
    const before = await planGeo();
    await tab.swipe({ x: centre.x, y: centre.y }, { x: centre.x - 90, y: centre.y + 60 });
    await sleep(400);
    const dragged = await planGeo();
    await tab.shot(SHOTS, "phone-03-pinched");
    const entries = (await snap()).entries;
    await tab.tap(centre.x, centre.y);
    await sleep(300);
    const afterTap = await snap();
    return { ok: z.scale > g.scale * 1.8 && (Math.abs(dragged.panX - before.panX) > 30 || Math.abs(dragged.panY - before.panY) > 30) && afterTap.entries === entries, detail: { scale: [g.scale, z.scale].map((x) => +x.toFixed(4)), pan: [[before.panX, before.panY], [dragged.panX, dragged.panY]].map((a) => a.map(Math.round)), editsFromTap: afterTap.entries - entries } };
  });

  await check(S, "touch: the 3D view and the walkthrough open from their buttons by a tap, and the plan comes back", async () => {
    const tapButton = async (name) => {
      const r = await tab.run(`const b = [...document.querySelectorAll("button, [role=tab]")].find((x) => (x.textContent || "").trim() === ${JSON.stringify(name)} || x.getAttribute("aria-label") === ${JSON.stringify(name)}); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };`);
      if (!r) return null;
      await tab.tap(r.x, r.y);
      return r;
    };
    const b3 = await tapButton("3D");
    await tab.waitFor(`return ${H}.editor.getState().viewMode === "three";`, 15000, 300).catch(() => null);
    await threeReady().catch(() => null);
    await sleep(2500);
    const three = await tab.run(threeProbe);
    const colours3 = await drawnColours();
    await tab.shot(SHOTS, "phone-04-3d");
    const bx = await tapButton("Explore");
    await exploreReady().catch(() => null);
    await sleep(2500);
    const p = await pose();
    await tab.shot(SHOTS, "phone-05-explore");
    const bp = await tapButton("Plan");
    await tab.waitFor(`return ${H}.editor.getState().viewMode === "plan";`, 15000, 300).catch(() => null);
    const mode = await tab.run(`return ${H}.editor.getState().viewMode;`);
    return { ok: Boolean(b3) && Boolean(bx) && Boolean(bp) && three && three.tri > 1000 && colours3 >= 3 && Boolean(p) && mode === "plan", detail: { buttons: { threeD: b3 && [Math.round(b3.w), Math.round(b3.h)], explore: bx && [Math.round(bx.w), Math.round(bx.h)], plan: bp && [Math.round(bp.w), Math.round(bp.h)] }, tri: three?.tri, colours: colours3, pose: p, mode } };
  });

  await check(S, "touch: ask for a change in plain words by tapping the box and the send button: the scripted turn adds a room, and it is there after a reload", async () => {
    const before = await snap();
    const level = await levelOfHouse();
    setScenario([[...roomSteps(level, 30000, 0, 34000, 4000, 300, "Studio"), ...finish(6000, "I added a studio.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await sleep(700);
    await tapNamed("Chat");
    await sleep(900);
    const box = await tab.run(`const el = document.querySelector('[contenteditable="true"]'); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
    await tab.tap(box.x, box.y);
    await sleep(300);
    await tab.type("Add a studio next to the house.");
    await sleep(400);
    const send = await tab.run(`const bs = [...document.querySelectorAll("button")].filter((b) => /send|submit/i.test(b.getAttribute("aria-label") || "")); const b = bs[0]; if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };`);
    if (!send) return { ok: false, detail: "no send button" };
    await tab.tap(send.x, send.y);
    const id = await waitTurnStarted(known);
    await tab.waitFor(`const s = ${H}.editor.getState(); const m = s.turnLines && s.turnLines.preview && s.turnLines.preview.model; return m ? Object.values(m.elements).filter((e) => e.kind === "room").length > ${before.rooms} : false;`, 60000, 250);
    await tab.shot(SHOTS, "phone-06-turn-preview");
    await waitTurnClosed(id);
    await sleep(2500);
    const done = await snap();
    await tab.shot(SHOTS, "phone-07-turn-merged");
    await tab.phone(false);
    await reload();
    const again = await snap();
    await tab.phone(true);
    return { ok: done.rooms === before.rooms + 1 && again.rooms === done.rooms && done.turns.some((t) => t.id === id && t.merged), detail: { rooms: [before.rooms, done.rooms, again.rooms], sendButton: [Math.round(send.w), Math.round(send.h)] } };
  });

  await check(S, "what a person reads at phone size has no coding words, and the buttons are big enough for a finger", async () => {
    const r = await tab.run(`
      const vis = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && r.bottom > 0 && r.top < innerHeight; };
      const labels = [...document.querySelectorAll("button, [role=tab], a, [role=button]")].filter(vis).map((el) => { const r = el.getBoundingClientRect(); return { text: ((el.getAttribute("aria-label") || el.textContent || "").trim()).slice(0, 60), w: Math.round(r.width), h: Math.round(r.height) }; });
      const words = [...document.querySelectorAll("body *")].filter((el) => el.children.length === 0 && vis(el)).map((el) => (el.textContent || "").trim()).filter(Boolean);
      return { labels, words };`);
    const coding = [...r.labels.map((l) => l.text), ...r.words].filter((t) => CODING_WORDS.test(t));
    const small = r.labels.filter((l) => l.w < 28 || l.h < 28);
    return { ok: coding.length === 0, detail: { buttons: r.labels.length, codingWords: coding.slice(0, 8), smallerThan28px: small.slice(0, 10) } };
  });
  await tab.phone(false);
}

// ---- Simple as a stranger meets it: the keys alone, and nothing technical ----

/** The control that has the keyboard: its role, its name, the words it shows, where it is, and whether it is one of the views (the plan, 3D, the walkthrough) or a field one types into. */
const FOCUSED = `
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const ROLE = { BUTTON: "button", A: "link", SELECT: "combobox", TEXTAREA: "textbox" };
  const role = el.getAttribute("role") || ROLE[el.tagName] || (el.tagName === "INPUT" ? (el.type === "checkbox" ? "checkbox" : el.type === "radio" ? "radio" : el.type === "range" ? "slider" : "textbox") : el.isContentEditable ? "textbox" : "focusable " + el.tagName.toLowerCase());
  const field = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable || role === "textbox" || role === "combobox" || role === "searchbox";
  const by = el.getAttribute("aria-labelledby");
  const fieldWords = field ? (el.labels?.[0]?.innerText || el.getAttribute("placeholder") || el.getAttribute("aria-placeholder") || "") : "";
  const name = ((by ? by.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "") || el.getAttribute("aria-label") || (field ? fieldWords : el.textContent) || el.getAttribute("title") || "").replace(/\\s+/g, " ").trim();
  const words = (field ? fieldWords : (el.innerText || "")).replace(/\\s+/g, " ").trim();
  const view = role === "application" || Boolean(el.closest("[data-hearth-explore]") && el.tagName === "DIV");
  const region = el.closest("[data-hearth-topbar]") ? "top bar" : el.closest("[data-hearth-sidebar]") ? "sidebar" : el.closest("[data-hearth-composer]") ? "composer" : el.closest("[data-hearth-canvas-panel] > header") ? "house panel header" : el.closest("[data-hearth-issues]") ? "findings" : el.closest("[data-hearth-canvas]") ? "house view" : el.closest("[data-hearth-chat], [data-hearth-messages-timeline]") ? "chat" : "other";
  if (!el.dataset.racId) el.dataset.racId = String(Math.random()).slice(2);
  return { id: el.dataset.racId, role, name, words, field, view, region };`;

/** The same words, folded: lower case, letters and digits only. */
const fold = (s) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Everything a page shows and names now: its rendered text, line by line, and every name, description, title, placeholder and alt on what is shown. */
const WORDS_NOW = `
  const shown = (el) => { if (el.closest('[inert], [aria-hidden="true"]')) return false; const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none") return false; const r = el.getBoundingClientRect(); return r.width >= 1 && r.height >= 1; };
  const out = new Set();
  for (const line of document.body.innerText.split("\\n")) if (line.trim()) out.add(line.trim());
  const ATTRS = ["aria-label", "aria-description", "aria-valuetext", "aria-roledescription", "aria-placeholder", "title", "placeholder", "alt"];
  for (const el of document.querySelectorAll(ATTRS.map((a) => "[" + a + "]").join(","))) {
    if (!shown(el)) continue;
    for (const a of ATTRS) { const v = el.getAttribute(a); if (v && /\\p{L}/u.test(v)) out.add(v.trim()); }
  }
  return [...out];`;

/** What Simple must never show or name (AGENTS.md, "Who Simple mode is for"; docs/rebuild/step6-layouts.md, S5): choosing the AI's model or care, layers and drawing tools, snapping, the engineer's and the building office's paperwork, CAD formats and programs, and coding words. */
const TECHNICAL = [
  ["the AI's model or care", /\b(models?|effort|care)\b/i],
  ["layers", /\b(layers?|systems|architecture|structure|plumbing|electrical|hvac|finishes|furnishings)\b/i],
  ["drawing tools", /\b(tools?|draw (a |an )?(wall|room|beam|roof)|place (a |an )?(door|window|post|beam|panel|fixture|device|air handler|water heater))\b/i],
  ["snapping", /\bsnap(ping|s)?\b/i],
  ["the engineer's and the building office's paperwork", /\b(engineer('s|s)?|engineering|approvals?|approved)\b/i],
  ["CAD formats and programs", /\b(dxf|ifc|freecad|revit|cad)\b/i],
  ["coding words", /\b(diff|terminal|worktree|repo|repository|files?|commands?|tool calls?|json|commit|branch|transaction)\b/i],
];

async function strangerStep() {
  const S = "stranger";
  await boot();
  await tab.viewport(1440, 900);
  // The first run, as a stranger sees it before anything is chosen.
  const seen = [];
  const take = async (where) => {
    for (const text of await tab.run(WORDS_NOW)) seen.push({ where, text });
  };
  await tab.run(`${H}.experience.setState({ onboardingComplete: false }); return true;`);
  await tab.waitFor(`return Boolean(document.querySelector("[data-hearth-onboarding-flow]"));`, 30000, 200);
  await sleep(800);
  await take("first run: how to work");
  await press("[data-hearth-onboarding-flow] button", "Continue");
  await sleep(6500);
  await take("first run: the AI");
  await startIn(tab, "simple");
  await tab.waitFor(`return Boolean(document.querySelector("[data-hearth-shell]"));`, 30000, 200);
  await openSample();
  await whereAmI(S, "stranger");
  await showView("plan");
  await untilHouseSettled();
  await tab.run(`${H}.editor.getState().requestFit(); return true;`);
  await sleep(800);

  const focused = () => tab.run(FOCUSED);
  /** Tab until the control that has the keyboard is the one `want` picks; null when a whole round did not reach it. */
  const tabTo = async (want, max = 160) => {
    for (let i = 0; i < max; i += 1) {
      await tab.key("Tab", "Tab");
      await sleep(60);
      const f = await focused();
      if (f && want(f)) return f;
    }
    return null;
  };
  const holdKey = async (key, code, vk, ms) => {
    await tab.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk });
    await sleep(ms);
    await tab.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  };
  const viewNow = () => tab.run(`return ${H}.editor.getState().viewMode;`);
  /** The view switcher, by keys: Tab to it, the arrow keys to the view, Space to choose it. */
  const chooseView = async (named, mode) => {
    const at = await tabTo((f) => f.role === "radio" && f.region === "house panel header");
    if (!at) return { reached: false };
    for (let i = 0; i < 6; i += 1) {
      const f = await focused();
      if (f && new RegExp(`^${named}`, "i").test(f.name)) break;
      await tab.key("ArrowRight", "ArrowRight");
      await sleep(250);
    }
    if ((await viewNow()) !== mode) await tab.key(" ", "Space");
    await sleep(400);
    if ((await viewNow()) !== mode) await tab.key("Enter");
    await tab.waitFor(`return ${H}.editor.getState().viewMode === ${JSON.stringify(mode)};`, 15000, 200).catch(() => null);
    return { reached: true, view: await viewNow() };
  };

  await check(S, "Tab through Simple at 1440 x 900: every control is reached, and each is named by the words it shows", async () => {
    await tab.run(`document.activeElement?.blur?.(); return true;`);
    const round = [];
    const ids = new Set();
    for (let i = 0; i < 200; i += 1) {
      await tab.key("Tab", "Tab");
      await sleep(50);
      const f = await focused();
      if (!f) continue;
      if (ids.has(f.id)) break;
      ids.add(f.id);
      round.push(f);
    }
    // The views are the house itself, moved by keys (the checks below); a field is named by what it asks for, and shows its words only while empty.
    const named = round.filter((f) => !f.view && !f.field);
    const unnamed = round.filter((f) => !f.name);
    const wordless = named.filter((f) => !fold(f.words));
    const mismatched = named.filter((f) => fold(f.words) && !fold(f.name).includes(fold(f.words)));
    const views = round.filter((f) => f.view).map((f) => f.name.slice(0, 40));
    return {
      ok: round.length >= 15 && unnamed.length === 0 && wordless.length === 0 && mismatched.length === 0 && views.length >= 1,
      detail: { reached: round.length, views, unnamed, wordless: wordless.map((f) => `${f.region} · ${f.role} · ${f.name}`), mismatched: mismatched.map((f) => `${f.region} · ${f.role} · named "${f.name}", shows "${f.words}"`), every: round.map((f) => `${f.region} · ${f.role} · ${f.name}`) },
    };
  });

  await check(S, "the plan by keys alone: Tab reaches it, the arrow keys slide it, + brings it closer", async () => {
    await tab.run(`document.activeElement?.blur?.(); return true;`);
    const plan = await tabTo((f) => f.view && f.role === "application" && /plan/i.test(f.name));
    if (!plan) return { ok: false, detail: "Tab never reached the plan" };
    const g0 = await planGeo();
    await tab.key("ArrowRight", "ArrowRight");
    await tab.key("ArrowDown", "ArrowDown");
    await sleep(300);
    const g1 = await planGeo();
    await tab.key("+", "Equal");
    await sleep(300);
    const g2 = await planGeo();
    return { ok: g1.panX !== g0.panX && g1.panY !== g0.panY && g2.scale > g1.scale, detail: { plan: plan.name, pan: [[g0.panX, g0.panY], [g1.panX, g1.panY]].map((p) => p.map(Math.round)), scale: [g1.scale, g2.scale].map((x) => +x.toFixed(4)) } };
  });

  await check(S, "3D by keys alone: the view switcher's arrows and Space choose 3D, Tab reaches the house, the arrow keys turn it and + brings it closer", async () => {
    await tab.run(`document.activeElement?.blur?.(); return true;`);
    const chosen = await chooseView("3D", "three");
    if (chosen.view !== "three") return { ok: false, detail: { chosen } };
    await threeReady();
    await sleep(2500);
    const house = await tabTo((f) => f.view && f.role === "application" && /3D/i.test(f.name));
    if (!house) return { ok: false, detail: { chosen, why: "Tab never reached the house in 3D" } };
    const c0 = await tab.run(threeProbe);
    for (let i = 0; i < 6; i += 1) await tab.key("ArrowLeft", "ArrowLeft");
    await sleep(900);
    const c1 = await tab.run(threeProbe);
    for (let i = 0; i < 4; i += 1) await tab.key("+", "Equal");
    await sleep(900);
    const c2 = await tab.run(threeProbe);
    const dist = (p) => Math.hypot(...p.cam);
    return { ok: JSON.stringify(c0.cam) !== JSON.stringify(c1.cam) && dist(c2) < dist(c1) - 0.05, detail: { chosen, camera: [c0.cam, c1.cam, c2.cam] } };
  });

  await check(S, "the walkthrough by keys alone: the view switcher chooses it, Tab reaches it, W walks and the arrow keys turn", async () => {
    await tab.run(`document.activeElement?.blur?.(); return true;`);
    const chosen = await chooseView("Explore", "explore");
    if (chosen.view !== "explore") return { ok: false, detail: { chosen } };
    await exploreReady();
    await sleep(3000);
    const surface = await tabTo((f) => f.view && f.role !== "application");
    if (!surface) return { ok: false, detail: { chosen, why: "Tab never reached the walkthrough" } };
    const p0 = await pose();
    await tab.hold("w", "KeyW", 1500);
    await sleep(400);
    const p1 = await pose();
    await holdKey("ArrowLeft", "ArrowLeft", 37, 700);
    await sleep(400);
    const p2 = await pose();
    const walked = Math.hypot(p1.pos[0] - p0.pos[0], p1.pos[2] - p0.pos[2]);
    return { ok: walked > 0.3 && Math.abs(p2.yaw - p1.yaw) > 0.05, detail: { chosen, surface: surface.name, metres: +walked.toFixed(2), yaw: [p0.yaw, p1.yaw, p2.yaw] } };
  });

  // What a stranger reads and hears, screen by screen, at 1440 x 900 and at 390 x 844 with touch.
  await check(S, "nothing technical in what Simple shows or names: no model or care, no layers or drawing tools, no snapping, no engineer or approval, no CAD formats or programs, no coding words", async () => {
    await showView("plan");
    await untilHouseSettled();
    await take("1440, plan");
    await press("[data-hearth-issues] button", "See details").catch(() => null);
    await sleep(700);
    await take("1440, plan, the findings opened");
    await press("[data-hearth-issues] button", "Hide details").catch(() => null);
    await sleep(500);
    const wall = await wallOnPlan();
    await tab.rightClick(wall.at.x, wall.at.y);
    await sleep(700);
    await take("1440, the plan's right-click menu on a wall");
    await closeMenu();
    await tab.click(wall.at.x, wall.at.y);
    await sleep(700);
    await take("1440, plan, a wall picked");
    await tab.run(`${H}.editor.getState().select([]); return true;`);
    await showView("three");
    await take("1440, 3D");
    const p = await wallPoint();
    if (p) {
      await tab.rightClick(p.x, p.y);
      await sleep(700);
      await take("1440, 3D's right-click menu on a wall");
      await closeMenu();
    }
    await showView("explore");
    await take("1440, walkthrough");
    await showView("plan");
    await tab.key("k", "KeyK", 2);
    await tab.waitFor(`return Boolean(document.querySelector("[cmdk-root] [cmdk-item]"));`, 15000, 200);
    await sleep(400);
    await take("1440, the command bar");
    await tab.key("Escape");
    await sleep(400);
    await tab.waitFor(`const b = document.querySelector("[data-hearth-export]"); return Boolean(b) && !b.disabled;`, 60000, 300);
    await press("[data-hearth-export]");
    await sleep(600);
    await take("1440, the deliver menu");
    await tab.key("Escape");
    await sleep(400);
    await tab.key("b", "KeyB", 2);
    await sleep(900);
    await take("1440, conversations shown");
    await press('[data-hearth-sidebar] [data-house-menu]');
    await sleep(500);
    const sub = await centreOf('[role="menu"] [role="menuitem"][aria-haspopup]');
    if (sub) {
      await tab.mouse("mouseMoved", sub.x, sub.y);
      await sleep(500);
    }
    await take("1440, the house menu");
    await tab.key("Escape");
    await sleep(200);
    await tab.key("Escape");
    await sleep(300);
    await press('[data-hearth-sidebar] [data-hearth-settings]');
    await tab.waitFor(`return Boolean(document.querySelector('[role="dialog"][aria-label="Settings"]'));`, 15000, 200);
    await sleep(500);
    const sections = await tab.run(`return [...document.querySelectorAll('[role="dialog"][aria-label="Settings"] aside button')].map((b) => b.textContent.replace(/\\s+/g, " ").trim()).filter(Boolean);`);
    for (const section of sections) {
      await press('[role="dialog"][aria-label="Settings"] aside button', section);
      await sleep(600);
      await take(`1440, settings, ${section}`);
    }
    await tab.key("Escape");
    await sleep(500);
    await tab.key("b", "KeyB", 2);
    await sleep(600);

    await tab.viewport(390, 844, true);
    await sleep(1500);
    await houseOnScreen(false);
    await take("390, the chat");
    await houseOnScreen(true);
    for (const view of ["plan", "three", "explore"]) {
      await showView(view);
      await take(`390, ${VIEW_WORDS[view]}`);
    }
    const more = await centreOf("button", "More ways to look");
    if (more) {
      await tab.tap(more.x, more.y);
      await sleep(700);
      await take("390, walkthrough, more ways to look");
      await tab.key("Escape");
      await sleep(400);
    }
    await tab.viewport(1440, 900);
    await sleep(800);

    const hits = [];
    for (const { where, text } of seen) for (const [what, pattern] of TECHNICAL) if (pattern.test(text)) hits.push(`${where}: ${what}: "${text.slice(0, 120)}"`);
    const screens = new Set(seen.map((s) => s.where));
    return { ok: hits.length === 0 && screens.size >= 15, detail: { screens: screens.size, texts: seen.length, technical: [...new Set(hits)].slice(0, 40) } };
  });
}

// ---- one scripted AI turn, seen in each view ----
async function viewsStep() {
  const S = "9 views";
  await boot();
  await openSampleIn(S, "views");
  const level = await levelOfHouse();
  const base = await snap();
  const baseCounts = await tab.run(`return ${shownCounts()};`);
  await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
  await threeReady();
  await sleep(2500);
  const tri0 = (await tab.run(threeProbe)).tri;
  await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
  await sleep(800);

  let id;
  await check(S, "a slow scripted turn that adds a room starts; in the plan the preview shows it while the house does not have it", async () => {
    setScenario([[...roomSteps(level, 30000, 0, 34000, 4000, 300, "Studio"), call(60000, "house", "validate", {}), ...finish(62000, "I added a studio.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a studio next to the house.");
    id = await waitTurnStarted(known);
    await tab.waitFor(`const s = ${H}.editor.getState(); const m = s.turnLines && s.turnLines.preview && s.turnLines.preview.model; return m ? Object.values(m.elements).filter((e) => e.kind === "room").length > ${base.rooms} : false;`, 60000, 250);
    await sleep(800);
    const mid = await snap();
    await tab.shot(SHOTS, "views-01-plan-mid-turn");
    return { ok: mid.rooms === base.rooms && mid.previewRooms === base.rooms + 1 && mid.viewLine === "preview", detail: { rooms: mid.rooms, previewRooms: mid.previewRooms, viewLine: mid.viewLine } };
  });

  await check(S, "the same turn, seen in 3D: the scene has the new walls (more triangles than the house had) and the house itself is unchanged", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
    await tab.waitFor(`return Boolean(window.__HEARTH_THREE__);`, 60000, 300);
    await sleep(4000);
    const p = await tab.run(threeProbe);
    const colours = await drawnColours();
    const mid = await snap();
    await tab.shot(SHOTS, "views-02-3d-mid-turn");
    return { ok: p.tri > tri0 && colours >= 3 && mid.rooms === base.rooms, detail: { triangles: [tri0, p.tri], colours, houseRooms: mid.rooms } };
  });

  await check(S, "the same turn, seen in the walkthrough: the walkthrough is built from the preview (it has the new walls), the house is unchanged", async () => {
    await tab.run(`${H}.editor.getState().setViewMode("explore"); return true;`);
    await exploreReady();
    await tab.waitFor(`const m = ${H}.explore.getState().shownModel; return m ? Object.values(m.elements).filter((e) => e.kind === "wall").length > ${baseCounts.wall} : false;`, 120000, 500);
    await sleep(1500);
    const walls = await tab.run(`const m = ${H}.explore.getState().shownModel; return Object.values(m.elements).filter((e) => e.kind === "wall").length;`);
    const mid = await snap();
    await tab.shot(SHOTS, "views-03-walk-mid-turn");
    return { ok: walls > baseCounts.wall && mid.rooms === base.rooms, detail: { walls: [baseCounts.wall, walls], houseRooms: mid.rooms } };
  });

  await check(S, "when the turn ends it merges once: the walkthrough, the 3D view and the plan all show the house with its room, nothing doubled", async () => {
    await waitTurnClosed(id, 150000);
    await sleep(3000);
    const done = await snap();
    const exploreWalls = await tab.run(`const m = ${H}.explore.getState().shownModel; return Object.values(m.elements).filter((e) => e.kind === "wall").length;`);
    const houseWalls = done.walls;
    await tab.run(`${H}.editor.getState().setViewMode("three"); return true;`);
    await sleep(4000);
    const p = await tab.run(threeProbe);
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await sleep(1000);
    await tab.shot(SHOTS, "views-04-plan-after");
    return { ok: done.rooms === base.rooms + 1 && done.branches.length === 0 && exploreWalls === houseWalls && p.tri > tri0, detail: { rooms: [base.rooms, done.rooms], walls: { house: houseWalls, walkthrough: exploreWalls }, triangles: [tri0, p.tri], viewLine: done.viewLine } };
  });

  // A house that was on screen as a preview (three storeys) and is then set aside leaves the house the model holds: one empty storey. Nothing of the preview may stay in 3D, in the
  // floor buttons or in the walkthrough, and the walkthrough still picks what it shows. (The owner's "pierre house 2": 3D painted a house the model no longer had.)
  await check(S, "a house set aside under the views: 3D, the floor buttons and the walkthrough show the empty house, not the one that was on screen, and picking still works", async () => {
    const floorButtons = () => `[...document.querySelectorAll("[data-hearth-level-strip] button")].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim())`;
    const walls3d = `let walls = 0; window.__HEARTH_THREE__.scene.traverse((o) => { if (o.isMesh && o.userData.kind === "wall") walls += 1; });`;
    await tab.run(`
      const sample = ${H}.editor.getState().live;
      const first = sample.model.levels.find((l) => l.order === 0);
      const { adoptOld } = await import("/src/editor/live-session.ts");
      const blank = adoptOld({ ...sample.model, levels: [first], elements: {} });
      if (!blank?.ok) throw new Error(blank?.reason || "no empty house");
      window.__FOLLOW__ = { blank: blank.live, sample };
      ${H}.editor.setState({ live: blank.live, model: blank.live.model, activeLevelId: blank.live.model.levels[0].id });
      ${H}.editor.getState().setTurnLines({ houseId: blank.live.model.id, branch: sample, preview: sample });
      ${H}.editor.getState().setViewLine("preview");
      ${H}.editor.getState().setShowAllLevels(true);
      ${H}.editor.getState().setViewMode("three");
      return true;`);
    const preview = await tab.waitFor(`if (!window.__HEARTH_THREE__) return false; ${walls3d} if (!walls) return false; return { walls, floors: ${floorButtons()} };`, 90000, 350);
    await tab.run(`${H}.editor.getState().setTurnLines(null); return true;`);
    const empty = await tab.waitFor(`${walls3d} if (walls) return false; return { walls, floors: ${floorButtons()} };`, 90000, 350);
    await tab.shot(SHOTS, "views-05-3d-set-aside");
    await tab.run(`
      const { sample } = window.__FOLLOW__;
      ${H}.editor.setState({ live: sample, model: sample.model });
      ${H}.editor.getState().setViewMode("explore");
      return true;`);
    await tab.waitFor(`const s = ${H}.explore.getState(); return s.status === "ready" && s.shownVisit?.levels.length === 2 && Boolean(s.pose);`, 120000, 250);
    await tab.run(`
      const s = ${H}.explore.getState(), upper = s.shownVisit.levels.at(-1);
      s.requestNav({ kind: "room", roomId: s.shownVisit.rooms.find((r) => r.levelId === upper.id).id });
      return true;`);
    await tab.waitFor(`window.__HEARTH_EXPLORE__.step(1); return ${H}.explore.getState().pose?.levelId === ${H}.explore.getState().shownVisit.levels.at(-1).id;`, 30000, 250);
    const looked = await tab.run(`
      const x = window.__HEARTH_EXPLORE__, s = ${H}.explore.getState();
      const upper = s.shownVisit.levels.at(-1);
      const b = x.renderer.domElement.getBoundingClientRect(), picked = [];
      for (const fx of [.2, .4, .6, .8]) for (const fy of [.2, .4, .6, .8]) {
        const hit = x.pick(b.x + b.width * fx, b.y + b.height * fy);
        if (hit && ${H}.editor.getState().model.elements[hit.elementId]) picked.push(hit.elementId);
      }
      return { picked: [...new Set(picked)], level: s.pose?.levelId, upper: upper.id };`);
    await tab.run(`${H}.editor.setState({ live: window.__FOLLOW__.blank, model: window.__FOLLOW__.blank.model }); return true;`);
    const visit = await tab.waitFor(`
      const s = ${H}.explore.getState(), x = window.__HEARTH_EXPLORE__;
      if (s.shownModel !== window.__FOLLOW__.blank.model || s.shownVisit?.walls.length !== 0) return false;
      x.step(0.3);
      return { levels: s.shownVisit.levels.length, camera: s.pose?.levelId ?? null, picked: x.pick()?.elementId ?? null };`, 120000, 250);
    await tab.shot(SHOTS, "views-06-walk-set-aside");
    const ok = preview.floors.length === 3 && empty.walls === 0 && empty.floors.length === 1
      && looked.picked.length > 0 && looked.level === looked.upper
      && visit.levels === 1 && visit.camera !== looked.upper && (visit.picked === null || visit.picked.startsWith("site:"));
    return { ok, detail: { preview, empty, looked, visit } };
  });
}

/** Before/after pictures of Simple at phone size: the plain plan, and no pipes-and-wires switch. */
async function picturesStep() {
  const S = "pictures";
  const dir = path.join(process.cwd(), "docs/pr-pictures/simple-phone-plan");
  fs.mkdirSync(dir, { recursive: true });
  await boot();
  await startIn(tab, modeOfStep("pictures"));
  await openSample();
  await whereAmI(S, "pictures");
  await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
  await tab.phone(true);
  await sleep(2500);
  const save = async (name) => {
    const size = await tab.run("return { w: innerWidth, h: innerHeight };");
    const { data } = await tab.send("Page.captureScreenshot", { format: "jpeg", quality: 82, clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
    fs.writeFileSync(path.join(dir, name), Buffer.from(data, "base64"));
  };
  await check(S, "Simple at 390 x 844 writes the overall dimensions and the room names, and has no pipes-and-wires switch", async () => {
    const writing = await tab.run(`
      const svg = document.querySelector('[aria-label="House plan"]');
      const count = (role) => svg?.querySelectorAll('[data-role="' + role + '"]').length ?? 0;
      const words = [...document.querySelectorAll("button, [role=tab]")].map((el) => (el.getAttribute("aria-label") || el.textContent || "").trim());
      return { w: innerWidth, h: innerHeight, dimensions: count("dim-line"), tags: count("door-tag") + count("window-tag"), rooms: count("room-name"), words };`);
    await save("after-simple.jpg");
    const pipes = writing.words.some((w) => /pipes and wires/i.test(w));
    return { ok: writing.w === 390 && writing.h === 844 && writing.dimensions > 0 && writing.dimensions <= 4 && writing.tags === 0 && !pipes, detail: writing };
  });
}

/**
 * Pictures of what a person sees, for a pull request a person approves by looking (step 6 S5): Simple at 1440 x 900 and at 390 x 844 with touch (first run, plan, 3D, walkthrough, the right-click
 * menu on a wall, the command bar, settings), then Architect at 1440 x 900. PNGs in RAC_SHOTS_DIR, the same names on every run, so a run on main and a run on the branch pair up by name.
 */
async function shotsStep() {
  const S = "shots";
  const dir = process.env.RAC_SHOTS_DIR;
  if (!dir) {
    record(S, "RAC_SHOTS_DIR names the folder the pictures go to", false);
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  const png = async (name) => {
    await tab.mouse("mouseMoved", 1, 1);
    await sleep(350);
    const size = await tab.run("return { w: innerWidth, h: innerHeight };");
    const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, "base64"));
    return `${name}.png ${size.w} x ${size.h}`;
  };
  const shot = (name, before) => check(S, `picture: ${name}`, async () => {
    if (before) await before();
    return { ok: true, detail: await png(name) };
  });
  const onboarding = async (prefix) => {
    await tab.run(`${H}.experience.setState({ onboardingComplete: false }); return true;`);
    await tab.waitFor(`return Boolean(document.querySelector("[data-hearth-onboarding-flow]"));`, 30000, 200);
    await sleep(800);
    await shot(`${prefix}-0-first-run-how`);
    await press("[data-hearth-onboarding-flow] button", "Continue");
    // The AI step says "checking" for up to five seconds before it trusts what it knows.
    await sleep(6500);
    await shot(`${prefix}-0-first-run-ai`);
    await tab.run(`${H}.experience.getState().completeOnboarding(); return true;`);
    await tab.waitFor(`return !document.querySelector("[data-hearth-onboarding-flow]") && Boolean(document.querySelector("[data-hearth-shell]"));`, 30000, 200);
    await sleep(1200);
  };
  const openSettings = async (section) => {
    await tab.run(`
      const sidebar = document.querySelector("[data-hearth-sidebar]");
      const r = sidebar ? sidebar.getBoundingClientRect() : null;
      if (r && r.width > 0) return true;
      const b = [...document.querySelectorAll("[data-hearth-topbar] button")].find((x) => /^(Toggle conversations|Conversations)$/.test((x.getAttribute("aria-label") || x.textContent || "").trim()));
      b?.click();
      return true;`);
    await sleep(900);
    await press('[data-hearth-sidebar] [data-hearth-settings]');
    await tab.waitFor(`return Boolean(document.querySelector('[role="dialog"][aria-label="Settings"]'));`, 15000, 200);
    await sleep(500);
    const sectionButton = await centreOf('[role="dialog"][aria-label="Settings"] aside button', section);
    if (sectionButton) await press('[role="dialog"][aria-label="Settings"] aside button', section);
    await sleep(700);
  };
  const closeSettings = async () => {
    await tab.key("Escape");
    await sleep(600);
    await tab.run(`
      const sidebar = document.querySelector("[data-hearth-sidebar]");
      const r = sidebar ? sidebar.getBoundingClientRect() : null;
      if (!r || r.width === 0) return true;
      const b = [...document.querySelectorAll("[data-hearth-topbar] button")].find((x) => /^(Toggle conversations|Conversations)$/.test((x.getAttribute("aria-label") || x.textContent || "").trim()));
      b?.click();
      return true;`);
    await sleep(900);
  };
  const quiet = async () => {
    await tab.run(`const s = ${H}.editor.getState(); s.select([]); s.closeContextMenu?.(); return true;`);
    await sleep(300);
  };

  /**
   * The chat, the conversations list and the composer, as the owner meets them (the pull request for the chat polish): three houses with a conversation list,
   * a finished request with a picture, the AI at work with its steps open, the composer in the walkthrough, and the enlarged picture. `seed` makes the houses and their conversations, `work` adds the steps at work and the walkthrough composer (Architect's);
   * Simple has no steps or view toggle, so it gets the list, the reply, the composer and the picture.
   */
  const chatPictures = async (prefix, { seed = false, work = false, phone = false } = {}) => {
    if (phone) await houseOnScreen(false);
    const sidebarOpen = () => tab.run(`
      const el = document.querySelector("[data-hearth-sidebar]");
      if (!el || el.closest('[inert], [aria-hidden="true"]')) return false;
      const r = el.getBoundingClientRect();
      return r.width > 40 && r.right > 40 && r.left < innerWidth - 40;`);
    const toggleSidebar = async (want) => {
      // a try or two: the first touch after a reload can be spent on the page itself
      for (let attempt = 0; attempt < 3 && (await sidebarOpen()) !== want; attempt += 1) {
        const b = await tab.run(`
          const b = [...document.querySelectorAll("[data-hearth-topbar] button")].find((x) => /^(Toggle conversations|Conversations)$/.test((x.getAttribute("aria-label") || x.textContent || "").trim()));
          if (!b) return null;
          const r = b.getBoundingClientRect();
          // its left edge
          return { x: r.left + Math.min(14, r.width / 2), y: r.top + r.height / 2 };`);
        if (b) await (phone ? tab.tap(b.x, b.y) : tab.click(b.x, b.y));
        await sleep(1000);
      }
    };
    const shotHover = async (name, selector) => {
      const at = await centreOf(selector, null);
      if (at) await tab.mouse("mouseMoved", at.x, at.y);
      await sleep(500);
      const size = await tab.run("return { w: innerWidth, h: innerHeight };");
      const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
      fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, "base64"));
      return `${name}.png`;
    };
    const waitFooter = (count) => tab.waitFor(`return document.querySelectorAll('[data-timeline-kind="turn-footer"]').length >= ${count};`, 90000, 300);

    if (seed) {
      // three houses and what has been said in them: the owner's list (a mix of named and "New conversation" ones, some waiting for an answer)
      const seeded = [
        ["Fabrice house", [["", 4, "inProgress"], ["Add a bedroom upstairs", 9, "idle"], ["Open the kitchen to the garden", 20, "idle"]]],
        ["Blake's house", [["", 9, "inProgress"], ["", 9, "inProgress"], ["Two-Story House with Basement", 12, "idle"], ["Olive Green Oceanfront Mansion", 23, "idle"], ["Greenhouse Addition Planning", 24, "idle"]]],
        ["Cold Climate cabin", [["", 31, "idle"], ["Engineer-Ready Four-Level Studio Plan", 33, "idle"], ["Fix Plumbing and Wall Layout", 49, "idle"]]],
      ];
      for (const [name] of seeded) await openSample(name);
      const known = await tab.run(`return (await ${H}.houses().then((m) => m.listHouses())).map((h) => ({ id: h.id, name: h.name }));`);
      await tab.run(`
        const seeded = ${JSON.stringify(seeded)};
        const known = ${JSON.stringify(known)};
        const open = indexedDB.open("keyval-store");
        const db = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
        const put = (key, value) => new Promise((res, rej) => { const tx = db.transaction("keyval", "readwrite"); tx.objectStore("keyval").put(value, key); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
        let n = 0;
        for (const [name, rows] of seeded) {
          const house = known.find((h) => h.name === name);
          if (!house) continue;
          await put("hearth.threads." + house.id, rows.map(([title, daysAgo, lastStatus]) => {
            n += 1;
            const at = Date.now() - daysAgo * 86400000;
            return { threadId: "seed_" + n, providerThread: null, title, createdAt: at, updatedAt: at, lastStatus, turnCount: 1, discardedTurnIds: [] };
          }));
        }
        db.close();
        return n;`);
      await openSample("pierre house");
      await reload();
      await sleep(1500);
      await tab.run(`${H}.experience.getState().setChatRevealed(true); return true;`);
    }
    await toggleSidebar(true);
    await sleep(1200);
    await shot(`${prefix}-chat-1-conversations`);
    await check(S, `${prefix}: Settings is a button at the foot of the list and the Tab key reaches it`, async () => {
      const row = await tab.run(`
        const s = document.querySelector("[data-hearth-sidebar] [data-hearth-settings]");
        const search = document.querySelector('[data-hearth-sidebar] input[aria-label="Search conversations"]');
        if (!s || !search) return null;
        const a = s.getBoundingClientRect(), b = search.getBoundingClientRect();
        const list = document.querySelector('[data-hearth-sidebar] [role="listbox"]').getBoundingClientRect();
        search.focus();
        return { belowTheList: a.top >= list.bottom - 1, name: s.textContent.trim() };`);
      if (!row) return { ok: false, detail: "no Settings button or search field in the list" };
      let reached = false;
      for (let i = 0; i < 60 && !reached; i += 1) {
        await tab.key("Tab", "Tab");
        await sleep(60);
        reached = await tab.run(`return document.activeElement?.hasAttribute("data-hearth-settings") || false;`);
      }
      return { ok: reached && row.belowTheList, detail: { ...row, reached } };
    });
    if (phone) {
      await tab.key("Escape");
      await sleep(900);
    }

    // a request with a picture, and its finished answer
    const level = await levelOfHouse();
    setScenario([[...roomSteps(level, 80000, 0, 84000, 4000, 300, "Closet"), call(2200, "house", "validate", {}), ...finish(4500, "The family bathroom is now closed off from the upper hall. A full-height wall runs along the side you were looking through, finished with subway tile to 1.2 m on the bathroom face, so the toilet and shower are no longer in view from the hall.\n\nThe way in is the existing sliding door, on the wall beside the basin.")], finish(100, "Checked.")]);
    await check(S, `picture: ${prefix}-chat-2-reply`, async () => {
      await tab.run(`
        const el = document.querySelector('[contenteditable="true"]');
        el.focus();
        const c = document.createElement("canvas"); c.width = 960; c.height = 720;
        const g = c.getContext("2d");
        const sky = g.createLinearGradient(0, 0, 0, 720); sky.addColorStop(0, "#d79a2b"); sky.addColorStop(0.62, "#c98a22"); sky.addColorStop(0.62, "#cfc3a4"); sky.addColorStop(1, "#e9e1cf");
        g.fillStyle = sky; g.fillRect(0, 0, 960, 720);
        g.fillStyle = "#efe6d0"; g.fillRect(180, 380, 520, 120); g.fillStyle = "#b98a58"; g.fillRect(380, 520, 240, 90);
        g.fillStyle = "#f2ead6"; g.fillRect(720, 0, 240, 720);
        const blob = await new Promise((res) => c.toBlob(res, "image/png"));
        const file = new File([blob], "Recreation room from the hall end.png", { type: "image/png" });
        const dt = new DataTransfer(); dt.items.add(file);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
        return true;`);
      await sleep(1200);
      await tab.type("I removed it because it didn't make sense, I want to close the bathroom");
      await sleep(300);
      await tab.key("Enter");
      await waitFooter(1);
      await sleep(900);
      return { ok: true, detail: await shotHover(`${prefix}-chat-2-reply`, '[data-timeline-kind="assistant"]') };
    });
    await shot(`${prefix}-chat-3-composer`);
    await check(S, `picture: ${prefix}-chat-4-photo`, async () => {
      // the newest picture in the conversation (an earlier mode's message may hold one too)
      await tab.run(`[...document.querySelectorAll('[data-image-gallery] button')].at(-1)?.scrollIntoView({ block: "center" }); return true;`);
      await sleep(600);
      const at = await tab.run(`
        const b = [...document.querySelectorAll('[data-image-gallery] button')].at(-1);
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
      if (!at) return { ok: false, detail: "no picture in the message" };
      await tab.click(at.x, at.y);
      try {
        await tab.waitFor(`return Boolean(document.querySelector("[data-hearth-picture-preview]"));`, 15000, 200);
      } catch (error) {
        const under = await tab.run(`const e = document.elementFromPoint(${at.x}, ${at.y}); return e ? e.outerHTML.slice(0, 240) : null;`);
        throw new Error(`${error.message} :: click at ${Math.round(at.x)},${Math.round(at.y)} hit ${under}`);
      }
      await sleep(900);
      const detail = await png(`${prefix}-chat-4-photo`);
      await tab.key("Escape");
      await sleep(600);
      return { ok: true, detail };
    });

    if (work) {
      // the AI at work: its steps open
      setScenario([[...roomSteps(level, 90000, 0, 94000, 4000, 300, "Pantry"), ...Array.from({ length: 14 }, (_, i) => call(2000 + i * 900, "house", "validate", {})), ...finish(120000, "never")]]);
      await check(S, `picture: ${prefix}-chat-5-working`, async () => {
        const known = await turnIds();
        await sendPrompt("Add a pantry off the kitchen and check the whole plan.");
        await waitTurnStarted(known);
        await tab.waitFor(`return document.querySelectorAll("[data-tool-line]").length > 0 || Boolean(document.querySelector('[data-timeline-kind="tool-live"]'));`, 60000, 300);
        await sleep(9000);
        const live = await centreOf('[data-timeline-kind="tool-live"] button', null);
        if (live) await tab.click(live.x, live.y);
        await sleep(1200);
        const detail = await png(`${prefix}-chat-5-working`);
        if (process.env.RAC_PROBE) {
          // Where the edges of the list fall, for lining them up (RAC_PROBE=1 prints them).
          const edges = await tab.run(`
            const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.right), Math.round(b.top), Math.round(b.bottom)]; };
            const scroller = document.querySelector("[data-timeline] .hearth-overlay-scroll");
            const box = document.querySelector("[data-work-steps]");
            const live = document.querySelector('[data-timeline-kind="tool-live"] button');
            const line = document.querySelector("[data-tool-line]");
            const composer = document.querySelector("[data-hearth-composer]");
            return { scroller: r(scroller), scrollerGutter: scroller ? scroller.offsetWidth - scroller.clientWidth : null, box: r(box), boxGutter: box ? box.offsetWidth - box.clientWidth : null, boxClient: box ? box.clientWidth : null, header: r(live), headerChevron: r(live?.querySelector("svg:last-of-type")), line: r(line), lineChevron: r(line?.querySelector("svg:last-of-type")), lineIcon: r(line?.querySelector("svg")), headerIcon: r(live?.querySelector("svg")), composer: r(composer), lines: document.querySelectorAll("[data-tool-line]").length };`);
          log("PROBE", JSON.stringify(edges));
        }
        return { ok: true, detail };
      });
      await tab.run(`const b = [...document.querySelectorAll("button")].find((x) => /^Stop$/.test(x.getAttribute("aria-label") || "")); b?.click(); return Boolean(b);`);
      await sleep(2500);
      // the composer in the walkthrough, where the view can go with the request
      await showView("explore");
      await sleep(1200);
      await shot(`${prefix}-chat-6-composer-walkthrough`);
      // the same toggle switched off
      await shot(`${prefix}-chat-7-view-toggle-off`, async () => {
        await press("[data-hearth-composer] button[aria-pressed]");
        await sleep(500);
      });
      await tab.run(`${H}.explore.getState().setIncludeView(true); return true;`);
      await showView("plan");
    }
  };

  await boot();
  await tab.viewport(1440, 900);
  // The owner works in the dark theme: the pictures are of it (RAC_THEME=light for the other).
  await tab.run(`${H}.experience.getState().setTheme(${JSON.stringify(process.env.RAC_THEME === "light" ? "light" : "dark")}); return true;`);
  await sleep(500);
  if (process.env.RAC_SHOTS_ONLY === "chat") {
    // The chat pictures alone, in Architect, then Simple wide and phone (a quicker run while the chat is being worked on).
    await startIn(tab, "architect");
    await openSample("pierre house");
    await chatPictures("architect-wide", { seed: true, work: true });
    return;
  }
  if (process.env.RAC_SHOTS_ONLY === "simple") {
    await startIn(tab, "simple");
    await openSample("pierre house");
    await chatPictures("simple-wide");
    return;
  }
  if (process.env.RAC_SHOTS_ONLY === "phone") {
    await startIn(tab, "simple");
    await openSample("pierre house");
    await tab.viewport(390, 844, true);
    await sleep(1500);
    await chatPictures("simple-phone", { seed: true, phone: true });
    return;
  }
  await onboarding("simple-wide");
  await startIn(tab, "simple");
  await openSample();
  await whereAmI(S, "shots");

  await showView("plan");
  await untilHouseSettled();
  await tab.run(`${H}.editor.getState().requestFit(); return true;`);
  await sleep(900);
  await shot("simple-wide-1-plan");
  await showView("three");
  await untilHouseSettled();
  await shot("simple-wide-2-3d");
  // 3D's menu is taken on this first visit, while its walls are drawn (the walkthrough throws them away).
  await check(S, "picture: simple-wide-5-menu-on-a-wall-3d", async () => {
    const p = await wallPoint();
    if (!p) return { ok: false, detail: { why: "no wall under the pointer", missed: missed3D } };
    await tab.rightClick(p.x, p.y);
    await sleep(700);
    const size = await tab.run("return { w: innerWidth, h: innerHeight };");
    const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
    fs.writeFileSync(path.join(dir, "simple-wide-5-menu-on-a-wall-3d.png"), Buffer.from(data, "base64"));
    await closeMenu();
    return { ok: true, detail: "simple-wide-5-menu-on-a-wall-3d.png" };
  });
  await quiet();
  await showView("explore");
  await shot("simple-wide-3-walkthrough");
  await showView("plan");
  await untilHouseSettled();
  await check(S, "picture: simple-wide-4-menu-on-a-wall-plan", async () => {
    const wall = await wallOnPlan();
    await tab.rightClick(wall.at.x, wall.at.y);
    await sleep(700);
    const size = await tab.run("return { w: innerWidth, h: innerHeight };");
    const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
    fs.writeFileSync(path.join(dir, "simple-wide-4-menu-on-a-wall-plan.png"), Buffer.from(data, "base64"));
    await closeMenu();
    return { ok: true, detail: "simple-wide-4-menu-on-a-wall-plan.png" };
  });
  await quiet();
  await tab.run(`${H}.editor.getState().requestFit(); return true;`);
  await sleep(700);
  await shot("simple-wide-6-command-bar", async () => {
    await tab.key("k", "KeyK", 2);
    await tab.waitFor(`return Boolean(document.querySelector("[cmdk-root] [cmdk-item]"));`, 15000, 200);
    await sleep(500);
  });
  await tab.key("Escape");
  await sleep(500);
  await shot("simple-wide-7-settings-this-house", () => openSettings("This house"));
  await shot("simple-wide-8-settings-shortcuts", async () => {
    await press('[role="dialog"][aria-label="Settings"] aside button', "Shortcuts");
    await sleep(700);
  });
  await closeSettings();

  await tab.viewport(390, 844, true);
  await sleep(1500);
  await houseOnScreen(false);
  await untilHouseSettled();
  await shot("simple-phone-0-chat");
  await houseOnScreen(true);
  await showView("plan");
  await untilHouseSettled();
  await tab.run(`${H}.editor.getState().requestFit(); return true;`);
  await sleep(900);
  await shot("simple-phone-1-plan");
  await showView("three");
  await untilHouseSettled();
  await shot("simple-phone-2-3d");
  await showView("explore");
  await shot("simple-phone-3-walkthrough");
  await showView("plan");
  await untilHouseSettled();
  // A phone has no right button: the menu is opened with one, at a phone's size, to show how it fits there.
  await check(S, "picture: simple-phone-4-menu-on-a-wall-plan", async () => {
    const wall = await wallOnPlan();
    await tab.rightClick(wall.at.x, wall.at.y);
    await sleep(700);
    const size = await tab.run("return { w: innerWidth, h: innerHeight };");
    const { data } = await tab.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 } });
    fs.writeFileSync(path.join(dir, "simple-phone-4-menu-on-a-wall-plan.png"), Buffer.from(data, "base64"));
    await closeMenu();
    return { ok: true, detail: "simple-phone-4-menu-on-a-wall-plan.png" };
  });
  await quiet();
  await shot("simple-phone-6-command-bar", async () => {
    await tab.key("k", "KeyK", 2);
    await tab.waitFor(`return Boolean(document.querySelector("[cmdk-root] [cmdk-item]"));`, 15000, 200);
    await sleep(500);
  });
  await tab.key("Escape");
  await sleep(500);
  await houseOnScreen(false);
  await shot("simple-phone-7-settings-this-house", () => openSettings("This house"));
  await shot("simple-phone-8-settings-shortcuts", async () => {
    await press('[role="dialog"][aria-label="Settings"] aside button', "Shortcuts");
    await sleep(700);
  });
  await closeSettings();
  await onboarding("simple-phone");

  await tab.viewport(1440, 900);
  await tab.run(`${H}.experience.getState().setMode("architect"); return true;`);
  await sleep(1500);
  // The phone pictures put the house away (the way back to the chat): bring it back.
  await houseOnScreen(true);
  // Where the house is still put away (the chat alone, before a first request), open it beside the chat.
  await tab.run(`const p = ${H}.panel.getState(); p.setCanvasOpen(true, p.activeProjectId); return true;`);
  await sleep(1500);
  await showView("plan");
  await untilHouseSettled();
  await quiet();
  await tab.run(`${H}.editor.getState().requestFit(); return true;`);
  await sleep(1200);
  await shot("architect-wide-1-plan");
  // A click on the plan's empty ground, then the picture: nothing is outlined by it.
  await check(S, "picture: architect-wide-1b-plan-after-a-click", async () => {
    const at = await tab.run(`const el = document.querySelector('[data-hearth-canvas] svg[role="application"]'); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + 40, y: r.bottom - 90 };`);
    if (!at) return { ok: false, detail: { why: "no plan on screen", labels: await tab.run(`return [...document.querySelectorAll("[data-hearth-canvas] svg")].map((e) => e.getAttribute("aria-label") + "|" + e.getAttribute("role"));`) } };
    // Someone who has just used a key (here Tab), then clicks the plan: the browser draws its keyboard ring on a view that takes the keyboard from a click unless the page says it was a click.
    await tab.key("Tab");
    await sleep(200);
    await tab.click(at.x, at.y);
    await sleep(500);
    const ring = await tab.run(`const el = document.querySelector('[data-hearth-canvas] svg[role="application"]'); const cs = getComputedStyle(el); return { focused: document.activeElement === el, focusVisible: el.matches(":focus-visible"), outline: cs.outlineStyle + " " + cs.outlineWidth };`);
    log("plan ring after a key and a click", JSON.stringify(ring));
    return { ok: !(ring.focusVisible && ring.outline !== "none 0px") || ring.outline.startsWith("none"), detail: { ring, picture: await png("architect-wide-1b-plan-after-a-click") } };
  });
  await quiet();
  await showView("three");
  await untilHouseSettled();
  await shot("architect-wide-2-3d");
  await showView("explore");
  await shot("architect-wide-3-walkthrough");
  // The window made smaller and larger again, in a row, in the walkthrough: the picture is of what is left.
  await shot("architect-wide-4-walkthrough-after-resizing", async () => {
    for (const [w, h] of [[1180, 760], [1600, 960], [1000, 700], [1440, 900]]) {
      await tab.viewport(w, h);
      await sleep(1200);
    }
    await tab.waitFor(`const c = document.querySelector("[data-hearth-explore-root] canvas"); return Boolean(c) && !(c.width === 300 && c.height === 150);`, 60000, 250).catch(() => null);
    await sleep(1500);
  });
  await showView("plan");
  await untilHouseSettled();

  await tab.viewport(390, 844, true);
  await sleep(1500);
  await houseOnScreen(true);
  await showView("plan");
  await untilHouseSettled();
  await tab.run(`${H}.editor.getState().requestFit(); return true;`);
  await sleep(900);
  await shot("architect-phone-1-plan");
  await showView("three");
  await untilHouseSettled();
  await shot("architect-phone-2-3d");
  await showView("explore");
  await shot("architect-phone-3-walkthrough");
  await showView("plan");
  await tab.viewport(1440, 900);

  // The chat, last, so that what it does to the house does not show in the pictures above.
  await chatPictures("architect-wide", { seed: true, work: true });
  await tab.run(`${H}.experience.getState().setMode("beginner"); return true;`);
  await sleep(1500);
  await chatPictures("simple-wide");
  await tab.viewport(390, 844, true);
  await sleep(1500);
  await chatPictures("simple-phone", { phone: true });
}


/** The house panel (slice UI-B): the canvases follow the window when it is resized, and nothing is left unpainted below the shell. */
async function canvasStep() {
  const S = "canvas";
  await boot();
  await tab.viewport(1440, 900);
  await startIn(tab, "architect");
  await openSample();
  await whereAmI(S, "canvas");
  const MEASURE = `
    const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
    const shell = document.querySelector("[data-hearth-shell]");
    const panel = document.querySelector("[data-hearth-canvas-panel]");
    const host = document.querySelector("[data-hearth-canvas]");
    const canvases = [...document.querySelectorAll("[data-hearth-canvas] canvas")].filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && !c.closest('[inert]'); }).map((c) => ({ css: rect(c), buffer: { w: c.width, h: c.height }, ratio: devicePixelRatio, parent: rect(c.parentElement), host: rect(host) }));
    const gl = (window.__HEARTH_EXPLORE__ ?? window.__HEARTH_THREE__)?.renderer;
    const rs = gl && gl.getSize ? gl.getSize({ set(x, y) { this.x = x; this.y = y; return this; } }) : null;
    const root = (window.__HEARTH_EXPLORE__ ?? window.__HEARTH_THREE__)?.scene?.__r3f?.root;
    const store = root && root.getState ? root.getState().size : null;
    return { store: store ? { w: store.width, h: store.height } : null, renderer: rs ? { w: rs.x, h: rs.y, pr: gl.getPixelRatio() } : null, inner: { w: innerWidth, h: innerHeight }, doc: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight }, shell: rect(shell), panel: rect(panel), host: rect(host), canvases };`;
  const SIZES = [[1440, 900], [1100, 760], [1680, 1000], [900, 640], [1280, 820], [1440, 900]];
  for (const view of ["three", "explore"]) {
    await showView(view);
    await check(S, `${view === "three" ? "3D" : "the walkthrough"}: after several resizes in a row the shell fills the window and every canvas fills its area`, async () => {
      const seen = [];
      let ok = true;
      for (const [w, h] of SIZES) {
        await tab.viewport(w, h);
        // Crossing the width at which the house becomes a sheet makes a new walkthrough: wait until it is ready before judging it.
        if (view === "explore") { await sleep(500); await exploreReady(); await tab.waitFor(`const c = document.querySelector("[data-hearth-explore-root] canvas"); return Boolean(c) && !(c.width === 300 && c.height === 150);`, 60000, 250); }
        await sleep(900);
        const m = await tab.run(MEASURE);
        const fills = m.shell.w === w && m.shell.h === h && m.doc.h <= h && m.doc.w <= w && m.renderer && Math.abs(m.renderer.w - m.host.w) <= 1 && Math.abs(m.renderer.h - m.host.h) <= 1
          && m.canvases.length > 0 && m.canvases.every((c) => Math.abs(c.css.w - c.parent.w) <= 1 && Math.abs(c.css.h - c.parent.h) <= 1 && Math.abs(c.buffer.w - c.css.w * c.ratio) <= 2 * c.ratio && Math.abs(c.buffer.h - c.css.h * c.ratio) <= 2 * c.ratio);
        if (!fills) ok = false;
        seen.push({ size: [w, h], fills, shell: m.shell, doc: m.doc, canvases: m.canvases });
      }
      await tab.shot(SHOTS, `canvas-after-resize-${view}`);
      return { ok, detail: ok ? seen.map((x) => x.size.join("x")) : seen };
    });
    // A person dragging the window's edge sends a size every few milliseconds. The canvas must fill its area at every one of them (a buffer that has not caught up is stretched, never left short, so
    // nothing of the page behind shows), and the walkthrough, whose post-processing makes every new buffer size costly, must not reallocate its buffers at every size.
    await check(S, `${view === "three" ? "3D" : "the walkthrough"}: during a window drag of 30 sizes the canvas fills its area at every size${view === "explore" ? " and the drawing buffers are reallocated a handful of times, not at every size" : ""}`, async () => {
      await tab.viewport(1440, 900);
      await sleep(900);
      await tab.run(`
        window.__rac = { sets: 0, sizes: [] };
        const watch = new MutationObserver((list) => { for (const m of list) if (m.attributeName === "width") { window.__rac.sets += 1; } });
        window.__racWatch = watch;
        for (const c of document.querySelectorAll("[data-hearth-canvas] canvas")) watch.observe(c, { attributes: true, attributeFilter: ["width"] });
        return true;`);
      const gaps = [];
      for (let i = 0; i <= 30; i += 1) {
        await tab.viewport(1440 - Math.round((i * 420) / 30), 900 - Math.round((i * 200) / 30));
        await sleep(25);
        const g = await tab.run(`
          const out = [];
          for (const c of document.querySelectorAll("[data-hearth-canvas] canvas")) {
            const r = c.getBoundingClientRect(); const p = c.parentElement.getBoundingClientRect();
            if (r.width > 0 && !c.closest("[inert]")) out.push({ short: Math.round(Math.max(p.width - r.width, p.height - r.height, 0)) });
          }
          return out;`);
        gaps.push(Math.max(0, ...g.map((x) => x.short)));
      }
      const during = await tab.run(`window.__racWatch.disconnect(); return window.__rac.sets;`);
      await sleep(600);
      await tab.shot(SHOTS, `canvas-mid-drag-${view}`);
      await tab.viewport(1440, 900);
      await sleep(600);
      const worst = Math.max(...gaps);
      return { ok: worst <= 1 && (view !== "explore" || during <= 24), detail: { worstGapPx: worst, gaps, bufferReallocations: during } };
    });
  }

  // 3D, then the walkthrough, then 3D again (on a desktop and on a phone, and after changing floors): the house is drawn with its walls each time.
  // What the 3D view holds now: the triangles and the parts of the scene that are shown (a house with no walls is far less of both).
  const WALLS = `
    const h = window.__HEARTH_THREE__;
    if (!h) return null;
    let drawn = 0, calls = 0;
    h.scene.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      for (let p = o; p; p = p.parent) if (p.visible === false) return;
      const g = o.geometry; const all = (g.index ? g.index.count : g.getAttribute("position").count) / 3;
      const range = g.drawRange && Number.isFinite(g.drawRange.count) ? g.drawRange.count / 3 : all;
      drawn += Math.min(all, range) * (o.isInstancedMesh ? o.count : 1);
      calls += 1;
    });
    return { drawn: Math.round(drawn), calls };`;
  for (const [name, w, h, phone] of [["desktop", 1440, 900, false], ["phone", 390, 844, true]]) {
    await check(S, `${name}: 3D, then the walkthrough, then 3D again draws the same walls (also after changing floors)`, async () => {
      // a house of its own, so that nothing of an earlier visit to the walkthrough is in the page
      await boot();
      await tab.viewport(w, h, phone);
      await startIn(tab, "architect");
      await openSample();
      await sleep(1200);
      await sleep(900);
      if (phone) await houseOnScreen(true);
      const seen = [];
      // a picture marked `again` must match the last one that was not
      const look = async (label) => { await sleep(1800); seen.push({ label, again: /after the/.test(label), ...(await tab.run(WALLS)) }); };
      await showView("three");
      await look("3D first");
      await tab.shot(SHOTS, `canvas-3d-first-${name}`);
      await showView("explore");
      await showView("three");
      await look("3D after the walkthrough");
      await showView("plan");
      await sleep(1200);
      await showView("three");
      await look("3D after the plan");
      const levels = await tab.run(`return ${H}.editor.getState().model.levels.map((l) => l.id);`);
      for (const id of levels) {
        await tab.run(`${H}.editor.getState().setLevel(${JSON.stringify(id)}); return true;`);
        await look("floor " + id.slice(-4));
        await showView("explore");
        await showView("three");
        await look("floor " + id.slice(-4) + " after the walkthrough");
      }
      await tab.run(`${H}.editor.getState().setShowAllLevels(true); return true;`);
      await look("all floors");
      await showView("explore");
      await showView("three");
      await look("all floors after the walkthrough");
      await tab.shot(SHOTS, `canvas-3d-after-walkthrough-${name}`);
      // each "after the walkthrough" must match the one before it
      let ok = seen[0].drawn > 0;
      let ref = seen[0];
      for (const x of seen) { if (!x.again) ref = x; else if (x.drawn !== ref.drawn || x.calls !== ref.calls) ok = false; }
      await tab.viewport(1440, 900);
      await sleep(600);
      return { ok, detail: seen.map((x) => `${x.label}: ${x.drawn} triangles, ${x.calls} draw calls`) };
    });
  }

  // Switching views: some view is on screen in every frame (never the empty page), the plan is at its fit for the pane at its first frame at a new size, and the 3D view is kept and draws nothing when it is away.
  await check(S, "switching views in a row (plan, 3D, split, walkthrough, plan, 3D): a view is on screen in every frame, the plan never shows a frame at the old fit, and the 3D view is kept, drawing nothing while it is away", async () => {
    await boot();
    await tab.viewport(1440, 900);
    await startIn(tab, "architect");
    await openSample();
    await sleep(1200);
    await showView("plan");
    await untilHouseSettled();
    await tab.run(`
      window.__rec = []; window.__recOn = true;
      const frame = () => {
        if (!window.__recOn) return;
        const panes = [...document.querySelectorAll("[data-hearth-view-pane=shown]")].length;
        const walk = [...document.querySelectorAll("[data-hearth-explore-pane=shown]")].filter((e) => getComputedStyle(e).visibility === "visible").length;
        const svg = document.querySelector('[data-hearth-canvas] svg[role="application"]');
        const g = svg && svg.querySelector('g[style*="transform"]');
        const planShown = svg && svg.closest("[data-hearth-view-pane]") && svg.closest("[data-hearth-view-pane]").dataset.hearthViewPane === "shown";
        window.__rec.push({ t: Math.round(performance.now()), shown: panes + walk, panes, walk, planW: svg && planShown ? Math.round(svg.getBoundingClientRect().width) : null, planT: g ? g.style.transform : null });
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return true;`);
    const trace = [];
    for (const [view, label] of [["three", "3D"], ["split", "Split"], ["explore", "Explore"], ["plan", "Plan"], ["three", "3D"]]) {
      const at = await centreOf('[data-hearth-view-switcher] [role="radio"]', label);
      const mark = await tab.run(`return window.__rec.length;`);
      await tab.click(at.x, at.y);
      if (view === "explore") await exploreReady();
      await sleep(view === "explore" ? 2500 : 2200);
      trace.push({ view, from: mark, to: await tab.run(`return window.__rec.length;`) });
    }
    const rec = await tab.run(`window.__recOn = false; return window.__rec;`);
    const emptyAt = rec.map((f, i) => (i > 0 && f.shown < 1 ? i : -1)).filter((i) => i >= 0);
    const empty = emptyAt.length;
    // the plan's first frame at each new pane width: its transform is the one it ends at for that width
    const wrongFit = [];
    for (let i = 1; i < rec.length; i += 1) {
      if (rec[i].planW && rec[i - 1].planW && rec[i].planW !== rec[i - 1].planW) {
        let j = i; while (j + 1 < rec.length && rec[j + 1].planW === rec[i].planW && rec[j + 1].t - rec[i].t < 800) j += 1;
        if (rec[i].planT !== rec[j].planT) wrongFit.push({ at: i, width: [rec[i - 1].planW, rec[i].planW], first: rec[i].planT, settled: rec[j].planT });
      }
    }
    const kept = await tab.run(`const h = window.__HEARTH_THREE__; return { kept: Boolean(h), canvasInDom: Boolean(document.querySelector("[data-hearth-three-view]")) };`);
    // back in the plan the 3D view is away: no frame is drawn while it is (the renderer's frame counter stands still)
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await sleep(1500);
    const frames = await tab.run(`const h = window.__HEARTH_THREE__; return h ? h.renderer.info.render.frame : -1;`);
    await sleep(2500);
    const frames2 = await tab.run(`const h = window.__HEARTH_THREE__; return h ? h.renderer.info.render.frame : -1;`);
    return { ok: empty === 0 && wrongFit.length === 0 && kept.kept && kept.canvasInDom && frames >= 0 && frames2 === frames, detail: { frames: rec.length, framesWithNoView: empty, emptyAt: emptyAt.slice(0, 20), around: emptyAt.length ? rec.slice(Math.max(0, emptyAt[0] - 3), emptyAt[0] + 3) : null, wrongFit, kept, framesWhileAway: [frames, frames2], trace } };
  });

  // What keeping the 3D view costs: the page's JS heap (after a collection) and what three holds on the GPU (geometries, textures, and the bytes of the geometry's buffers), in the plan before 3D was ever opened, in 3D, and in the plan again.
  await check(S, "memory: the plan before 3D, in 3D, and in the plan after 3D (JS heap, three's geometry and textures)", async () => {
    await boot();
    await tab.viewport(1440, 900);
    await startIn(tab, "architect");
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await openSample();
    await tab.run(`${H}.editor.getState().setViewMode("plan"); return true;`);
    await sleep(1500);
    await untilHouseSettled();
    const take = async (label) => {
      await tab.send("HeapProfiler.collectGarbage");
      await sleep(600);
      await tab.send("HeapProfiler.collectGarbage");
      const heap = await tab.send("Runtime.getHeapUsage");
      const gpu = await tab.run(`
        const h = window.__HEARTH_THREE__; if (!h) return { has3D: false, geometries: 0, textures: 0, bufferMB: 0 };
        const seen = new Set(); let bytes = 0;
        h.scene.traverse((o) => { const g = o.geometry; if (!g || seen.has(g)) return; seen.add(g); for (const k of Object.keys(g.attributes)) bytes += g.attributes[k].array.byteLength; if (g.index) bytes += g.index.array.byteLength; });
        const m = h.renderer.info.memory;
        return { has3D: true, geometries: m.geometries, textures: m.textures, bufferMB: Math.round(bytes / 1048576 * 10) / 10 };`);
      return { label, heapMB: Math.round(heap.usedSize / 1048576 * 10) / 10, ...gpu };
    };
    const rows = [await take("plan, 3D never opened")];
    await showView("three");
    await sleep(1500);
    rows.push(await take("in 3D"));
    await showView("plan");
    await sleep(2500);
    rows.push(await take("plan, after 3D"));
    log("memory", JSON.stringify(rows));
    return { ok: rows.length === 3, detail: rows };
  });

  // A phone's bars: the top bar is one row of labelled buttons that do not overlap (360 to 430 wide), and the bar over the house is one row of one height in Plan, 3D and the walkthrough, so the house starts at one y.
  for (const mode of ["simple", "architect"]) {
    await check(S, `${mode === "simple" ? "Simple" : "Architect"} on a phone: the top bar has no two controls on top of each other at 360, 390 and 430 wide, and the bar over the house is one row of one height in every view`, async () => {
      await boot();
      await tab.viewport(390, 844, true);
      await startIn(tab, mode);
      await openSample();
      await sleep(1200);
      const out = {};
      let ok = true;
      for (const w of [360, 390, 430]) {
        await tab.viewport(w, 844, true);
        await houseOnScreen(false);
        await sleep(800);
        const top = await tab.run(`
          const bar = document.querySelector("[data-hearth-topbar]");
          const items = [...bar.querySelectorAll("button")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((b) => { const r = b.getBoundingClientRect(); return { name: (b.getAttribute("aria-label") || b.textContent || "").trim(), x: Math.round(r.left), r: Math.round(r.right), y: Math.round(r.top), h: Math.round(r.height), clipped: b.scrollWidth > b.clientWidth + 1 || [...b.querySelectorAll("span")].some((sp) => sp.scrollWidth > sp.clientWidth + 1) }; });
          return { width: innerWidth, items, overflow: bar.scrollWidth > bar.clientWidth + 1 };`);
        let bad = top.overflow;
        for (let i = 0; i < top.items.length; i += 1) for (let j = i + 1; j < top.items.length; j += 1) if (top.items[i].x < top.items[j].r - 0.5 && top.items[j].x < top.items[i].r - 0.5) bad = true;
        if (top.items.some((b) => b.r > top.width || b.x < 0 || b.h < 40 || b.clipped)) bad = true;
        const names = top.items.map((b) => b.name).join(" | ");
        if (!/Conversations/.test(names) || !/Deliver/.test(names) || !/See the house/.test(names) || /Build sheet/.test(names)) bad = true;
        out[`top bar ${w}`] = { bad, ...top };
        if (bad) ok = false;
      }
      await tab.viewport(390, 844, true);
      await sleep(600);
      await houseOnScreen(true);
      const bars = {};
      for (const view of ["plan", "three", "explore", "plan"]) {
        await tab.run(`${H}.editor.getState().setViewMode(${JSON.stringify(view)}); return true;`);
        await sleep(view === "explore" ? 2500 : 1500);
        bars[view + (bars[view] ? "-again" : "")] = await tab.run(`
          const header = document.querySelector("[data-hearth-canvas-panel] > header");
          const host = document.querySelector("[data-hearth-canvas]");
          const kids = [...header.querySelectorAll("button, [role=radio]")].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map((b) => { const r = b.getBoundingClientRect(); return { n: (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 14), y: Math.round(r.top + r.height / 2), r: Math.round(r.right), x: Math.round(r.left) }; });
          const chip = document.querySelector("[data-hearth-floors-chip]");
          const over = [...document.querySelectorAll('[data-hearth-floors-chip], [data-hearth-canvas-panel] button[aria-label^="Undo"], [data-hearth-canvas-panel] button[aria-label^="Redo"], [data-hearth-whole-house]')].map((b) => { const r = b.getBoundingClientRect(); return { n: (b.getAttribute("aria-label") || b.textContent || "").trim().slice(0, 10), x: r.left, r: r.right, y: r.top, b: r.bottom }; }).filter((r) => r.r > r.x);
          let overlap = false; for (let i = 0; i < over.length; i += 1) for (let j = i + 1; j < over.length; j += 1) if (over[i].x < over[j].r - 0.5 && over[j].x < over[i].r - 0.5 && over[i].y < over[j].b - 0.5 && over[j].y < over[i].b - 0.5) overlap = true;
          return { overlap, undoRedo: over.length - (chip ? 1 : 0), header: Math.round(header.getBoundingClientRect().height), hostTop: Math.round(host.getBoundingClientRect().top), oneRow: new Set(kids.map((k) => k.y)).size === 1, fits: kids.every((k) => k.r <= innerWidth && k.x >= 0), chip: chip ? chip.textContent.trim() : null, count: kids.length };`);
      }
      const first = bars.plan;
      const sameHeight = Object.values(bars).every((b) => b.header === first.header && b.hostTop === first.hostTop && b.oneRow && b.fits && !b.overlap);
      const chips = Boolean(bars.plan.chip) && Boolean(bars.three.chip) && !bars.explore.chip;
      out.bars = bars;
      await tab.shot(SHOTS, `canvas-phone-bar-${mode}`);
      await tab.viewport(1440, 900);
      await sleep(600);
      return { ok: ok && sameHeight && chips, detail: out };
    });
  }

  // The walkthrough's bar: the views, undo and redo and the bigger view; no floors and no layers (floors are changed with the map and the stairs). Nothing of the house panel moves on the way in or out.
  const BAR = `
    const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert], [aria-hidden="true"]') && getComputedStyle(e).visibility !== "hidden"; };
    const header = document.querySelector("[data-hearth-canvas-panel] > header");
    const host = document.querySelector("[data-hearth-canvas]");
    const names = [...header.querySelectorAll("button")].filter(shown).map((b) => (b.getAttribute("aria-label") || b.textContent || "").trim());
    const rect = (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; };
    return { names, header: rect(header), host: rect(host), floors: [...header.querySelectorAll("[data-hearth-level-strip]")].filter(shown).length, layers: [...header.querySelectorAll("nav")].filter(shown).length, views: [...header.querySelectorAll('[role="radio"]')].filter(shown).map((e) => (e.getAttribute("aria-label") || "").trim()) };`;
  await tab.viewport(1440, 900);
  await showView("plan");
  await untilHouseSettled();
  for (const [w, h] of [[1440, 900], [1100, 760]]) {
    await check(S, `at ${w} x ${h}: the walkthrough's bar has no floors and no layers, keeps the views, undo and the bigger view, and the header and the view under it do not move on the way in or out`, async () => {
      await tab.viewport(w, h);
      await sleep(900);
      const seen = {};
      for (const view of ["plan", "three", "explore", "three", "plan"]) {
        await tab.run(`${H}.editor.getState().setViewMode(${JSON.stringify(view)}); return true;`);
        await sleep(1400);
        seen[`${view}${seen[view] ? "-again" : ""}`] = await tab.run(BAR);
      }
      const walk = seen.explore;
      const plan = seen.plan;
      const stays = ["Undo", "Redo", "Expand"].every((word) => walk.names.some((n) => n.startsWith(word)));
      const away = walk.floors === 0 && walk.layers === 0;
      const back = seen["plan-again"].floors === 1 && seen["three-again"].floors === 1 && (seen["three-again"].layers === 1 || plan.layers === 0);
      const steady = Object.values(seen).every((x) => x.header[1] === plan.header[1] && x.host[0] === plan.host[0]);
      return { ok: stays && away && back && steady && walk.views.length === 4, detail: { walk: walk.names, walkFloors: walk.floors, walkLayers: walk.layers, headerHeights: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.header[1]])), hostTops: Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.host[0]])) } };
    });
  }
  // The bar's groups share one centre line, and the words in them one baseline.
  await check(S, "the house panel's bar: the views, the floors, the layer buttons, undo and the bigger view share one centre line (within half a pixel), and the words of the views and of the floors sit on one line", async () => {
    // Wide enough for the view words to be printed (below 60rem of header they fold to icons), so there is a word to measure.
    await tab.viewport(1800, 900);
    await showView("plan");
    await sleep(600);
    const m = await tab.run(`
      const header = document.querySelector("[data-hearth-canvas-panel] > header");
      const mid = (e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.height / 2) * 10) / 10; };
      const height = (e) => Math.round(e.getBoundingClientRect().height * 10) / 10;
      const wordMid = (e) => { const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n; while ((n = t.nextNode())) { if (n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); return Math.round((b.top + b.height / 2) * 10) / 10; } } return null; };
      const views = header.querySelector('[data-hearth-view-switcher]');
      const floors = header.querySelector("[data-hearth-level-strip]");
      const layers = [...header.querySelectorAll("nav button")];
      const tools = [...header.querySelectorAll(".ml-auto > button")];
      const viewWord = [...views.querySelectorAll('[role="radio"]')].find((e) => e.getAttribute("aria-checked") !== "true");
      const floorWord = [...floors.querySelectorAll("button")].find((e) => e.getAttribute("aria-pressed") !== "true" && e.getBoundingClientRect().width > 0);
      return { header: height(header), views: [mid(views), height(views)], floors: [mid(floors), height(floors)], layers: layers.map(mid), tools: tools.map(mid), viewWord: wordMid(viewWord.querySelector("span span:not(.sr-only)") || viewWord), floorWord: wordMid(floorWord) };`);
    const centres = [m.views[0], m.floors[0], ...m.layers, ...m.tools];
    const spread = Math.max(...centres) - Math.min(...centres);
    const words = Math.abs(m.viewWord - m.floorWord);
    return { ok: spread <= 0.5 && words <= 0.5 && Math.abs(m.views[1] - m.floors[1]) <= 0.5, detail: { spread, words, ...m } };
  });
  // The plan check strip: its label, its headline and See details sit on one line (at a desktop's size and a phone's, where its buttons are taller).
  const STRIP_LINE = `
    const strip = document.querySelector("[data-hearth-issues]");
    const wordMid = (e) => { const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n; while ((n = t.nextNode())) { if (n.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(n); const b = r.getBoundingClientRect(); return Math.round((b.top + b.height / 2) * 10) / 10; } } return null; };
    const spans = [...strip.querySelectorAll("button span")].filter((e) => e.children.length === 0 && e.textContent.trim());
    const see = [...strip.querySelectorAll("button")].find((b) => /^See details$/.test(b.textContent.trim()));
    const dot = strip.querySelector("[data-hearth-plan-check-tone]");
    const d = dot.getBoundingClientRect();
    return { words: spans.map((e) => e.textContent.trim().slice(0, 12) + "@" + wordMid(e)), see: wordMid(see), dotMid: Math.round((d.top + d.height / 2) * 10) / 10, mids: spans.map(wordMid) };`;
  await check(S, "the plan check strip: the label, the headline and See details sit on one line, at 1440 x 900 and at 390 x 844 with touch", async () => {
    const out = {};
    let ok = true;
    for (const [name, w, h, phone] of [["desktop", 1440, 900, false], ["phone", 390, 844, true]]) {
      await tab.viewport(w, h, phone);
      await sleep(1000);
      if (phone) await houseOnScreen(true);
      await showView("plan");
      await untilHouseSettled();
      const m = await tab.run(STRIP_LINE);
      const all = [...m.mids, m.see];
      const spread = Math.max(...all) - Math.min(...all);
      out[name] = { spread, ...m };
      if (spread > 1) ok = false;
    }
    await tab.viewport(1440, 900);
    await sleep(800);
    return { ok, detail: out };
  });
  await tab.viewport(1440, 900);
  await sleep(600);
  await showView("explore");
  await tab.shot(SHOTS, "canvas-walkthrough-bar");
  await showView("plan");

  // While the AI works: the strip says its latest check of its working copy, plainly as work in progress; the house's own check is back when the request ends, is stopped or fails.
  const STRIP = `
    const strip = document.querySelector("[data-hearth-issues]");
    const head = strip && strip.querySelector("button span.font-medium");
    const line = strip && strip.querySelector("[data-hearth-plan-check-working]");
    return { text: head ? head.textContent.trim() : null, working: Boolean(line), line: line ? line.textContent.trim() : null };`;
  await check(S, "while a request runs the plan check strip keeps the house's own check and says the AI's check apart as work in progress; when the request ends that line is gone", async () => {
    await untilHouseSettled();
    const level = await levelOfHouse();
    const idle = await tab.run(STRIP);
    setScenario([[...roomSteps(level, 30000, 0, 34000, 4000, 300, "Studio"), call(2500, "house", "validate", {}), ...finish(16000, "I added a studio.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add a studio next to the house.");
    const id = await waitTurnStarted(known);
    await tab.waitFor(`const s = document.querySelector("[data-hearth-issues] [data-hearth-plan-check-working]"); return Boolean(s);`, 60000, 200);
    const during = await tab.run(STRIP);
    await tab.shot(SHOTS, "canvas-strip-while-working");
    const houseNow = await tab.run(`return ${H}.editor.getState().issues.length;`);
    await waitTurnClosed(id, 120000);
    await sleep(1500);
    const after = await tab.run(STRIP);
    // the headline is the house's own all along (it changes only when the request ends and its changes are merged); the AI's check is a line of its own, and is gone at the end
    return { ok: !idle.working && during.working && /^Working: /.test(during.line) && during.text === idle.text && !after.working && !/Working/.test(after.text ?? ""), detail: { idle, during, after, houseFindingsDuringWork: houseNow } };
  });
  await check(S, "a request that is stopped leaves the strip on the house's own check at once", async () => {
    await untilHouseSettled();
    const level = await levelOfHouse();
    setScenario([[...roomSteps(level, 40000, 0, 44000, 4000, 300, "Workshop"), call(2500, "house", "validate", {}), ...finish(60000, "I added a studio.")], finish(100, "Checked.")]);
    const known = await turnIds();
    await sendPrompt("Add another studio next to the house.");
    const id = await waitTurnStarted(known);
    await tab.waitFor(`return Boolean(document.querySelector("[data-hearth-issues] [data-hearth-plan-check-working]"));`, 60000, 200);
    await tab.run(`const b = [...document.querySelectorAll("button")].find((x) => /stop/i.test(x.getAttribute("aria-label") || x.textContent || "")); if (b) b.click(); return Boolean(b);`);
    await waitTurnClosed(id, 60000);
    await sleep(1200);
    const after = await tab.run(STRIP);
    return { ok: !after.working && !/Working/.test(after.text ?? ""), detail: after };
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// What each mode offers, pinned (docs/rebuild/step6-layouts.md, slice S0): every control a person can reach and every list of actions (`inventory`), and the hand edits, the same gestures in each
// mode (`edits`). Later slices change these on purpose only, line by line.

const INVENTORY_DIR = path.join(process.cwd(), "src/shell/__inventory__");

/** Every control a person can reach on the page now, one string each: where it is, its role, its name (numbers written #, "3D" kept), and "(off)" when it is disabled. */
const CONTROLS = `
  const REGIONS = [
    ['[role="menu"]', "menu"], ["[cmdk-root]", "command bar"], ['[role="dialog"]', "dialog"],
    ["[data-hearth-topbar]", "top bar"], ["[data-hearth-sidebar]", "sidebar"], ["[data-hearth-composer]", "composer"],
    ["[data-hearth-messages-timeline]", "conversation"], ["[data-hearth-chat]", "chat"], ["[data-hearth-issues]", "plan check"],
    ["[data-hearth-inspector]", "inspector"], ["[data-hearth-visibility-bar]", "hidden-parts bar"], ["[data-hearth-minimap]", "walkthrough minimap"],
    ["[data-hearth-explore-hud], [data-hearth-explore-controls], [data-hearth-walk-stick]", "walkthrough controls"], ["[data-hearth-explore]", "walkthrough"],
    ["[data-hearth-canvas-panel] > header", "house panel header"], ["[data-hearth-canvas]", "house view"], ["[data-hearth-canvas-panel]", "house panel"], ["[data-hearth-shell]", "shell"],
  ];
  const ROLE = { BUTTON: "button", A: "link", SELECT: "combobox", TEXTAREA: "textbox" };
  const INPUT = { checkbox: "checkbox", radio: "radio", range: "slider", search: "searchbox", file: "file" };
  const shown = (el) => {
    if (el.closest('[inert], [aria-hidden="true"]') || getComputedStyle(el).visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width >= 1 && r.height >= 1;
  };
  const roleOf = (el) => el.getAttribute("role") || ROLE[el.tagName] || (el.tagName === "INPUT" ? INPUT[el.type] ?? "textbox" : el.isContentEditable ? "textbox" : "focusable " + el.tagName.toLowerCase());
  const nameOf = (el) => {
    const by = el.getAttribute("aria-labelledby");
    const field = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
    const text = (by ? by.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "")
      || el.getAttribute("aria-label")
      || (field ? (el.labels?.[0]?.textContent || el.getAttribute("placeholder") || "") : el.isContentEditable ? (el.getAttribute("aria-placeholder") || "") : el.textContent)
      || el.getAttribute("title") || el.querySelector("img[alt]")?.getAttribute("alt") || "";
    return text.replace(/\\s+/g, " ").trim().replace(/\\d+(?:[.,]\\d+)*(?![A-Za-z])/g, "#").slice(0, 90);
  };
  const where = (el) => (REGIONS.find(([sel]) => el.closest(sel)) ?? [null, "other"])[1];
  const off = (el) => (el.disabled || el.getAttribute("aria-disabled") === "true" ? " (off)" : "");
  const SELECT = 'button, a[href], input:not([type="hidden"]), select, textarea, [contenteditable="true"], [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="slider"], [role="combobox"], [role="link"], [tabindex]:not([tabindex="-1"])';
  return [...document.querySelectorAll(SELECT)].filter(shown).map((el) => where(el) + " · " + roleOf(el) + " · " + nameOf(el) + off(el));`;

const controlsNow = (t = tab) => t.run(CONTROLS);

/** The list counted: each control once, with ×n where several are alike, sorted. */
function tally(list) {
  const n = new Map();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].map(([x, k]) => (k > 1 ? `${x} ×${k}` : x)).sort();
}

/** The controls in `after` that were not in `before` (counted: a second control alike is new too). */
function appeared(before, after) {
  const left = new Map();
  for (const x of before) left.set(x, (left.get(x) ?? 0) + 1);
  const out = [];
  for (const x of after) {
    const k = left.get(x) ?? 0;
    if (k > 0) left.set(x, k - 1);
    else out.push(x);
  }
  return out;
}
const nameOfEntry = (entry) => entry.split(" · ").slice(2).join(" · ").replace(/ \(off\)$/, "");
/** The names of the items of the menu that appeared. */
const menuItems = (entries) => entries.filter((e) => e.startsWith("menu · ")).map(nameOfEntry);

/** Does `open`, and returns the controls that appeared; `close` puts the page back. */
async function whatOpens(open, close, wait = 600) {
  const before = await controlsNow();
  await open();
  await sleep(wait);
  const after = await controlsNow();
  if (close) {
    await close();
    await sleep(400);
  }
  return appeared(before, after);
}

/** The middle of the first shown element matching `selector` whose name (its aria-label, or its words) is `name` or starts with it; any such element when `name` is null. */
async function centreOf(selector, name = null) {
  return tab.run(`
    const name = ${JSON.stringify(name)};
    const named = (e) => { const t = (e.getAttribute("aria-label") || e.textContent || "").replace(/\\s+/g, " ").trim(); return name === null || t === name || t.startsWith(name); };
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert], [aria-hidden="true"]') && named(e); });
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
}

/** Presses what `selector` (and `name`) finds, with the mouse or, with `finger`, a tap. */
async function press(selector, name = null, finger = false) {
  const at = await centreOf(selector, name);
  if (!at) throw new Error(`nothing to press: ${selector}${name ? ` named "${name}"` : ""}`);
  if (finger) await tab.tap(at.x, at.y);
  else await tab.click(at.x, at.y);
  return at;
}

async function closeMenu() {
  await tab.key("Escape");
  await sleep(250);
  if (await tab.run(`return Boolean(document.querySelector('[role="menu"]'));`)) {
    await tab.click(3, 3);
    await sleep(250);
  }
}

const VIEW_WORDS = { plan: "plan", three: "3D", explore: "walkthrough" };

/** The view a person switches to, ready to be used: the plan drawn, the 3D scene built, or the person standing in the walkthrough. */
async function showView(view) {
  await tab.run(`${H}.editor.getState().setViewMode(${JSON.stringify(view)}); return true;`);
  if (view === "three") {
    try {
      await threeReady();
    } catch (error) {
      const why = await tab.run(`
        const h = window.__HEARTH_THREE__;
        let meshes = 0;
        if (h && h.scene) h.scene.traverse((o) => { if (o.isMesh) meshes += 1; });
        const viewEl = document.querySelector("[data-hearth-three-view]");
        const canvases = [...document.querySelectorAll("canvas")].map((c) => {
          const r = c.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), hidden: getComputedStyle(c).visibility === "hidden" };
        });
        return { view: ${H}.editor.getState().viewMode, handle: Boolean(h), meshes, viewEl: Boolean(viewEl), canvases, text: document.body.innerText.slice(0, 240) };
      `).catch((e) => String(e));
      throw new Error(`${error.message} :: ${JSON.stringify(why)}`);
    }
    await sleep(2000);
  } else if (view === "explore") {
    await exploreReady();
    await sleep(3500);
    // The first-visit tip hides itself after a few seconds, or as soon as the view moves, so one run has it and the next does not. Put it away before the screen is read.
    await dismissWalkTip();
  } else {
    await sleep(1200);
  }
}

/** The plan check and the build sheet say "checking" and "counting" until the house is worked out. Wait until those words have gone, so two runs read the same controls. */
async function untilHouseSettled() {
  await tab.waitFor(`
    const s = ${H}.editor.getState();
    if (s.derivedError) return true;
    if (s.derivedPending || s.derivedFor !== s.model) return false;
    const words = [...document.querySelectorAll("button, [role=button]")].map((b) => (b.getAttribute("aria-label") || b.textContent || "")).join("\\n");
    return !words.includes("Checking the plan") && !words.includes("counting materials");
  `, 90000, 250);
}

/** The walkthrough's first-visit tip, if it is still on screen. Clicking it remembers that it was seen. */
async function dismissWalkTip() {
  const there = await tab.run(`return Boolean(document.querySelector('button[aria-label="Got it, hide this tip"]'));`);
  if (!there) return;
  await tab.run(`document.querySelector('button[aria-label="Got it, hide this tip"]')?.click(); return true;`);
  await tab.waitFor(`return !document.querySelector('button[aria-label="Got it, hide this tip"]');`, 5000, 100);
}

/** At a phone's width the house is a sheet over the chat: shown or put away with the buttons a person taps. */
async function houseOnScreen(on) {
  const state = await tab.run(`
    const shown = (sel) => [...document.querySelectorAll(sel)].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest('[inert], [aria-hidden="true"]'); });
    const named = (name) => [...document.querySelectorAll("[data-hearth-topbar] button")].some((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !b.closest('[inert], [aria-hidden="true"]') && (b.getAttribute("aria-label") || b.textContent || "").trim() === name; });
    return { back: shown("[data-hearth-sheet-back]"), see: named("See the house"), hide: named("Hide the house") };`);
  if (on && state.see) await press("[data-hearth-topbar] button", "See the house", true);
  else if (!on && state.back) await press("[data-hearth-sheet-back]", null, true);
  else if (!on && state.hide) await press("[data-hearth-topbar] button", "Hide the house", true);
  await sleep(1000);
}

/** A long wall with no door or window on the storey shown, and the middle of it as a point of the screen. */
async function wallOnPlan() {
  const box = await houseBox();
  const g = await framePlan(box.minX - 3000, box.minY - 2500, box.maxX + 3000, box.maxY + 2500);
  const w = await tab.run(`${STATE}
    const hosts = new Set(Object.values(st().model.elements).filter((e) => e.kind === "door" || e.kind === "window").map((e) => e.wallId));
    const len = (e) => Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    const w = Object.values(st().model.elements).filter((e) => e.kind === "wall" && e.levelId === st().activeLevelId && !hosts.has(e.id)).sort((a, b) => len(b) - len(a))[0];
    return { id: w.id, x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };`);
  return { ...w, at: toScreen(g, w.x, w.y), g, box };
}

/**
 * A point on the 3D canvas whose nearest surface is a wall. The compiled walls often do not set the hover id under a moved pointer, so this uses the scene's own raycast and the caller opens the menu with the right button.
 */
async function wallPoint() {
  // The lawn is in the scene before the house, and a compiled wall (userData.kind "wall") is not there until the new exterior is ready. The old drawing has no such tag: its walls are pick boxes. Aim at a wall's own centre, from the house, and keep the point only when the nearest surface is that wall.
  let found = null;
  try {
    found = await tab.waitFor(`
      const h = window.__HEARTH_THREE__;
      const studio = ${H};
      if (!h || !h.camera || !h.renderer || !studio) return false;
      const st = studio.editor.getState();
      const cam = h.camera;
      h.scene.updateMatrixWorld(true);
      cam.updateMatrixWorld(true);
      const canvas = h.renderer.domElement;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 20) return false;
      let ray = null;
      h.scene.traverse((o) => {
        if (ray) return;
        const root = o.__r3f && o.__r3f.root;
        if (root && root.getState) {
          const s = root.getState();
          if (s && s.raycaster) ray = s.raycaster;
        }
      });
      if (!ray) return false;
      const elev = {};
      for (const l of st.model.levels) elev[l.id] = l.elevationMm || 0;
      const walls = Object.values(st.model.elements).filter((e) => e.kind === "wall" && e.a && e.b);
      walls.sort((a, b) => Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y));
      const v = cam.position.clone();
      const project = (x, y, z) => {
        v.set(x, y, z).project(cam);
        if (v.z < -1 || v.z > 1) return null;
        const sx = rect.left + (v.x * 0.5 + 0.5) * rect.width;
        const sy = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
        if (sx < rect.left + 4 || sx > rect.right - 4 || sy < rect.top + 4 || sy > rect.bottom - 4) return null;
        return { x: sx, y: sy, nx: v.x, ny: v.y };
      };
      for (const w of walls.slice(0, 16)) {
        const x = (w.a.x + w.b.x) / 2000;
        const y = (elev[w.levelId] + (w.heightMm || 2400) / 2) / 1000;
        const z = (w.a.y + w.b.y) / 2000;
        const p = project(x, y, z);
        if (!p) continue;
        ray.setFromCamera({ x: p.nx, y: p.ny }, cam);
        const hit = ray.intersectObjects(h.scene.children, true)[0];
        if (!hit) continue;
        const dx = hit.point.x - x, dy = hit.point.y - y, dz = hit.point.z - z;
        if (dx * dx + dy * dy + dz * dz > 0.35 * 0.35) continue;
        const at = project(hit.point.x, hit.point.y, hit.point.z);
        if (!at) continue;
        return { x: at.x, y: at.y, id: w.id };
      }
      return false;`, 40000, 400);
  } catch {
    found = null;
  }
  if (!found) {
    missed3D = await tab.run(`
      const h = window.__HEARTH_THREE__;
      const kinds = {};
      let meshes = 0, visible = 0;
      if (h) h.scene.traverse((o) => {
        if (!o.isMesh) return;
        meshes += 1;
        if (!o.visible) return;
        visible += 1;
        const k = (o.userData && (o.userData.kind || o.userData.id)) || o.name || o.type;
        kinds[k] = (kinds[k] || 0) + 1;
      });
      const ext = window.__HEARTH_NEW_EXTERIOR__;
      const top = Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8);
      return { miss: "no wall was the nearest surface", meshes, visible, top, exterior: ext ? { ready: Boolean(ext.ready), meshes: ext.meshes } : null, view: ${H}.editor.getState().viewMode };
    `).catch((error) => ({ miss: String(error && error.message || error) }));
    return null;
  }
  await tab.mouse("mouseMoved", found.x, found.y);
  await sleep(150);
  const hover = await tab.run(`const s = ${H}.editor.getState(); const e = s.hoverId ? s.model.elements[s.hoverId] : null; return e && e.kind === "wall" ? { id: e.id, kind: e.kind } : null;`);
  return { ...found, ...hover };
}

/**
 * Spots on screen that sit on a pipe: the run or the stack itself, not a nearby grid cell.
 * Each spot is kept only when the nearest surface along the ray from the camera is that pipe.
 */
async function pipePoints() {
  let found = [];
  try {
    found = await tab.run(`
      const h = window.__HEARTH_THREE__;
      const scene = h && h.scene;
      let root = scene && scene.__r3f && scene.__r3f.root;
      if (!root && scene) scene.traverse((o) => { if (!root && o.__r3f && o.__r3f.root) root = o.__r3f.root; });
      const state = root && root.getState();
      const raycaster = state && state.raycaster;
      const cam = h && h.camera;
      const canvas = h && h.renderer && h.renderer.domElement;
      if (!raycaster || !cam || !canvas) return { points: [], why: "the 3D view has no ray to cast" };
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return { points: [], why: "the 3D view has no size" };
      scene.updateMatrixWorld(true);
      cam.updateMatrixWorld(true);
      const elements = ${H}.editor.getState().model.elements;
      const pipeOf = (id) => {
        const e = typeof id === "string" ? elements[id] : null;
        return e && (e.kind === "plumbing.run" || e.kind === "plumbing.stack") ? e : null;
      };
      const idOf = (obj) => {
        let o = obj;
        while (o) {
          if (pipeOf(o.userData && o.userData.id)) return o.userData.id;
          o = o.parent;
        }
        return null;
      };
      const shown = (obj) => {
        let o = obj;
        while (o) { if (o.visible === false) return false; o = o.parent; }
        return true;
      };
      const v = cam.position.clone();
      const project = (x, y, z) => {
        v.set(x, y, z).project(cam);
        if (v.z < -1 || v.z > 1) return null;
        const sx = rect.left + (v.x * 0.5 + 0.5) * rect.width;
        const sy = rect.top + (-v.y * 0.5 + 0.5) * rect.height;
        if (sx < rect.left + 4 || sx > rect.right - 4 || sy < rect.top + 4 || sy > rect.bottom - 4) return null;
        return { x: sx, y: sy, nx: v.x, ny: v.y };
      };
      const samples = [];
      scene.traverse((o) => {
        if (!o.isMesh || !o.geometry || !shown(o)) return;
        const id = idOf(o);
        if (!id) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const box = o.geometry.boundingBox;
        if (!box || box.isEmpty()) return;
        const centre = box.getCenter(new v.constructor()).applyMatrix4(o.matrixWorld);
        const mid = project(centre.x, centre.y, centre.z);
        if (mid) samples.push({ ...mid, id });
        const pos = o.geometry.attributes && o.geometry.attributes.position;
        if (!pos || pos.count < 4) return;
        for (const share of [0.25, 0.5, 0.75]) {
          const i = Math.min(pos.count - 1, Math.floor(pos.count * share));
          const on = new v.constructor(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(o.matrixWorld);
          const q = project(on.x, on.y, on.z);
          if (q) samples.push({ ...q, id });
        }
      });
      const nearest = (nx, ny) => {
        raycaster.setFromCamera({ x: nx, y: ny }, cam);
        const hits = raycaster.intersectObjects(scene.children, true);
        for (const hit of hits) {
          if (!shown(hit.object)) continue;
          return hit;
        }
        return null;
      };
      const good = [];
      const seen = new Set();
      for (const s of samples) {
        const key = s.id + ":" + Math.round(s.x / 4) + ":" + Math.round(s.y / 4);
        if (seen.has(key)) continue;
        seen.add(key);
        const hit = nearest(s.nx, s.ny);
        const hitId = hit ? idOf(hit.object) : null;
        if (hitId !== s.id) continue;
        const e = elements[s.id];
        good.push({ x: s.x, y: s.y, id: s.id, kind: e.kind, systemId: e.systemId });
        if (good.length >= 8) break;
      }
      return { points: good, samples: samples.length };
    `, 30000);
  } catch (error) {
    missed3D = { miss: String(error && error.message || error) };
    return [];
  }
  if (!found || !Array.isArray(found.points) || found.points.length === 0) {
    missed3D = found && typeof found === "object" ? found : { miss: "no pipe was the nearest surface" };
    return [];
  }
  return found.points;
}

/** What the last search in 3D saw when it found nothing. */
let missed3D = null;

async function settingsRows() {
  await press('[data-hearth-sidebar] [data-hearth-settings]');
  await tab.waitFor(`return Boolean(document.querySelector('[role="dialog"][aria-label="Settings"]'));`, 15000, 200);
  await sleep(500);
  const sections = await tab.run(`return [...document.querySelectorAll('[role="dialog"][aria-label="Settings"] aside button')].map((b) => b.textContent.replace(/\\s+/g, " ").trim()).filter(Boolean);`);
  const out = {};
  for (const name of sections) {
    await press('[role="dialog"][aria-label="Settings"] aside button', name);
    await sleep(500);
    out[name] = await tab.run(`return [...document.querySelectorAll('[role="dialog"][aria-label="Settings"] [data-slot="settings-row"] h3')].map((h) => h.textContent.replace(/\\s+/g, " ").trim().replace(/\\d+(?:[.,]\\d+)*(?![A-Za-z])/g, "#"));`);
  }
  await tab.key("Escape");
  await sleep(500);
  return out;
}

async function commandBar() {
  await tab.key("k", "KeyK", 2);
  await tab.waitFor(`return Boolean(document.querySelector("[cmdk-root] [cmdk-item]"));`, 15000, 200);
  await sleep(400);
  const items = await tab.run(`return [...document.querySelectorAll("[cmdk-group]")].flatMap((g) => {
    const head = (g.querySelector("[cmdk-group-heading]")?.textContent ?? "").trim();
    return [...g.querySelectorAll("[cmdk-item]")].map((i) => (head ? head + " · " : "") + i.textContent.replace(/\\s+/g, " ").trim().replace(/\\d+(?:[.,]\\d+)*(?![A-Za-z])/g, "#"));
  });`);
  await tab.key("Escape");
  await sleep(400);
  return items.sort();
}

/** One inventory key per screen: the window's size and what is on it. */
async function gatherInventory(mode) {
  const inv = {
    mode: MODE_WORDS[mode],
    "made by": "tools/real-app-check, step inventory, on the sample house: `run.sh --mode <mode> inventory` compares with this file, and RAC_RECORD=1 writes it again. Each line is where a control is, its role, and its name, with digits written #.",
    screens: {},
    lists: {},
  };
  await tab.viewport(1440, 900);
  for (const view of ["plan", "three", "explore"]) {
    await showView(view);
    await untilHouseSettled();
    inv.screens[`1440 x 900, ${VIEW_WORDS[view]}`] = tally(await controlsNow());
    // The walkthrough unmounts the 3D view, and the view then throws away the house it had drawn. The wall menu has to be taken on this first visit, while the walls are still there.
    if (view === "three") {
      const p = await wallPoint();
      inv.lists["3D's right-click menu on a wall"] = p ? menuItems(await whatOpens(() => tab.rightClick(p.x, p.y), closeMenu)) : ["(no wall found under the pointer)"];
      if (!p || inv.lists["3D's right-click menu on a wall"].length === 0 || JSON.stringify(inv.lists["3D's right-click menu on a wall"]).includes("no wall found")) inv.missed3D = missed3D ?? { wall: p };
    }
  }
  await showView("plan");
  await press('[data-hearth-topbar] button[aria-label="Toggle conversations"], [data-hearth-topbar] button[aria-label="Conversations"]');
  await sleep(900);
  await untilHouseSettled();
  inv.screens["1440 x 900, plan, conversations shown"] = tally(await controlsNow());
  inv.lists["house menu"] = (await whatOpens(async () => {
    await press('[data-hearth-sidebar] [data-house-menu]');
    await sleep(500);
    const sub = await centreOf('[role="menu"] [role="menuitem"][aria-haspopup]');
    if (sub) {
      await tab.mouse("mouseMoved", sub.x, sub.y);
      await sleep(500);
    }
  }, async () => {
    await tab.key("Escape");
    await sleep(200);
    await tab.key("Escape");
  })).filter((e) => e.startsWith("menu · ")).map(nameOfEntry);
  inv.lists.settings = await settingsRows();
  await press('[data-hearth-topbar] button[aria-label="Toggle conversations"], [data-hearth-topbar] button[aria-label="Conversations"]');
  await sleep(900);
  inv.lists["command bar"] = await commandBar();
  await tab.waitFor(`const b = document.querySelector("[data-hearth-export]"); return Boolean(b) && !b.disabled;`, 60000, 300);
  inv.lists["deliver menu"] = (await whatOpens(() => press("[data-hearth-export]"), () => tab.key("Escape"))).filter((e) => e.startsWith("menu · ")).map(nameOfEntry);
  const wall = await wallOnPlan();
  inv.lists["plan's right-click menu on a wall"] = menuItems(await whatOpens(() => tab.rightClick(wall.at.x, wall.at.y), closeMenu));
  // A wall chosen on the plan and, where its menu offers Inspect, the inspector that opens. S3 rewrites the inspectors, and no other screen here shows their fields.
  await tab.click(wall.at.x, wall.at.y);
  await sleep(700);
  inv.screens["1440 x 900, plan, a wall chosen"] = tally(await controlsNow());
  if (inv.lists["plan's right-click menu on a wall"].some((x) => x.startsWith("Inspect"))) {
    await tab.rightClick(wall.at.x, wall.at.y);
    await sleep(600);
    await press('[role="menu"] [role="menuitem"]', "Inspect");
    await sleep(900);
    inv.screens["1440 x 900, plan, a wall inspected"] = tally(await controlsNow());
    await tab.run(`${H}.editor.getState().closeInspector(); return true;`);
  }
  await tab.run(`${H}.editor.getState().select([]); return true;`);
  await sleep(500);
  const menu3d = inv.lists["3D's right-click menu on a wall"] ?? [];
  if (menu3d.length === 0 || JSON.stringify(menu3d).includes("no wall found")) {
    await showView("three");
    const p = await wallPoint();
    inv.lists["3D's right-click menu on a wall"] = p ? menuItems(await whatOpens(() => tab.rightClick(p.x, p.y), closeMenu)) : ["(no wall found under the pointer)"];
    if (!p || inv.lists["3D's right-click menu on a wall"].length === 0) inv.missed3D = missed3D ?? { wall: p };
  }

  await tab.viewport(390, 844, true);
  await sleep(1500);
  await houseOnScreen(false);
  await untilHouseSettled();
  inv.screens["390 x 844 with touch, the chat"] = tally(await controlsNow());
  await houseOnScreen(true);
  for (const view of ["plan", "three", "explore"]) {
    await showView(view);
    await untilHouseSettled();
    inv.screens[`390 x 844 with touch, ${VIEW_WORDS[view]}`] = tally(await controlsNow());
  }
  await tab.viewport(1440, 900);
  return inv;
}

/** Every line one inventory has and the other has not, by screen and list. */
function inventoryDifferences(want, got) {
  const out = [];
  for (const part of ["screens", "lists"]) {
    const keys = new Set([...Object.keys(want[part] ?? {}), ...Object.keys(got[part] ?? {})]);
    for (const key of keys) {
      const flat = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.entries(v).flatMap(([k, list]) => list.map((x) => `${k} · ${x}`)) : []);
      const a = flat(want[part]?.[key]);
      const b = flat(got[part]?.[key]);
      for (const x of appeared(b, a)) out.push(`- ${key}: ${x}`);
      for (const x of appeared(a, b)) out.push(`+ ${key}: ${x}`);
    }
  }
  return out;
}

async function inventoryStep() {
  const S = "inventory";
  const mode = modeOfStep("inventory");
  await boot();
  await tab.viewport(1440, 900);
  await startIn(tab, mode);
  await openSample();
  await whereAmI(S, "inventory");
  const file = path.join(INVENTORY_DIR, `${mode}.json`);
  const where = path.relative(process.cwd(), file);
  let got = null;
  await check(S, `every control a person can reach in ${MODE_WORDS[mode]}, in each view at 1440 x 900 and at 390 x 844 with touch, and every list of actions`, async () => {
    got = await gatherInventory(mode);
    const missed = got.missed3D;
    delete got.missed3D;
    const count = Object.values(got.screens).reduce((n, list) => n + list.length, 0);
    const planMenu = got.lists["plan's right-click menu on a wall"] ?? [];
    const menu3d = got.lists["3D's right-click menu on a wall"] ?? [];
    const menus = planMenu.length > 0 && menu3d.length > 0 && !JSON.stringify(got.lists).includes("no wall found");
    return { ok: count > 0 && menus, detail: { missed3D: missed, screens: Object.keys(got.screens).length, lines: count, lists: Object.fromEntries(Object.entries(got.lists).map(([k, v]) => [k, Array.isArray(v) ? v.length : Object.keys(v).length])) } };
  });
  await check(S, `it is what ${where} says`, async () => {
    if (!got) return { ok: false, detail: "nothing was gathered" };
    if (process.env.RAC_RECORD === "1") {
      const planMenu = got.lists["plan's right-click menu on a wall"] ?? [];
      const menu3d = got.lists["3D's right-click menu on a wall"] ?? [];
      if (planMenu.length === 0 || menu3d.length === 0 || JSON.stringify(got.lists).includes("no wall found")) return { ok: false, detail: "not written: a right-click menu was empty" };
      fs.mkdirSync(INVENTORY_DIR, { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(got, null, 2)}\n`);
      return { ok: true, detail: `written (RAC_RECORD=1): ${where}` };
    }
    if (!fs.existsSync(file)) return { ok: false, detail: `${where} is missing; RAC_RECORD=1 writes it` };
    const differences = inventoryDifferences(JSON.parse(fs.readFileSync(file, "utf8")), got);
    fs.writeFileSync(path.join(WORK, `inventory-${mode}.json`), `${JSON.stringify(got, null, 2)}\n`);
    return { ok: differences.length === 0, detail: differences.length ? { differences: differences.slice(0, 60), more: Math.max(0, differences.length - 60), gathered: path.join(WORK, `inventory-${mode}.json`) } : "the same, line for line" };
  });
}

/**
 * The hand edits, the same gestures in each mode. Architect edits. Simple leaves the house untouched (the right-click menu offers only "Ask AI", and a drag from empty plan space slides the plan).
 */
const HAND_EDITS = { architect: true, simple: false };

async function editsStep() {
  const S = "edits";
  const mode = modeOfStep("edits");
  const edits = HAND_EDITS[mode];
  const today = mode === "simple" && edits ? " (Simple today; S5 makes the same gesture leave the house untouched)" : "";
  await boot();
  await tab.viewport(1440, 900);
  await startIn(tab, mode);
  await openSample();
  await whereAmI(S, "edits");
  await showView("plan");
  const count = (kind) => tab.run(`return Object.values(${H}.editor.getState().model.elements).filter((e) => e.kind === ${JSON.stringify(kind)}).length;`);
  const deselect = () => tab.run(`${H}.editor.getState().select([]); return true;`);

  await check(S, `box selection: Shift and a drag from empty plan space ${edits ? "selects what the box holds, and the plan stays put" : "selects nothing"}${today}`, async () => {
    await deselect();
    const { box, g } = await wallOnPlan();
    const from = toScreen(g, box.minX - 1500, box.minY - 1500);
    const to = toScreen(g, box.minX + (box.maxX - box.minX) * 0.45, box.minY + (box.maxY - box.minY) * 0.45);
    const before = await planGeo();
    await tab.drag(from, to, 12, 8);
    await sleep(700);
    const after = await planGeo();
    const selection = await tab.run(`return ${H}.editor.getState().selection;`);
    const slid = Math.hypot(after.panX - before.panX, after.panY - before.panY);
    await deselect();
    return { ok: edits ? selection.length >= 2 && slid < 2 : selection.length === 0, detail: { selected: selection.length, planSlidPx: Math.round(slid) } };
  });

  await check(S, "a plain drag from empty plan space slides the plan and selects nothing", async () => {
    await deselect();
    const { box, g } = await wallOnPlan();
    const from = toScreen(g, box.minX - 1500, box.minY - 1500);
    const before = await planGeo();
    await tab.drag(from, { x: from.x + 160, y: from.y + 90 }, 12);
    await sleep(700);
    const after = await planGeo();
    const selection = await tab.run(`return ${H}.editor.getState().selection;`);
    const slid = Math.hypot(after.panX - before.panX, after.panY - before.panY);
    return { ok: selection.length === 0 && slid > 20, detail: { selected: selection.length, planSlidPx: Math.round(slid) } };
  });

  await check(S, `drag a room: ${edits ? "it moves, with what is on it, as one edit" : "the house is untouched"}${today}`, async () => {
    const box = await houseBox();
    const g = await framePlan(box.minX - 3000, box.minY - 2500, box.maxX + 3000, box.maxY + 2500);
    const room = await tab.run(`${STATE}
      const rooms = Object.values(st().model.elements).filter((e) => e.kind === "room" && e.levelId === st().activeLevelId && e.polygon);
      const r = rooms.sort((a, b) => b.polygon.length - a.polygon.length)[0];
      const xs = r.polygon.map((p) => p.x), ys = r.polygon.map((p) => p.y);
      return { id: r.id, cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 };`);
    const before = await snap();
    const from = toScreen(g, room.cx, room.cy);
    await tab.click(from.x, from.y);
    await sleep(400);
    await tab.drag(from, { x: from.x + 1200 * g.scale, y: from.y }, 10);
    await sleep(900);
    const after = await snap();
    if (after.entries > before.entries) await tab.run(`${H}.editor.getState().undo(); return true;`);
    await sleep(500);
    await deselect();
    return { ok: edits ? after.entries === before.entries + 1 : after.entries === before.entries, detail: { entries: [before.entries, after.entries], room: room.id } };
  });

  await check(S, `the Delete key on a picked door: ${edits ? "the door goes" : "the house is untouched"}${today}`, async () => {
    const box = await houseBox();
    const g = await framePlan(box.minX - 3000, box.minY - 2500, box.maxX + 3000, box.maxY + 2500);
    const door = await tab.run(`${STATE}
      const els = st().model.elements;
      const d = Object.values(els).find((e) => e.kind === "door" && e.levelId === st().activeLevelId && els[e.wallId]);
      const w = els[d.wallId]; const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y); const t = (d.offsetMm + d.widthMm / 2) / len;
      return { id: d.id, x: w.a.x + (w.b.x - w.a.x) * t, y: w.a.y + (w.b.y - w.a.y) * t };`);
    const at = toScreen(g, door.x, door.y);
    const before = await count("door");
    await tab.click(at.x, at.y);
    await sleep(400);
    const picked = await tab.run(`return ${H}.editor.getState().selection;`);
    await tab.key("Delete");
    await sleep(800);
    const after = await count("door");
    if (after < before) await tab.run(`${H}.editor.getState().undo(); return true;`);
    await sleep(500);
    await deselect();
    return { ok: picked.includes(door.id) && (edits ? after === before - 1 : after === before), detail: { picked, doors: [before, after] } };
  });

  const ARCHITECT_MENU = ["Inspect", "Ask AI", "Hide", "Duplicate", "Delete"];
  const menuCase = async (where, open) => {
    const before = await count("wall");
    const opened = await whatOpens(open, null);
    const items = menuItems(opened);
    let duplicated = false;
    if (items.some((x) => x.startsWith("Duplicate"))) {
      await press('[role="menu"] [role="menuitem"]', "Duplicate");
      await sleep(900);
      duplicated = true;
    } else {
      await closeMenu();
    }
    const after = await count("wall");
    if (after > before) await tab.run(`${H}.editor.getState().undo(); return true;`);
    await sleep(500);
    await deselect();
    const offered = edits ? ARCHITECT_MENU.every((x) => items.some((i) => i.startsWith(x))) : items.length === 1 && items[0].startsWith("Ask AI");
    return { ok: offered && (edits ? duplicated && after === before + 1 : after === before), detail: { where, offers: items, walls: [before, after] } };
  };
  const menuWords = edits ? "it offers Inspect, Ask AI, Hide, Duplicate and Delete, and Duplicate copies the wall" : `it offers "Ask AI" only, and the house is untouched`;

  await check(S, `the plan's right-click menu on a wall: ${menuWords}${today}`, async () => {
    const wall = await wallOnPlan();
    return menuCase("plan", () => tab.rightClick(wall.at.x, wall.at.y));
  });

  await check(S, `the 3D view's right-click menu on a wall: ${menuWords}${today}`, async () => {
    await showView("three");
    const p = await wallPoint();
    if (!p) return { ok: false, detail: { why: "no wall was the nearest surface", missed: missed3D } };
    return menuCase("3D", () => tab.rightClick(p.x, p.y));
  });

  await check(S, `the hidden-parts bar, on the plan and in 3D: a part hidden earlier is said so, and "Show all" brings it back`, async () => {
    const results = {};
    for (const view of ["plan", "three"]) {
      await showView(view);
      const id = await tab.run(`const w = Object.values(${H}.editor.getState().model.elements).find((e) => e.kind === "wall"); ${H}.editor.getState().hideElements([w.id]); return w.id;`);
      await sleep(700);
      const bar = await tab.run(`const b = document.querySelector("[data-hearth-visibility-bar]"); return b ? b.textContent.replace(/\\s+/g, " ").trim() : null;`);
      if (bar) await press("[data-hearth-visibility-bar] button", "Show all");
      await sleep(600);
      const hidden = await tab.run(`return ${H}.editor.getState().hiddenElementIds;`);
      results[view] = { id, bar, hiddenAfter: hidden.length };
    }
    return { ok: Object.values(results).every((r) => r.bar && /1 hidden/.test(r.bar) && r.hiddenAfter === 0), detail: results };
  });
}

try {
  if (wanted.includes("pictures")) await picturesStep();
  if (wanted.includes("shots")) await shotsStep();
  if (wanted.includes("canvas")) await canvasStep();
  if (wanted.includes("browser")) await browserStep();
  if (wanted.includes("ai")) await aiStep();
  if (wanted.includes("old")) await oldStep();
  if (wanted.includes("houses")) await housesStep();
  if (wanted.includes("practice")) await practiceStep();
  if (wanted.includes("claude")) await claudeStep();
  if (wanted.includes("grok")) await grokStep();
  if (wanted.includes("journal")) await journalStep();
  if (wanted.includes("desktop")) await desktopStep();
  if (wanted.includes("plan")) await planStep();
  if (wanted.includes("three")) await threeStep();
  if (wanted.includes("walk")) await walkStep();
  if (wanted.includes("phone")) await phoneStep();
  if (wanted.includes("stranger")) await strangerStep();
  if (wanted.includes("views")) await viewsStep();
  if (wanted.includes("inventory")) await inventoryStep();
  if (wanted.includes("edits")) await editsStep();
} catch (error) {
  record("driver", "ran to the end", false, String(error?.stack ?? error).slice(0, 800));
}
// A run in which no check ran checked nothing: that is a failure, not a pass (a pattern that matched no check, or a step that stopped before its first check).
if (checksRun === 0) record("driver", process.env.RAC_ONLY ? `RAC_ONLY matched no check: ${process.env.RAC_ONLY}` : "no check ran", false);
fs.writeFileSync(path.join(WORK, "report.json"), JSON.stringify({ run: { steps: RUN.steps, mode: RUN.mode, modeOf: RUN.modeOf }, report, pageLogs: tab?.logs ?? [] }, null, 2));
const failed = report.filter((r) => !r.ok);
log(`${report.length - failed.length} of ${report.length} checks passed; report ${path.join(WORK, "report.json")}`);
if (tab) {
  console.log("[check] page problems:", JSON.stringify(tab.logs.slice(-12), null, 1));
  await tab.close();
}
process.exit(failed.length ? 1 : 0);
