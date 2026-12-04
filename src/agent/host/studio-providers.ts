import { execFile, spawnSync } from "node:child_process";
import { providerEnv } from "./provider-env";
import path from "node:path";
import { parseCodexLoginStatus, resolveCodexExecutable } from "@/desktop/codex";
import { homeLocalBin, resolveExecutable } from "@/cli/spawn-cli";
import { shell } from "@hearth/words";
import { resolvePreferredStudioProvider, STUDIO_PROVIDER_IDS } from "@/agent/providers";
import {
  readAccountPolicy,
  resolveHearthCodexHome,
  type StudioProviderId,
} from "./codex-home";

export type StudioDesignPath = "codex-app-server" | "cli-mcp" | "acp";

export interface StudioPartnerStatus {
  id: StudioProviderId;
  /** Human name for the UI. Never a coding word. */
  label: string;
  bin: string;
  installed: boolean;
  authenticated: boolean;
  designPath: StudioDesignPath;
  message?: string;
}

export const STUDIO_PARTNER_META: Record<
  StudioProviderId,
  { label: string; bin: string; designPath: StudioDesignPath }
> = {
  opencode: { label: "OpenCode", bin: "opencode", designPath: "acp" },
  grok: { label: shell.t("settings.partner.grok"), bin: "grok", designPath: "acp" },
  antigravity: { label: "Antigravity", bin: "antigravity-acp", designPath: "acp" },
  claude: { label: "Claude", bin: "claude", designPath: "cli-mcp" },
  codex: { label: "ChatGPT", bin: "codex", designPath: "codex-app-server" },
  // The older Cursor program, offered only where Grok Build is not on the computer (`REPLACED_BY` in `@/agent/providers`).
  cursor: { label: "Cursor", bin: "cursor-agent", designPath: "acp" },
};

/** Version probes stay quick: they only pick a catalog. */
const VERSION_TIMEOUT_MS = 2500;
/**
 * Sign-in probes run off the main thread and may wait. On Windows the first run
 * of a large CLI can take many seconds while antivirus scans it; giving up early
 * reported signed-in people as signed out.
 */
const AUTH_TIMEOUT_MS = process.platform === "win32" ? 30_000 : 10_000;

export function resolvePartnerBinary(id: StudioProviderId, pathEnv = process.env.PATH ?? ""): string | undefined {
  const override = process.env[`HEARTH_${id.toUpperCase()}_BIN`];
  // ChatGPT may be Hearth's own copy in app data, which is not on PATH.
  if (id === "codex" && !override) {
    return resolveCodexExecutable({ pathEnv, userDataDir: process.env.HEARTH_USER_DATA_DIR || undefined });
  }
  return resolveExecutable(override || STUDIO_PARTNER_META[id].bin, pathEnv, homeLocalBin());
}

/**
 * On Windows, partner CLIs are often `.cmd`/`.bat` shims which Node can only
 * run through the command interpreter. Mirror `spawnArgv` so detection works.
 */
function probeCommand(bin: string, args: string[]): { command: string; commandArgs: string[] } {
  const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(bin);
  return isWinCmd
    ? {
        command: process.env.ComSpec || path.join(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe"),
        commandArgs: ["/d", "/s", "/c", bin, ...args],
      }
    : { command: bin, commandArgs: args };
}

function probeOutput(bin: string, args: string[]): { text: string; code: number } {
  try {
    const { command, commandArgs } = probeCommand(bin, args);
    const result = spawnSync(command, commandArgs, {
      encoding: "utf8",
      timeout: VERSION_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      windowsHide: true,
      env: providerEnv(),
    });
    return { text: `${result.stdout ?? ""}\n${result.stderr ?? ""}`, code: result.status ?? 1 };
  } catch {
    return { text: "", code: 1 };
  }
}

interface ProbeResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
}

function probeOutputAsync(
  bin: string,
  args: string[],
  env: NodeJS.ProcessEnv = providerEnv(),
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    try {
      const { command, commandArgs } = probeCommand(bin, args);
      execFile(
        command,
        commandArgs,
        { encoding: "utf8", timeout: AUTH_TIMEOUT_MS, windowsHide: true, env, maxBuffer: 1024 * 1024 },
        (error, stdout, stderr) => {
          const failure = error as (NodeJS.ErrnoException & { killed?: boolean; code?: number | string }) | null;
          resolve({
            stdout: stdout ?? "",
            stderr: stderr ?? "",
            code: !failure ? 0 : typeof failure.code === "number" ? failure.code : 1,
            timedOut: Boolean(failure?.killed),
          });
        },
      );
    } catch {
      resolve({ stdout: "", stderr: "", code: 1, timedOut: false });
    }
  });
}

/** Installed Claude release (e.g. "2.1.282"), or undefined when it can't be read. */
export function probeClaudeVersion(bin: string): string | undefined {
  return /\b(\d+\.\d+\.\d+)\b/.exec(probeOutput(bin, ["--version"]).text)?.[1];
}

function looksSignedIn(text: string): boolean | undefined {
  const lower = text.toLowerCase();
  if (/not logged in|not authenticated|logged out|missing bearer|unauthorized/.test(lower)) return false;
  if (/logged in|authenticated|signed in/.test(lower)) return true;
  return undefined;
}

