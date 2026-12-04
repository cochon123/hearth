import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { userDataCodexDir } from "@/desktop/codex";

/**
 * The installer no longer carries Codex (~320 MB unpacked). The desktop app
 * fetches the native CLI from npm into app data on first launch instead.
 * Pinned so every Hearth release talks to the app-server it was tested with.
 */
export const CODEX_VERSION = "0.160.1";

const REGISTRY = "https://registry.npmjs.org";
const VERSION_FILE = "VERSION";
const NEXT_DIR = "codex-cli.next";

export interface CodexTarget {
  /** npm dist-tag suffix, e.g. `linux-x64`. */
  suffix: string;
  triple: string;
  binary: string;
  sidecar: string;
}

export function codexTarget(platform: NodeJS.Platform = process.platform, arch: string = process.arch): CodexTarget {
  const cpu = ({ x64: "x86_64", arm64: "aarch64" } as Record<string, string>)[arch];
  const os = ({ linux: "unknown-linux-musl", win32: "pc-windows-msvc", darwin: "apple-darwin" } as Record<string, string>)[platform];
  if (!cpu || !os) throw new Error(`ChatGPT is not available for ${platform}/${arch}.`);
  const exe = platform === "win32" ? ".exe" : "";
  return {
    suffix: `${platform}-${arch}`,
    triple: `${cpu}-${os}`,
    binary: `codex${exe}`,
    sidecar: `codex-code-mode-host${exe}`,
  };
}

