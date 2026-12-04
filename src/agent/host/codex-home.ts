import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HEARTH_DEFAULT_CODEX_MODEL } from "@/agent/default-model";
import { resolveCodexExecutable } from "@/desktop/codex";

/** One default for the host, the desktop and the daemon: see `HEARTH_DEFAULT_CODEX_MODEL`. */
export const HEARTH_DEFAULT_MODEL = HEARTH_DEFAULT_CODEX_MODEL;
export const HEARTH_DEFAULT_EFFORT = "medium";

/** Machine ChatGPT vs a Hearth-only ChatGPT. Missing policy file = machine. */
export type CodexAccountMode = "machine" | "hearth";

import { isStudioProvider, type StudioProviderId } from "@/agent/providers";
export type { StudioProviderId } from "@/agent/providers";

interface HearthAccountPolicy {
  mode: CodexAccountMode;
  /** Omit or `auto` to use the first signed-in partner in STUDIO_PROVIDER_IDS order. */
  provider?: StudioProviderId | "auto";
}

const CONFIG_TOML = `model = "${HEARTH_DEFAULT_MODEL}"
model_reasoning_effort = "${HEARTH_DEFAULT_EFFORT}"
approval_policy = "never"
sandbox_mode = "read-only"
[features]
skills = false
hooks = false
plugins = false
apps = false
node_repl = false
[tools]
web_search = false
`;

function expandUserPath(raw: string): string {
  return raw.replace(/^~(?=$|[/\\])/, os.homedir());
}

export function hearthStateDir(): string {
  if (process.env.HEARTH_STATE_DIR) return path.resolve(expandUserPath(process.env.HEARTH_STATE_DIR));
  return path.join(os.homedir(), ".hearth");
}

function accountPolicyPath(): string {
  return path.join(hearthStateDir(), "codex-policy.json");
}

export function defaultUserCodexHome(): string {
  return path.join(os.homedir(), ".codex");
}

/** Isolated Hearth ChatGPT home. Desktop may pass userData/codex-home instead. */
export function isolatedHearthCodexHome(userDataDir?: string): string {
  if (userDataDir) return path.join(userDataDir, "codex-home");
  return path.join(hearthStateDir(), "codex-home");
}

export function readAccountPolicy(): HearthAccountPolicy {
  try {
    const raw = fs.readFileSync(accountPolicyPath(), "utf8");
    const parsed = JSON.parse(raw) as { mode?: unknown; provider?: unknown };
    const mode: CodexAccountMode = parsed.mode === "hearth" ? "hearth" : "machine";
    const provider = parseProviderChoice(parsed.provider);
    return provider ? { mode, provider } : { mode };
  } catch {
    return { mode: "machine" };
  }
}

export function writeAccountPolicy(next: HearthAccountPolicy): HearthAccountPolicy {
  const mode: CodexAccountMode = next.mode === "hearth" ? "hearth" : "machine";
  const provider = parseProviderChoice(next.provider) ?? "auto";
  const policy: HearthAccountPolicy = provider === "auto" ? { mode, provider: "auto" } : { mode, provider };
  fs.mkdirSync(hearthStateDir(), { recursive: true });
  fs.writeFileSync(accountPolicyPath(), `${JSON.stringify(policy, null, 2)}\n`, "utf8");
  return policy;
}

function parseProviderChoice(raw: unknown): StudioProviderId | "auto" | undefined {
  if (raw === undefined || raw === "auto") return "auto";
  if (typeof raw !== "string") return undefined;
  return isStudioProvider(raw) ? raw : undefined;
}

/**
 * override (tests / bootAgentHost) > HEARTH_CODEX_HOME > policy.
 * `isolatedHome` is used only when policy is hearth (desktop userData/codex-home).
 */
export function resolveHearthCodexHome(override?: string, isolatedHome?: string): string {
  if (override) return path.resolve(expandUserPath(override));
  if (process.env.HEARTH_CODEX_HOME) {
    return path.resolve(expandUserPath(process.env.HEARTH_CODEX_HOME));
  }
  const mode = readAccountPolicy().mode;
  if (mode === "hearth") return path.resolve(isolatedHome ?? isolatedHearthCodexHome());
  return defaultUserCodexHome();
}

