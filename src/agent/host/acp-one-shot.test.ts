// A one-shot on the ACP agents (a title, a picture review): the helpers, and the real session against a program that speaks ACP (`scripts/fake-acp.mjs`, whose handshake is the recorded Cursor's).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VISUAL_REVIEW_INSTRUCTIONS, VISUAL_REVIEW_OUTPUT_SCHEMA, parseVisualReview } from "./visual-review";
import { TITLE_DEVELOPER_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA, parseGeneratedTitle } from "./thread-title";
import { jsonObjectIn, oneShotInstructions, reviewParts, runAcpOneShot } from "./acp-one-shot";

const FAKE = path.join(process.cwd(), "scripts/fake-acp.mjs");

describe("the answer of a one-shot", () => {
  it("is the last JSON object in what the program said, wherever it put it", () => {
    expect(jsonObjectIn('{"title":"Add a porch"}')).toBe('{"title":"Add a porch"}');
    expect(jsonObjectIn('Sure! Here it is:\n```json\n{"title":"Add a porch"}\n```\nAnything else?')).toBe('{"title":"Add a porch"}');
    expect(jsonObjectIn('{"title":"First"} and then {"title":"Second"}')).toBe('{"title":"Second"}');
    expect(jsonObjectIn('{"problems":[{"imageIndex":0,"problem":"a } in a string"}]}')).toBe('{"problems":[{"imageIndex":0,"problem":"a } in a string"}]}');
    expect(jsonObjectIn('{"title":"say \\"hi\\" {now}"}')).toBe('{"title":"say \\"hi\\" {now}"}');
  });

  it("is nothing where there is no JSON object, and an array is not one", () => {
    expect(jsonObjectIn("I could not see anything.")).toBeNull();
    expect(jsonObjectIn("[1, 2, 3]")).toBeNull();
    expect(jsonObjectIn('{"title": "never closed')).toBeNull();
    expect(jsonObjectIn("")).toBeNull();
  });

  it("is read by the same parsers as the other providers' answers", () => {
    expect(parseGeneratedTitle(jsonObjectIn('Title: {"title":"Add a porch."}')!)).toBe("Add a porch");
    expect(parseVisualReview(jsonObjectIn('{"problems":[{"imageIndex":1,"problem":" No door "}]}')!, 2)).toEqual([{ imageIndex: 1, problem: "No door" }]);
  });
});

describe("what a one-shot is given", () => {
  it("is told to use no tools and to answer with the schema's JSON only", () => {
    const text = oneShotInstructions("Name it.", TITLE_OUTPUT_SCHEMA);
    expect(text).toContain("Name it.");
    expect(text).toContain("Do not use any tools");
    expect(text).toContain(JSON.stringify(TITLE_OUTPUT_SCHEMA));
  });

  it("is the plan pictures, each after its number, with the kind of picture it is", () => {
    const parts = reviewParts(["data:image/png;base64,AAAA", "data:image/jpeg;base64,BBBBBBBB"]);
    expect(parts.map((part) => part.type)).toEqual(["text", "image", "text", "image"]);
    expect(parts[0]).toEqual({ type: "text", text: "Image 1" });
    expect(parts[1]).toMatchObject({ type: "image", mime: "image/png", dataUrl: "data:image/png;base64,AAAA", bytes: 3 });
    expect(parts[3]).toMatchObject({ mime: "image/jpeg", bytes: 6 });
  });
});

