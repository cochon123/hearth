#!/usr/bin/env node
/**
 * Live smoke: HearthAgentHost + headless executor against gpt-5.6-luna.
 * Gated by HEARTH_LIVE_CODEX=1. Records to fixtures when HEARTH_AGENT_RECORD=1.
 *
 *   HEARTH_LIVE_CODEX=1 HEARTH_AGENT_RECORD=1 node scripts/agent-smoke-luna.mjs
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.env.HEARTH_LIVE_CODEX !== "1") {
  console.log("skip: set HEARTH_LIVE_CODEX=1 to run the live Luna smoke");
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(
  "pnpm",
  ["exec", "tsx", path.join(root, "scripts/agent-smoke-luna.ts")],
  { stdio: "inherit", cwd: root, env: process.env },
);
child.on("exit", (code) => process.exit(code ?? 1));
