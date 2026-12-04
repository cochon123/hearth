import path from "node:path";
import { spawnArgv, resolveExecutable, homeLocalBin, killProcessTree } from "@/cli/spawn-cli";
import type { CodexStatus } from "@/desktop/bridge";
import { providerEnv } from "@/agent/host/provider-env";

const MAX_CODEX_OUTPUT_BYTES = 2 * 1024 * 1024;
const CODEX_STATUS_TIMEOUT_MS = 8_000;

class CodexCliError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "CodexCliError";
    this.code = code;
  }
}

interface CodexResolveOptions {
  pathEnv?: string;
  extraDirs?: readonly string[];
  userDataDir?: string;
}

export function buildCodexLoginArgs(deviceAuth = false): string[] {
  return deviceAuth ? ["login", "--device-auth"] : ["login"];
}

export function parseCodexLoginStatus(stdout: string, stderr = "", exitCode = 0): CodexStatus {
  const text = `${stdout}\n${stderr}`.trim();
  const combined = text.toLowerCase();
  if (exitCode === 0 && /^logged in using chatgpt\s*$/im.test(text)) {
    return {
      installed: true,
      authenticated: true,
      authMethod: "chatgpt",
      message: text.split("\n")[0]?.trim() || "Logged in using ChatGPT",
    };
  }
  if (exitCode === 0 && /^(?:logged in using (?:an )?api key|authenticated using api key)(?:\s|$)/im.test(text)) {
    return {
      installed: true,
      authenticated: true,
      authMethod: "api-key",
      message: text.split("\n")[0]?.trim() || "Logged in using an API key",
    };
  }
  if (/not logged in/i.test(combined) || /no account/i.test(combined) || /logged out/i.test(combined)) {
    return {
      installed: true,
      authenticated: false,
      authMethod: "none",
      message: text.split("\n")[0]?.trim() || "Codex CLI is installed but not logged in.",
    };
  }
  return {
    installed: true,
    authenticated: false,
    authMethod: "none",
    message:
      text.slice(0, 400) ||
      (exitCode === 0
        ? "Codex CLI is installed. Login status was not recognized."
        : `codex login status exited ${exitCode}.`),
  };
}

export function userDataCodexDir(userDataDir: string): string {
  return path.join(userDataDir, "codex-cli");
}

export function resolveCodexExecutable(options: CodexResolveOptions = {}): string | undefined {
  const extra = [
    ...(options.extraDirs ?? []),
    options.userDataDir ? userDataCodexDir(options.userDataDir) : "",
    ...homeLocalBin(),
  ].filter(Boolean);
  return resolveExecutable("codex", options.pathEnv ?? process.env.PATH ?? "", extra);
}

export function missingCodexMessage(): string {
  return "ChatGPT isn’t set up on this computer yet. Open the Hearth desktop app while online and it gets ChatGPT ready by itself, then sign in.";
}

export function runCodexLoginStatus(
  bin: string,
  options: { timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<CodexStatus> {
  return new Promise((resolve, reject) => {
    const child = spawnArgv(bin, ["login", "status"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: options.env ?? providerEnv(),
      detached: process.platform !== "win32",
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      killProcessTree(child);
      reject(new CodexCliError("timeout", "codex login status timed out."));
    }, options.timeoutMs ?? CODEX_STATUS_TIMEOUT_MS);
    let bytes = 0;
    const collect = (target: Buffer[], chunk: Buffer) => {
      bytes += chunk.byteLength;
      if (bytes > MAX_CODEX_OUTPUT_BYTES) {
        clearTimeout(timer);
        killProcessTree(child);
        reject(new CodexCliError("too-large", "Codex status output exceeded the size limit."));
      } else target.push(chunk);
    };
    child.stdout?.on("data", (c: Buffer) => collect(stdout, c));
    child.stderr?.on("data", (c: Buffer) => collect(stderr, c));
    child.on("error", (err) => {
      clearTimeout(timer);
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new CodexCliError("missing", missingCodexMessage()));
        return;
      }
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(
        parseCodexLoginStatus(
          Buffer.concat(stdout).toString("utf8"),
          Buffer.concat(stderr).toString("utf8"),
          code ?? 1,
        ),
      );
    });
  });
}

export function launchCodexLogin(
  bin: string,
  options: { deviceAuth?: boolean; env?: NodeJS.ProcessEnv; signal?: AbortSignal; previewMs?: number; timeoutMs?: number } = {},
): Promise<{ earlyError?: string; output: string }> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new CodexCliError("cancelled", "Codex login was cancelled."));
      return;
    }
    const args = buildCodexLoginArgs(Boolean(options.deviceAuth));
    const child = spawnArgv(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: options.env ?? providerEnv(),
      detached: process.platform !== "win32",
    });
    const chunks: Buffer[] = [];
    let bytes = 0;
    const onAbort = () => {
      killProcessTree(child);
      clearTimeout(timer);
      clearTimeout(deadline);
      reject(new CodexCliError("cancelled", "Codex login was cancelled."));
    };
    const deadline = setTimeout(onAbort, options.timeoutMs ?? 10 * 60_000);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(deadline);
      options.signal?.removeEventListener("abort", onAbort);
    };
    const timer = setTimeout(() => {
      resolve({
        output: Buffer.concat(chunks).toString("utf8").trim(),
      });
    }, options.previewMs ?? (options.deviceAuth ? 4_000 : 2_000));
    const collect = (c: Buffer) => {
      const remaining = 64_000 - bytes;
      if (remaining <= 0) return;
      const part = c.subarray(0, remaining);
      chunks.push(part);
      bytes += part.byteLength;
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.on("error", (err) => {
      cleanup();
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new CodexCliError("missing", missingCodexMessage()));
        return;
      }
      reject(err);
    });
    child.on("close", (code) => {
      cleanup();
      const output = Buffer.concat(chunks).toString("utf8").trim();
      if (code !== 0) {
        resolve({ earlyError: output || `codex login exited ${code}`, output });
        return;
      }
      resolve({ output });
    });
  });
}

export async function getCodexStatusForBin(
  bin: string | undefined,
): Promise<CodexStatus> {
  if (!bin) {
    return { installed: false, authenticated: false, authMethod: "none", message: missingCodexMessage() };
  }
  try {
    const status = await runCodexLoginStatus(bin);
    return { ...status, installed: true };
  } catch (err) {
    if (err instanceof CodexCliError && err.code === "missing") {
      return { installed: false, authenticated: false, authMethod: "none", message: err.message };
    }
    return {
      installed: true,
      authenticated: false,
      authMethod: "none",
      message: err instanceof Error ? err.message : "Could not read Codex login status.",
    };
  }
}
