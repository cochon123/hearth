// ChatGPT on the person's computer, for the desktop app: fetched when it is not there, what is said of it meanwhile, and its sign-in. The download, the lookup of the program and the login are the test's own, so that
// nothing here needs the network or whatever ChatGPT this machine has.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CodexStatus } from "../src/desktop/bridge";
import { CODEX_VERSION } from "../src/desktop/codex-download";
import { missingCodexMessage } from "../src/desktop/codex";
import { ChatGpt, type ChatGptOptions } from "./chatgpt";

const USER_DATA = path.join("/tmp", "hearth-chatgpt-test-data");
const OWN = path.join(USER_DATA, "codex-cli", "codex");
const PERSONS = path.join("/usr/local/bin", "codex");
const ready: CodexStatus = { installed: true, authenticated: true, authMethod: "chatgpt", message: "Logged in using ChatGPT" };

describe("ChatGPT on the person's computer", () => {
  let found: string | undefined;
  let version: string | undefined;
  let downloads: number;
  let connects: number;
  let closing: boolean;
  let opened: string[];
  let downloadResult: () => Promise<unknown>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    warn = vi.spyOn(console, "error").mockImplementation(() => undefined);
    found = undefined;
    version = undefined;
    downloads = 0;
    connects = 0;
    closing = false;
    opened = [];
    // (a download that works puts ChatGPT where Hearth keeps its own)
    downloadResult = async () => { found = OWN; version = CODEX_VERSION; };
  });
  afterEach(() => vi.useRealTimers());

  const make = (extra: Partial<ChatGptOptions> & { deps?: ChatGptOptions["deps"] } = {}) => new ChatGpt({
    userData: () => USER_DATA,
    closing: () => closing,
    connect: async () => { connects += 1; },
    openExternal: async (url) => { opened.push(url); },
    retryMs: 20,
    ...extra,
    deps: {
      resolveBin: () => found,
      installedVersion: () => version,
      download: async () => { downloads += 1; return downloadResult(); },
      statusForBin: async (bin) => (bin ? ready : { installed: false, authenticated: false, authMethod: "none", message: missingCodexMessage() }),
      ...extra.deps,
    },
  });

  describe("being on the computer", () => {
    it("uses the copy the person already has, and fetches nothing", async () => {
      found = PERSONS;
      await expect(make().ensure()).resolves.toBe(PERSONS);
      expect(downloads).toBe(0);
    });

    it("uses its own copy when it is the version this release was tested with, and fetches nothing", async () => {
      found = OWN;
      version = CODEX_VERSION;
      await expect(make().ensure()).resolves.toBe(OWN);
      expect(downloads).toBe(0);
    });

    it("stages a newer copy when its own is older, and goes on with the one that is there", async () => {
      found = OWN;
      version = "0.1.0";
      downloadResult = async () => undefined;
      await expect(make().ensure()).resolves.toBe(OWN);
      expect(downloads).toBe(1);
      expect(connects, "it was there: nothing to connect").toBe(0);
    });

    it("fetches it when there is none, tells whatever runs the AI to connect, and gives the place it arrived", async () => {
      await expect(make().ensure()).resolves.toBe(OWN);
      expect(downloads).toBe(1);
      expect(connects).toBe(1);
    });

    it("is one download for everyone who asks while it runs, and is done once it has worked", async () => {
      // (a download takes time: those who ask meanwhile find it running, not finished)
      downloadResult = async () => { await new Promise((resolve) => setTimeout(resolve, 15)); found = OWN; version = CODEX_VERSION; };
      const chatgpt = make();
      const asked = await Promise.all([chatgpt.ensure(), chatgpt.ensure(), chatgpt.ensure()]);
      expect(asked).toEqual([OWN, OWN, OWN]);
      expect(downloads).toBe(1);
      await chatgpt.ensure();
      expect(downloads, "the answer is kept").toBe(1);
    });
  });

  describe("without a connection", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      downloadResult = async () => { throw new Error("offline"); };
    });

    it("says so and keeps trying by itself, and ChatGPT appears when the connection is back", async () => {
      const chatgpt = make();
      await expect(chatgpt.ensure()).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalled();
      await expect(chatgpt.status(undefined)).resolves.toMatchObject({ installed: false, message: expect.stringContaining("couldn’t get ChatGPT ready") });
      // the connection is back: the next try is the one that works
      downloadResult = async () => { found = OWN; version = CODEX_VERSION; };
      await vi.advanceTimersByTimeAsync(20);
      expect(downloads).toBe(2);
      expect(connects).toBe(1);
      await expect(chatgpt.status(undefined)).resolves.toEqual(ready);
      await vi.advanceTimersByTimeAsync(200);
      expect(downloads, "and it stops trying").toBe(2);
    });

    it("tries again and again while it is offline, not once", async () => {
      await make().ensure();
      await vi.advanceTimersByTimeAsync(20 * 5);
      expect(downloads).toBe(6);
    });

    it("does not try again once Hearth is closing", async () => {
      closing = true;
      await make().ensure();
      await vi.advanceTimersByTimeAsync(500);
      expect(downloads).toBe(1);
    });

    it("stops trying where Hearth starts closing while it waits to try again", async () => {
      await make().ensure();
      await vi.advanceTimersByTimeAsync(20);
      expect(downloads).toBe(2);
      closing = true;
      await vi.advanceTimersByTimeAsync(20);
      expect(downloads, "that try failed, and was the last").toBe(3);
      await vi.advanceTimersByTimeAsync(500);
      expect(downloads).toBe(3);
    });

    it("does not remember a failure it had while a copy was there, once the copy is gone", async () => {
      found = OWN;
      version = "0.1.0";
      const chatgpt = make();
      await chatgpt.ensure();
      found = undefined;
      await expect(chatgpt.status(undefined)).resolves.toMatchObject({ installed: false, message: missingCodexMessage() });
    });

    it("goes on with the copy the person has where it cannot fetch its own, and does not say it failed", async () => {
      found = OWN;
      version = "0.1.0";
      const chatgpt = make();
      await expect(chatgpt.ensure()).resolves.toBe(OWN);
      await expect(chatgpt.status(undefined)).resolves.toEqual(ready);
    });
  });

  describe("what is said of it", () => {
    it("is what the AI host says, once the host has ChatGPT", async () => {
      const fromHost: CodexStatus = { installed: true, authenticated: false, authMethod: "none", message: "from the host" };
      await expect(make().status(fromHost)).resolves.toBe(fromHost);
    });

    it("says it is being fetched while it is, and never that it is missing", async () => {
      let release!: () => void;
      downloadResult = () => new Promise<void>((resolve) => { release = () => { found = OWN; resolve(); }; });
      const chatgpt = make();
      const ensuring = chatgpt.ensure();
      await expect(chatgpt.status(undefined)).resolves.toMatchObject({ installed: false, message: expect.stringContaining("getting ChatGPT ready") });
      release();
      await ensuring;
    });

    it("is what ChatGPT says of its own sign-in where it is on the computer and nothing is being fetched", async () => {
      found = PERSONS;
      await expect(make().status(undefined)).resolves.toEqual(ready);
    });

    it("says it is not set up where it is not, and nothing has been tried", async () => {
      await expect(make().status(undefined)).resolves.toMatchObject({ installed: false, message: missingCodexMessage() });
    });

    it("is the host's own word where it has one and says ChatGPT is not there, when nothing is being fetched (the host may know why)", async () => {
      const notThere: CodexStatus = { installed: false, authenticated: false, authMethod: "none", message: "host" };
      await expect(make().status(notThere)).resolves.toBe(notThere);
    });
  });

  describe("its own folder", () => {
    let stateDir: string;
    beforeEach(() => {
      stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-chatgpt-state-"));
      vi.stubEnv("HEARTH_STATE_DIR", stateDir);
      vi.stubEnv("HEARTH_CODEX_HOME", "");
      vi.stubEnv("HEARTH_DAEMON_TOKEN", "daemon-secret-do-not-leak");
    });
    afterEach(() => fs.rmSync(stateDir, { recursive: true, force: true }));

    it("is Hearth's own folder in the app's data when the account is Hearth's, and ChatGPT is run with nothing of Hearth's secrets", () => {
      fs.writeFileSync(path.join(stateDir, "codex-policy.json"), JSON.stringify({ mode: "hearth", provider: "codex" }));
      const chatgpt = make();
      expect(chatgpt.home()).toBe(path.join(USER_DATA, "codex-home"));
      const env = chatgpt.env();
      expect(env.CODEX_HOME).toBe(path.join(USER_DATA, "codex-home"));
      expect(env.HEARTH_DAEMON_TOKEN).toBeUndefined();
    });

    it("is the person's own ChatGPT folder when the account is the person's", () => {
      fs.writeFileSync(path.join(stateDir, "codex-policy.json"), JSON.stringify({ mode: "machine", provider: "codex" }));
      expect(make().home()).toBe(path.join(os.homedir(), ".codex"));
    });
  });

  describe("signing in", () => {
    const launch = (result: { earlyError?: string; output: string }) => {
      const calls: { bin: string; deviceAuth: boolean; signal: AbortSignal; home: string | undefined }[] = [];
      const launchLogin: NonNullable<NonNullable<ChatGptOptions["deps"]>["launchLogin"]> = async (bin, options) => {
        calls.push({ bin, deviceAuth: Boolean(options?.deviceAuth), signal: options!.signal!, home: options?.env?.CODEX_HOME });
        return result;
      };
      return { calls, launchLogin };
    };

    it("says plainly that ChatGPT is not there where it cannot be fetched either", async () => {
      downloadResult = async () => { throw new Error("offline"); };
      await expect(make().login()).resolves.toMatchObject({ installed: false, authenticated: false, message: missingCodexMessage() });
    });

    it("fetches it first where it is not there, and then signs in", async () => {
      const { calls, launchLogin } = launch({ output: "" });
      const status = await make({ deps: { launchLogin } }).login();
      expect(downloads).toBe(1);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ bin: OWN, deviceAuth: false });
      expect(status.message).toContain("A browser window should open for ChatGPT");
    });

    it("signs in in ChatGPT's folder, in the browser or with a code", async () => {
      found = PERSONS;
      const { calls, launchLogin } = launch({ output: "" });
      const chatgpt = make({ deps: { launchLogin } });
      await chatgpt.login();
      const withCode = await chatgpt.login({ deviceAuth: true });
      expect(calls.map((call) => call.deviceAuth)).toEqual([false, true]);
      expect(calls.every((call) => call.home === chatgpt.home())).toBe(true);
      expect(withCode.message).toContain("Device-code login was started");
    });

    it("opens the link ChatGPT prints for the person, and does not keep the link in what it says back", async () => {
      found = PERSONS;
      const { launchLogin } = launch({ output: "Open https://auth.example.test/device?code=ABCD-1234 to sign in" });
      const status = await make({ deps: { launchLogin } }).login();
      expect(opened).toEqual(["https://auth.example.test/device?code=ABCD-1234"]);
      expect(status.message).not.toContain("auth.example.test");
      expect(status.message).toContain("a sign-in link");
    });

    it("is not stopped by a browser that will not open", async () => {
      found = PERSONS;
      const { launchLogin } = launch({ output: "Open https://auth.example.test/x" });
      const status = await make({ openExternal: async () => { throw new Error("no browser"); }, deps: { launchLogin } }).login();
      expect(status).toMatchObject({ installed: true, authenticated: true });
    });

    it("says what went wrong where ChatGPT stopped at once, without the link and in at most 800 letters", async () => {
      found = PERSONS;
      const { launchLogin } = launch({ earlyError: `failed at https://auth.example.test/z ${"x".repeat(2000)}`, output: "" });
      const status = await make({ deps: { launchLogin } }).login();
      expect(status).toMatchObject({ installed: true, authenticated: false, authMethod: "none" });
      expect(status.message).not.toContain("auth.example.test");
      expect(status.message!.length).toBeLessThanOrEqual(800);
    });

    it("lets a sign-in go when another is started, and when Hearth stops", async () => {
      found = PERSONS;
      const { calls, launchLogin } = launch({ output: "" });
      const chatgpt = make({ deps: { launchLogin } });
      await chatgpt.login();
      await chatgpt.login();
      expect(calls[0]!.signal.aborted, "the first").toBe(true);
      expect(calls[1]!.signal.aborted).toBe(false);
      chatgpt.stopLogin();
      expect(calls[1]!.signal.aborted).toBe(true);
    });
  });
});