/**
 * `grok models` says whether Grok Build is signed in ("You are logged in with grok.com." / "You are not authenticated."), and exits 0 either way. Undefined when it says neither.
 * An expired access token prints the signed-out line and is refreshed by that same run, so a signed-out answer is asked again once (`probeAuthenticated`).
 */
export function parseGrokModelsStatus(text: string): boolean | undefined {
  if (/you are logged in/i.test(text)) return true;
  if (/not authenticated|not logged in/i.test(text)) return false;
  return undefined;
}

/** `claude auth status` prints JSON on stdout; warnings may follow on stderr. */
export function parseClaudeAuthStatus(stdout: string, stderr = ""): boolean | undefined {
  try {
    return JSON.parse(stdout.trim()).loggedIn === true;
  } catch {
    const flag = /"loggedIn"\s*:\s*(true|false)/.exec(stdout)?.[1];
    if (flag) return flag === "true";
    return looksSignedIn(`${stdout}\n${stderr}`);
  }
}

const STILL_CHECKING = (label: string) =>
  `${label} is taking a while to answer. Refresh the status in a moment.`;

async function probeAuthenticated(id: StudioProviderId, bin: string): Promise<{ authenticated: boolean; message?: string }> {
  const label = STUDIO_PARTNER_META[id].label;
  if (id === "claude") {
    const result = await probeOutputAsync(bin, ["auth", "status"]);
    if (result.timedOut) return { authenticated: false, message: STILL_CHECKING(label) };
    const signed = parseClaudeAuthStatus(result.stdout, result.stderr);
    return { authenticated: signed === true, message: signed ? undefined : "Claude is installed but not signed in." };
  }
  if (id === "codex") {
    const result = await probeOutputAsync(bin, ["login", "status"], providerEnv({ CODEX_HOME: resolveHearthCodexHome() }));
    if (result.timedOut) return { authenticated: false, message: STILL_CHECKING(label) };
    const status = parseCodexLoginStatus(result.stdout, result.stderr, result.code);
    return { authenticated: status.authenticated, message: status.message };
  }
  if (id === "grok") {
    // An xAI key is a sign-in of its own (`xai.api_key`, `acp-design-adapter.ts`).
    if (process.env.XAI_API_KEY) return { authenticated: true };
    let signed: boolean | undefined;
    const started = Date.now();
    // (asked again only when the first answer came quickly: every partner's status waits for the slowest check)
    for (let attempt = 0; attempt < 2 && signed !== true && (attempt === 0 || Date.now() - started < AUTH_TIMEOUT_MS / 2); attempt += 1) {
      const result = await probeOutputAsync(bin, ["models"]);
      if (result.timedOut) return { authenticated: false, message: STILL_CHECKING(label) };
      const answer = result.code === 0 ? parseGrokModelsStatus(`${result.stdout}\n${result.stderr}`) : undefined;
      if (answer === undefined) break;
      signed = answer;
    }
    // Neither answer: the sign-in is found when the models are read (`provider-controller.ts`), as before.
    return { authenticated: signed === true, message: signed === false ? shell.t("settings.partner.notSignedIn", { partner: label }) : undefined };
  }
  if (id === "cursor") {
    const result = await probeOutputAsync(bin, ["about"]);
    if (result.timedOut) return { authenticated: false, message: STILL_CHECKING(label) };
    const text = `${result.stdout}\n${result.stderr}`;
    const emailLine = text.match(/user email\s+(\S[^\n]*)/i)?.[1]?.trim() ?? "";
    const signed = emailLine.length > 0 && !/^not logged in$/i.test(emailLine) && looksSignedIn(text) !== false;
    return {
      authenticated: signed,
      message: signed ? undefined : "Cursor is installed but not signed in.",
    };
  }
  return { authenticated: false };
}

/**
 * Which design partners are on this computer. Instant: no sign-in check. A program another took over is still reported as it is (its saved conversations go on with it); that it is not
 * picked or offered beside its successor is decided where partners are chosen and listed (`REPLACED_BY` in `@/agent/providers`).
 */
export function findStudioPartners(pathEnv = process.env.PATH ?? ""): (StudioPartnerStatus & { path?: string })[] {
  return STUDIO_PROVIDER_IDS.map((id) => {
    const meta = STUDIO_PARTNER_META[id];
    const resolved = resolvePartnerBinary(id, pathEnv);
    return {
      id,
      label: meta.label,
      bin: meta.bin,
      installed: Boolean(resolved),
      authenticated: false,
      designPath: meta.designPath,
      path: resolved,
    };
  });
}

/** Every design partner on this computer with its sign-in, checked all at once. */
export async function detectStudioPartners(pathEnv = process.env.PATH ?? ""): Promise<StudioPartnerStatus[]> {
  return Promise.all(findStudioPartners(pathEnv).map(async ({ path: resolved, ...partner }) => {
    if (!resolved) return partner;
    const auth = await probeAuthenticated(partner.id, resolved);
    return { ...partner, authenticated: auth.authenticated, message: auth.message };
  }));
}

export async function accountSnapshot(known?: StudioPartnerStatus[]) {
  const partners = known ?? await detectStudioPartners();
  const policy = readAccountPolicy();
  const selectedId = resolvePreferredStudioProvider(partners, policy.provider);
  const selected = selectedId ? partners.find((partner) => partner.id === selectedId) : undefined;
  return {
    mode: policy.mode,
    provider: policy.provider ?? "auto",
    selected: selected?.id ?? null,
    partners,
  };
}
