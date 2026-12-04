/**
 * ChatGPT on the person's computer, for the desktop app: getting it there, saying what state it is in, and signing in. Installers no longer carry it: Hearth fetches it into the app's data folder the first time
 * it opens on a computer without it, stages a newer copy when its own is older than the version this release was tested with, and goes on trying while the computer is offline. Signing in is ChatGPT's own login,
 * started and watched; Hearth never reads or copies a token.
 *
 * Nothing here needs a window or Electron (the data folder, the way to open a link, whether Hearth is closing, and what to tell once ChatGPT arrives are given), so it can be run and tested alone.
 */
import path from "node:path";
import type { CodexStatus } from "../src/desktop/bridge";
import { firstOpenableHttpUrl } from "../src/agent/host/cli-design-adapter";
import { isolatedHearthCodexHome, resolveHearthCodexHome } from "../src/agent/host/codex-home";
import { providerEnv } from "../src/agent/host/provider-env";
import {
  getCodexStatusForBin,
  launchCodexLogin,
  missingCodexMessage,
  resolveCodexExecutable,
  userDataCodexDir,
} from "../src/desktop/codex";
import { CODEX_VERSION, downloadCodex, installedCodexVersion } from "../src/desktop/codex-download";
import { redactHttpUrls } from "./agent-boot";

/** How long after a failed download it is tried again. */
export const CHATGPT_RETRY_MS = 30_000;

export interface ChatGptOptions {
  /** The app's data folder. */
  userData: () => string;
  /** Hearth is closing: a failed download is not tried again. */
  closing: () => boolean;
  /** ChatGPT arrived on a computer that had none: whatever runs the AI connects to it now. */
  connect: () => Promise<void> | undefined;
  /** Open a link in the person's browser. */
  openExternal: (url: string) => Promise<void>;
  /** What the outside world is, so that nothing here needs the network or this machine's own ChatGPT to be tested. */
  deps?: Partial<{
    resolveBin: (userData: string) => string | undefined;
    download: (userData: string) => Promise<unknown>;
    installedVersion: (userData: string) => string | undefined;
    launchLogin: typeof launchCodexLogin;
    statusForBin: typeof getCodexStatusForBin;
  }>;
  retryMs?: number;
}

export class ChatGpt {
  private download: Promise<string | undefined> | undefined;
  private downloadFailed = false;
  private retryTimer: NodeJS.Timeout | undefined;
  private loginAbort: AbortController | undefined;

  constructor(private readonly options: ChatGptOptions) {}

  private get deps() {
    return {
      resolveBin: (userData: string) => resolveCodexExecutable({ userDataDir: userData }),
      download: (userData: string) => downloadCodex(userData),
      installedVersion: installedCodexVersion,
      launchLogin: launchCodexLogin,
      statusForBin: getCodexStatusForBin,
      ...this.options.deps,
    };
  }

  /** ChatGPT's own folder for what it keeps (its sign-in among it), apart from any other copy on the computer. */
  home(): string {
    return resolveHearthCodexHome(undefined, isolatedHearthCodexHome(this.options.userData()));
  }

  /** What ChatGPT is run with: Hearth's folder, and nothing of Hearth's own secrets. */
  env(): NodeJS.ProcessEnv {
    return providerEnv({ CODEX_HOME: this.home() });
  }

  /** Where ChatGPT is on this computer, or undefined where it is not. */
  bin(): string | undefined {
    return this.deps.resolveBin(this.options.userData());
  }

  /**
   * Make sure ChatGPT is on the computer: the copy that is there (Hearth's own at the version this release was tested with, or the person's own), else a download. A download that fails is tried again every
   * `retryMs` until it works or Hearth closes, so ChatGPT appears once the connection is back without asking anyone to restart. Asked again while one is running, it is the same run.
   */
  ensure(): Promise<string | undefined> {
    this.download ??= (async () => {
      const userData = this.options.userData();
      const bin = this.bin();
      const ownCopy = bin !== undefined && path.resolve(path.dirname(bin)) === path.resolve(userDataCodexDir(userData));
      if (bin && (!ownCopy || this.deps.installedVersion(userData) === CODEX_VERSION)) return bin;
      try {
        await this.deps.download(userData);
      } catch (err) {
        console.error("Hearth could not download ChatGPT:", err instanceof Error ? err.message : err);
        this.download = undefined;
        // Offline first launch: keep trying so ChatGPT appears once the connection is back, without asking anyone to restart Hearth.
        this.downloadFailed = !bin;
        if (!this.options.closing()) {
          clearTimeout(this.retryTimer);
          this.retryTimer = setTimeout(() => void this.ensure(), this.options.retryMs ?? CHATGPT_RETRY_MS);
          this.retryTimer.unref();
        }
        return bin;
      }
      this.downloadFailed = false;
      if (bin) return bin;
      await this.options.connect();
      return this.bin();
    })();
    return this.download;
  }

  /** Hearth is going: a sign-in still being watched is let go. */
  stopLogin(): void {
    this.loginAbort?.abort();
  }

  /**
   * What the studio is told of ChatGPT: what the AI host says where it has ChatGPT; otherwise, while it is being fetched, or could not be, a sentence that says so; otherwise what ChatGPT says of its own sign-in.
   */
  async status(fromHost: CodexStatus | undefined): Promise<CodexStatus> {
    if (fromHost?.installed) return fromHost;
    const bin = this.bin();
    if (!bin && (this.download || this.downloadFailed)) {
      return {
        installed: false,
        authenticated: false,
        authMethod: "none",
        message: this.downloadFailed
          ? "Hearth couldn’t get ChatGPT ready. Check the internet connection — it keeps trying by itself."
          : "Hearth is getting ChatGPT ready on this computer. This takes a minute the first time.",
      } satisfies CodexStatus;
    }
    return fromHost ?? this.deps.statusForBin(bin);
  }

  /**
   * Start ChatGPT's own sign-in (in the browser, or with a code) and say how it went. A sign-in started before is let go. Links ChatGPT prints are opened for the person and are not kept in what is said back.
   */
  async login(options?: { deviceAuth?: boolean }): Promise<CodexStatus> {
    const bin = this.bin() ?? (await this.ensure());
    if (!bin) {
      return {
        installed: false,
        authenticated: false,
        authMethod: "none",
        message: missingCodexMessage(),
      } satisfies CodexStatus;
    }
    this.loginAbort?.abort();
    this.loginAbort = new AbortController();
    const launched = await this.deps.launchLogin(bin, {
      deviceAuth: Boolean(options?.deviceAuth),
      signal: this.loginAbort.signal,
      env: this.env(),
    });
    const loginUrl = firstOpenableHttpUrl(launched.output);
    if (loginUrl) {
      try {
        await this.options.openExternal(loginUrl);
      } catch {
        /* renderer still shows the status message */
      }
    }
    if (launched.earlyError) {
      return {
        installed: true,
        authenticated: false,
        authMethod: "none",
        message: redactHttpUrls(launched.earlyError).slice(0, 800),
      } satisfies CodexStatus;
    }
    const snippet = redactHttpUrls(launched.output.trim()).slice(0, 800);
    const status = await this.deps.statusForBin(bin);
    const flow = options?.deviceAuth
      ? "Device-code login was started. Complete it in the terminal/browser using the code Codex printed — Hearth does not copy tokens."
      : "Codex login was started. A browser window should open for ChatGPT. If nothing opens, use device-code login. Hearth does not read or copy tokens.";
    return {
      ...status,
      message: [flow, snippet, status.message].filter(Boolean).join(" "),
    } satisfies CodexStatus;
  }
}
