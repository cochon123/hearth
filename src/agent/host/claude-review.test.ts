import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeReviewAnswer, claudeReviewArgs, claudeReviewInput, runClaudeVisualReview } from "./claude-review";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fakeClaude(script: string): { bin: string; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-claude-review-"));
  dirs.push(dir);
  const bin = path.join(dir, "claude");
  fs.writeFileSync(bin, `#!/usr/bin/env node\n${script}\n`, { mode: 0o755 });
  return { bin, dir };
}

describe("Claude independent review", () => {
  it("runs with no tools, settings, saved session, or house data", () => {
    const args = claudeReviewArgs();
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args).toEqual(expect.arrayContaining(["--strict-mcp-config", "--no-session-persistence", "--json-schema"]));
    expect(args).not.toContain("--mcp-config");
    expect(args).not.toContain("--resume");
  });

  it("sends each picture with its number and nothing else", () => {
    const line = JSON.parse(claudeReviewInput(["data:image/png;base64,AA==", "data:image/jpeg;base64,BB=="]));
    expect(line.message.content).toEqual([
      { type: "text", text: "Image 1" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AA==" } },
      { type: "text", text: "Image 2" },
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "BB==" } },
    ]);
  });

  it("reads the structured answer from the final result line", () => {
    expect(claudeReviewAnswer('{"type":"system","subtype":"init"}')).toBeNull();
    expect(claudeReviewAnswer('{"type":"result","subtype":"success","result":"{}","structured_output":{"problems":[]}}'))
      .toBe('{"problems":[]}');
    expect(claudeReviewAnswer('{"type":"result","subtype":"error_during_execution","is_error":true}')).toBeInstanceOf(Error);
  });

  it("returns the answer from a real process and stops it", async () => {
    const { bin, dir } = fakeClaude(`
let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const pictures = JSON.parse(input).message.content.filter((part) => part.type === "image").length;
  console.log(JSON.stringify({ type: "system", subtype: "init" }));
  console.log(JSON.stringify({ type: "result", subtype: "success", result: "", structured_output: { problems: [{ imageIndex: pictures - 1, problem: "The hall door is blocked" }] } }));
  setInterval(() => undefined, 1000);
});`);
    const answer = await runClaudeVisualReview({
      bin,
      cwd: path.join(dir, "review"),
      images: ["data:image/jpeg;base64,AA==", "data:image/jpeg;base64,BB=="],
      timeoutMs: 10_000,
    });
    expect(JSON.parse(answer)).toEqual({ problems: [{ imageIndex: 1, problem: "The hall door is blocked" }] });
  });

  it("fails plainly when the reviewer never answers", async () => {
    const { bin, dir } = fakeClaude(`process.stdin.resume(); setInterval(() => undefined, 1000);`);
    await expect(runClaudeVisualReview({ bin, cwd: dir, images: ["data:image/jpeg;base64,AA=="], timeoutMs: 300 }))
      .rejects.toThrow("The independent review took too long.");
  });
});


describe("the one-shot Claude (a title, a picture review): no tools, no saved session, and nothing of the daemon's token", () => {
  it("answers a title from the person's own program, with the title's own instructions and schema", async () => {
    const { runClaudeOneShot } = await import("./claude-review");
    const { TITLE_DEVELOPER_INSTRUCTIONS, TITLE_OUTPUT_SCHEMA, parseGeneratedTitle } = await import("./thread-title");
    const path = await import("node:path");
    const os = await import("node:os");
    const fsx = await import("node:fs");
    const dir = fsx.mkdtempSync(path.join(os.tmpdir(), "hearth-oneshot-"));
    const scenario = path.join(dir, "scenario.json");
    fsx.writeFileSync(scenario, JSON.stringify({ oneShot: { title: "Add a porch" } }));
    const saved = { bin: process.env.HEARTH_CLAUDE_BIN, scenario: process.env.HEARTH_FAKE_CLAUDE, token: process.env.HEARTH_DAEMON_TOKEN };
    process.env.HEARTH_FAKE_CLAUDE = scenario;
    process.env.HEARTH_DAEMON_TOKEN = "daemon-secret";
    try {
      const answer = await runClaudeOneShot({ bin: path.join(process.cwd(), "scripts/fake-claude.mjs"), cwd: dir, systemPrompt: TITLE_DEVELOPER_INSTRUCTIONS, schema: TITLE_OUTPUT_SCHEMA, content: [{ type: "text", text: "Add a porch" }], timeoutMs: 5000 });
      expect(parseGeneratedTitle(answer)).toBe("Add a porch");
      const seen = JSON.parse(fsx.readFileSync(path.join(dir, ".fake-claude-oneshot.json"), "utf8")) as { argv: string[]; tools: string; daemonTokenInEnvironment: boolean };
      expect(seen.tools).toBe("");
      expect(seen.daemonTokenInEnvironment).toBe(false);
      expect(seen.argv).toEqual(expect.arrayContaining(["--no-session-persistence", "--strict-mcp-config", "--disable-slash-commands"]));
      expect(seen.argv).toContain(TITLE_DEVELOPER_INSTRUCTIONS);
      fsx.writeFileSync(scenario, JSON.stringify({ oneShot: { fail: true } }));
      await expect(runClaudeOneShot({ bin: path.join(process.cwd(), "scripts/fake-claude.mjs"), cwd: dir, systemPrompt: "x", schema: {}, content: [], timeoutMs: 5000 })).rejects.toThrow();
    } finally {
      for (const [key, value] of [["HEARTH_CLAUDE_BIN", saved.bin], ["HEARTH_FAKE_CLAUDE", saved.scenario], ["HEARTH_DAEMON_TOKEN", saved.token]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      fsx.rmSync(dir, { recursive: true, force: true });
    }
  });
});