function machineScratchDir(): string {
  return path.join(hearthStateDir(), "scratch");
}

function samePath(a: string, b: string): boolean {
  return path.resolve(a) === path.resolve(b);
}

/**
 * Machine mode: mkdir ~/.hearth/scratch, never write ~/.codex/config.toml.
 * Isolated / test homes: keep writing Hearth config.toml (hooks/features off).
 */
export function ensureCodexHome(codexHome: string): { home: string; scratch: string } {
  const home = path.resolve(codexHome);
  const isUserCodex = samePath(home, defaultUserCodexHome());
  const scratch = isUserCodex ? machineScratchDir() : path.join(home, "scratch");
  fs.mkdirSync(scratch, { recursive: true });
  if (isUserCodex) return { home, scratch };

  const configPath = path.join(home, "config.toml");
  let existing = "";
  try {
    existing = fs.readFileSync(configPath, "utf8");
  } catch {
    existing = "";
  }
  const unknown = extractUnknownConfig(existing);
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(configPath, unknown ? `${CONFIG_TOML.trim()}\n\n${unknown}\n` : `${CONFIG_TOML}`, {
    encoding: "utf8",
  });
  return { home, scratch };
}

const OWNED_KEYS = new Set([
  "model",
  "model_reasoning_effort",
  "approval_policy",
  "sandbox_mode",
]);
const OWNED_TABLES = new Set(["features", "tools"]);

function extractUnknownConfig(raw: string): string {
  if (!raw.trim()) return "";
  const lines = raw.split(/\r?\n/);
  const kept: string[] = [];
  let table: string | null = null;
  let keepTable = false;
  for (const line of lines) {
    const header = line.match(/^\[([^\]]+)\]\s*$/);
    if (header) {
      table = header[1] ?? null;
      keepTable = table ? !OWNED_TABLES.has(table.split(".")[0] ?? table) : false;
      if (keepTable) kept.push(line);
      continue;
    }
    if (table) {
      if (keepTable) kept.push(line);
      continue;
    }
    const key = line.match(/^([A-Za-z0-9_]+)\s*=/);
    if (key && OWNED_KEYS.has(key[1]!)) continue;
    if (line.trim()) kept.push(line);
  }
  return kept.join("\n").trim();
}

export function resolveHostCodexBinary(options: {
  userDataDir?: string;
  override?: string;
} = {}): string | undefined {
  if (options.override) return options.override;
  if (process.env.HEARTH_CODEX_BIN) return process.env.HEARTH_CODEX_BIN;
  return resolveCodexExecutable({
    userDataDir: options.userDataDir,
  });
}

export function recordingsDir(): string {
  return path.join(hearthStateDir(), "recordings");
}

/** Extra tool servers the Codex config at `home` declares, by name. */
export function configuredMcpServers(home: string): string[] {
  let text = "";
  try {
    text = fs.readFileSync(path.join(home, "config.toml"), "utf8");
  } catch {
    return [];
  }
  const names = new Set<string>();
  for (const match of text.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))(?:\.[^\]]*)?\]/gm)) {
    names.add(match[1] ?? match[2]!);
  }
  return [...names];
}

/**
 * Codex settings for a Hearth design chat. The person's own Codex may carry
 * a shell, plugins, skills and extra tool servers; none of them work on the
 * house, all of them cost context on every call, and some (mail, browsers)
 * have no place in a client's design chat.
 */
export function designChatCodexArgs(home: string): string[] {
  const flags = [
    "features.shell_tool=false",
    "features.unified_exec=false",
    // House tools on GPT-6 run inside this host: a V8 isolate with no shell,
    // files, or network. Turning it off rejects every plan change.
    "features.code_mode=false",
    "features.code_mode_host=true",
    "features.multi_agent=false",
    "features.browser_use=false",
    "features.computer_use=false",
    "features.image_generation=false",
    "features.apps=false",
    "features.plugins=false",
    "features.hooks=false",
    "features.skills=false",
    "tools.view_image=false",
    ...configuredMcpServers(home).map((name) => `mcp_servers.${/^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name)}.enabled=false`),
  ];
  return flags.flatMap((flag) => ["-c", flag]);
}