/** Version Hearth downloaded into app data, if any. */
export function installedCodexVersion(userDataDir: string): string | undefined {
  try {
    return fs.readFileSync(path.join(userDataCodexDir(userDataDir), VERSION_FILE), "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Swap in a CLI downloaded during a previous session. Done before anything
 * spawns Codex, because Windows cannot replace a running executable.
 */
export function promoteStagedCodex(userDataDir: string): boolean {
  const staged = path.join(userDataDir, NEXT_DIR);
  if (!fs.existsSync(path.join(staged, VERSION_FILE))) return false;
  const live = userDataCodexDir(userDataDir);
  try {
    fs.rmSync(live, { recursive: true, force: true });
    fs.renameSync(staged, live);
    return true;
  } catch {
    return false;
  }
}

interface DownloadOptions {
  version?: string;
  target?: CodexTarget;
  registry?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/**
 * Download the native Codex CLI into `<userData>/codex-cli`, or into
 * `codex-cli.next` when a copy is already there (it may be running).
 * The npm integrity hash is checked before anything is moved into place.
 * Returns the directory that now holds the new CLI.
 */
export async function downloadCodex(userDataDir: string, options: DownloadOptions = {}): Promise<string> {
  const version = options.version ?? CODEX_VERSION;
  const target = options.target ?? codexTarget();
  const registry = options.registry ?? REGISTRY;
  const doFetch = options.fetchImpl ?? fetch;

  const metaRes = await doFetch(`${registry}/@openai%2fcodex/${version}-${target.suffix}`, { signal: options.signal });
  if (!metaRes.ok) throw new Error(`Could not look up ChatGPT ${version} (${metaRes.status}).`);
  const meta = (await metaRes.json()) as { dist?: { tarball?: string; integrity?: string } };
  const tarball = meta.dist?.tarball;
  const integrity = meta.dist?.integrity;
  if (!tarball || !integrity?.startsWith("sha512-")) throw new Error("ChatGPT download details are incomplete.");

  const res = await doFetch(tarball, { signal: options.signal });
  if (!res.ok || !res.body) throw new Error(`ChatGPT download failed (${res.status}).`);

  fs.mkdirSync(userDataDir, { recursive: true });
  const stage = path.join(userDataDir, `codex-cli.download-${randomBytes(4).toString("hex")}`);
  fs.mkdirSync(stage, { recursive: true, mode: 0o700 });
  try {
    const prefix = `package/vendor/${target.triple}/`;
    const wanted = new Map([
      [`${prefix}bin/${target.binary}`, target.binary],
      [`${prefix}codex/${target.binary}`, target.binary],
      [`${prefix}bin/${target.sidecar}`, target.sidecar],
      [`${prefix}codex/${target.sidecar}`, target.sidecar],
    ]);
    const hash = createHash("sha512");
    const tap = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(res.body as import("node:stream/web").ReadableStream<Uint8Array>),
      tap,
      createGunzip(),
      async (source: AsyncIterable<Buffer>) => {
        await extractTar(source, (name) => {
          const dest = wanted.get(name);
          return dest ? path.join(stage, dest) : undefined;
        });
      },
    );
    if (`sha512-${hash.digest("base64")}` !== integrity) {
      throw new Error("The ChatGPT download was damaged. Hearth will try again next time.");
    }
    if (!fs.existsSync(path.join(stage, target.binary))) {
      throw new Error(`The ChatGPT download has no ${target.binary} for this computer.`);
    }
    for (const name of [target.binary, target.sidecar]) {
      try {
        fs.chmodSync(path.join(stage, name), 0o755);
      } catch {
        /* windows, or no sidecar in this release */
      }
    }
    fs.writeFileSync(path.join(stage, VERSION_FILE), `${version}\n`);

    const live = userDataCodexDir(userDataDir);
    const dest = fs.existsSync(live) ? path.join(userDataDir, NEXT_DIR) : live;
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(stage, dest);
    return dest;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

/** Minimal streaming ustar reader: writes only the entries `pick` maps to a path. */
export async function extractTar(
  source: AsyncIterable<Buffer>,
  pick: (name: string) => string | undefined,
): Promise<void> {
  const reader = new ChunkReader(source[Symbol.asyncIterator]());
  let longName: string | undefined;
  for (;;) {
    const header = await reader.read(512);
    if (!header || header.every((byte) => byte === 0)) break;
    const size = parseOctal(header.subarray(124, 136));
    const type = String.fromCharCode(header[156] || 48);
    const padded = Math.ceil(size / 512) * 512;
    if (type === "L" || type === "x") {
      const body = await reader.read(padded);
      if (!body) break;
      const text = body.subarray(0, size).toString("utf8");
      longName = type === "L" ? text.split("\0")[0]! : /(?:^|\n)\d+ path=([^\n]*)\n/.exec(text)?.[1] ?? longName;
      continue;
    }
    const name = longName ?? tarPath(header);
    longName = undefined;
    const dest = type === "0" || type === "\0" ? pick(name) : undefined;
    if (!dest) {
      await reader.skip(padded);
      continue;
    }
    const file = await fs.promises.open(dest, "w", 0o755);
    try {
      for await (const part of reader.take(size)) await file.write(part);
    } finally {
      await file.close();
    }
    await reader.skip(padded - size);
  }
  // Drain the end-of-archive padding so the caller's hash covers every byte.
  await reader.drain();
}

function tarPath(header: Buffer): string {
  const field = (start: number, end: number) => header.subarray(start, end).toString("utf8").split("\0")[0]!;
  const name = field(0, 100);
  const prefix = header.subarray(257, 263).toString("latin1").startsWith("ustar") ? field(345, 500) : "";
  return prefix ? `${prefix}/${name}` : name;
}

function parseOctal(field: Buffer): number {
  const text = field.toString("latin1").replace(/[\0 ]+$/g, "").trim();
  return text ? parseInt(text, 8) : 0;
}

class ChunkReader {
  private buffer: Buffer = Buffer.alloc(0);
  constructor(private readonly iterator: AsyncIterator<Buffer>) {}

  private async pull(): Promise<boolean> {
    const next = await this.iterator.next();
    if (next.done) return false;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, next.value]) : next.value;
    return true;
  }

  async read(size: number): Promise<Buffer | undefined> {
    while (this.buffer.length < size) if (!(await this.pull())) return undefined;
    const out = this.buffer.subarray(0, size);
    this.buffer = this.buffer.subarray(size);
    return out;
  }

  async *take(size: number): AsyncGenerator<Buffer> {
    let left = size;
    while (left > 0) {
      if (!this.buffer.length && !(await this.pull())) throw new Error("The ChatGPT download ended early.");
      const part = this.buffer.subarray(0, left);
      this.buffer = this.buffer.subarray(part.length);
      left -= part.length;
      yield part;
    }
  }

  async skip(size: number): Promise<void> {
    const parts = this.take(size);
    while (!(await parts.next()).done) {
      /* discard */
    }
  }

  async drain(): Promise<void> {
    this.buffer = Buffer.alloc(0);
    while (await this.pull()) this.buffer = Buffer.alloc(0);
  }
}
