import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import { userDataCodexDir } from "./codex";
import { codexTarget, downloadCodex, installedCodexVersion, promoteStagedCodex } from "./codex-download";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-codex-dl-"));
  dirs.push(dir);
  return dir;
}

function tarEntry(name: string, body: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write("0000755\0", 100);
  header.write("0000000\0", 108);
  header.write("0000000\0", 116);
  header.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
  header.write("00000000000\0", 136);
  header.write("0", 156);
  header.write("ustar\0", 257);
  header.write("00", 263);
  header.fill(" ", 148, 156);
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

function fakeRegistry(tgz: Buffer, integrity = `sha512-${createHash("sha512").update(tgz).digest("base64")}`) {
  const requests: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith(".tgz")) return new Response(new Uint8Array(tgz));
    return Response.json({ dist: { tarball: "https://registry.test/codex.tgz", integrity } });
  }) as typeof fetch;
  return { fetchImpl, requests };
}

const target = codexTarget("linux", "x64");
const prefix = `package/vendor/${target.triple}`;
const big = Buffer.alloc(70_000, 7);

function codexTarball(): Buffer {
  return gzipSync(
    Buffer.concat([
      tarEntry("package/package.json", Buffer.from("{}")),
      tarEntry(`${prefix}/bin/codex`, big),
      tarEntry(`${prefix}/codex-resources/voice/bin/codex-voice-host`, Buffer.from("skip me")),
      tarEntry(`${prefix}/bin/codex-code-mode-host`, Buffer.from("sidecar")),
      Buffer.alloc(1024),
    ]),
  );
}

describe("on-demand ChatGPT download", () => {
  it("maps platforms to Codex's npm builds", () => {
    expect(codexTarget("win32", "x64")).toMatchObject({ suffix: "win32-x64", triple: "x86_64-pc-windows-msvc", binary: "codex.exe" });
    expect(codexTarget("linux", "arm64").triple).toBe("aarch64-unknown-linux-musl");
    expect(() => codexTarget("linux", "ia32")).toThrow(/not available/);
  });

  it("installs only the CLI and its sidecar into app data", async () => {
    const userData = tempDir();
    const { fetchImpl, requests } = fakeRegistry(codexTarball());
    const dest = await downloadCodex(userData, { version: "9.9.9", target, fetchImpl, registry: "https://registry.test" });

    expect(requests[0]).toBe("https://registry.test/@openai%2fcodex/9.9.9-linux-x64");
    expect(dest).toBe(userDataCodexDir(userData));
    expect(fs.readFileSync(path.join(dest, "codex")).equals(big)).toBe(true);
    expect(fs.readFileSync(path.join(dest, "codex-code-mode-host"), "utf8")).toBe("sidecar");
    expect(fs.readdirSync(dest).sort()).toEqual(["VERSION", "codex", "codex-code-mode-host"]);
    expect(installedCodexVersion(userData)).toBe("9.9.9");
    expect(fs.readdirSync(userData)).toEqual(["codex-cli"]);
  });

  it("rejects a download whose hash does not match and leaves nothing behind", async () => {
    const userData = tempDir();
    const { fetchImpl } = fakeRegistry(codexTarball(), `sha512-${Buffer.alloc(64).toString("base64")}`);
    await expect(downloadCodex(userData, { target, fetchImpl })).rejects.toThrow(/damaged/);
    expect(fs.readdirSync(userData)).toEqual([]);
  });

  it("stages a refresh beside a copy that may be running, then swaps it in", async () => {
    const userData = tempDir();
    const live = userDataCodexDir(userData);
    fs.mkdirSync(live);
    fs.writeFileSync(path.join(live, "VERSION"), "0.1.0\n");
    const { fetchImpl } = fakeRegistry(codexTarball());
    const dest = await downloadCodex(userData, { version: "9.9.9", target, fetchImpl });

    expect(dest).toBe(path.join(userData, "codex-cli.next"));
    expect(installedCodexVersion(userData)).toBe("0.1.0");
    expect(promoteStagedCodex(userData)).toBe(true);
    expect(installedCodexVersion(userData)).toBe("9.9.9");
    expect(promoteStagedCodex(userData)).toBe(false);
  });
});