describe("a one-shot on a program that speaks ACP", () => {
  let dir: string;
  const saved: Record<string, string | undefined> = {};
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-acp-one-shot-"));
    for (const key of ["HEARTH_CURSOR_BIN", "HEARTH_OPENCODE_BIN", "HEARTH_GROK_BIN", "HEARTH_FAKE_ACP", "HEARTH_FAKE_ACP_RECORDING"]) saved[key] = process.env[key];
    process.env.HEARTH_CURSOR_BIN = FAKE;
    delete process.env.HEARTH_FAKE_ACP_RECORDING;
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const scenario = (turns: unknown[][], extra: Record<string, unknown> = {}) => {
    fs.writeFileSync(path.join(dir, "scenario.json"), JSON.stringify({ turns, ...extra }));
    process.env.HEARTH_FAKE_ACP = path.join(dir, "scenario.json");
  };
  const scratch = () => path.join(dir, "scratch");
  const seen = () => JSON.parse(fs.readFileSync(path.join(scratch(), ".fake-acp-seen.json"), "utf8")) as { mcpServers: unknown[]; asked: unknown[]; configSet: { id: string; value: string }[] };
  const title = (extra: Partial<Parameters<typeof runAcpOneShot>[0]> = {}) => runAcpOneShot({
    provider: "cursor", scratch: scratch(), systemPrompt: TITLE_DEVELOPER_INSTRUCTIONS, schema: TITLE_OUTPUT_SCHEMA,
    content: [{ type: "text", text: "Add a porch to the south side" }], timeoutMs: 8000, ...extra,
  });

  it("answers with the program's JSON, with no house tools, and the program is ended", async () => {
    scenario([[{ say: 'Here you go: {"title":"Add a south porch"}' }]]);
    const answer = await title();
    expect(parseGeneratedTitle(answer)).toBe("Add a south porch");
    expect(seen().mcpServers).toEqual([]);
  });

  it("refuses what the program asks permission for, asks nobody, and puts a program with a mode that only reads in it", async () => {
    scenario([[{ ask: "Run a command?" }, { say: '{"title":"Add a porch"}' }]]);
    expect(parseGeneratedTitle(await title())).toBe("Add a porch");
    expect(seen().asked).toEqual([{ outcome: "cancelled" }]);
    expect(seen().configSet).toEqual(expect.arrayContaining([{ id: "mode", value: "ask" }]));
  });

  it("puts OpenCode, whose mode that only reads is called plan, in it, and Grok, which has none, in nothing", async () => {
    process.env.HEARTH_OPENCODE_BIN = FAKE;
    process.env.HEARTH_GROK_BIN = FAKE;
    process.env.HEARTH_FAKE_ACP_RECORDING = path.join(process.cwd(), "src/agent/host/fixtures/opencode/handshake.recorded.jsonl");
    scenario([[{ say: '{"title":"Add a porch"}' }]]);
    expect(parseGeneratedTitle(await title({ provider: "opencode" }))).toBe("Add a porch");
    expect(seen().configSet).toEqual([{ id: "mode", value: "plan" }]);
    fs.rmSync(scratch(), { recursive: true, force: true });
    process.env.HEARTH_FAKE_ACP_RECORDING = path.join(process.cwd(), "src/agent/host/fixtures/grok/handshake.recorded.jsonl");
    expect(parseGeneratedTitle(await title({ provider: "grok" }))).toBe("Add a porch");
    expect(seen().configSet).toEqual([]);
  });

  it("is answered from the scenario's one-shot by the fake program, which does not count it as a prompt of a design", async () => {
    scenario([[{ say: "never said" }]], { oneShot: { title: "Add a boat shed" } });
    expect(parseGeneratedTitle(await title())).toBe("Add a boat shed");
    expect(fs.readFileSync(path.join(scratch(), ".fake-acp-oneshots.jsonl"), "utf8")).toBe('{"mcpServers":0}\n');
    scenario([[]], { oneShot: { fail: true } });
    await expect(title({ words: { start: "start", late: "late", unfinished: "unfinished" } })).rejects.toThrow("unfinished");
  });

  it("reviews pictures, handing the program the pictures and the reviewer's own instructions", async () => {
    scenario([[{ say: '{"problems":[{"imageIndex":0,"problem":"The bath has no door."}]}' }]]);
    const images = ["data:image/jpeg;base64,/9j/AAAA"];
    const answer = await runAcpOneShot({
      provider: "cursor", scratch: scratch(), systemPrompt: VISUAL_REVIEW_INSTRUCTIONS, schema: VISUAL_REVIEW_OUTPUT_SCHEMA,
      content: reviewParts(images), timeoutMs: 8000,
    });
    expect(parseVisualReview(answer, images.length)).toEqual([{ imageIndex: 0, problem: "The bath has no door." }]);
  });

  it("says it did not finish where the program answers with no JSON", async () => {
    scenario([[{ say: "I think a porch is a good idea." }]]);
    await expect(title({ words: { start: "start", late: "late", unfinished: "unfinished" } })).rejects.toThrow("unfinished");
  });

  it("says it took too long where the program does not answer in time, and does not wait for it", async () => {
    scenario([[{ say: "Thinking" }, { hang: true }]]);
    const started = Date.now();
    await expect(title({ timeoutMs: 400, words: { start: "start", late: "late", unfinished: "unfinished" } })).rejects.toThrow("late");
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("says it could not start where the program is not signed in", async () => {
    scenario([[]], { loggedIn: false });
    await expect(title({ words: { start: "start", late: "late", unfinished: "unfinished" } })).rejects.toThrow("start");
  });

  it("says it could not start where the program is not on the computer", async () => {
    process.env.HEARTH_CURSOR_BIN = path.join(dir, "no-such-program");
    await expect(title({ words: { start: "start", late: "late", unfinished: "unfinished" } })).rejects.toThrow("start");
  });
});
