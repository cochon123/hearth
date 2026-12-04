import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import net from "node:net";
export const PROTOCOL = "yardstick-2";
export const root = path.resolve(import.meta.dirname, "../..");
export const cache = path.resolve(
  process.env.HEARTH_YARDSTICK_DIR ||
    path.join(os.homedir(), ".cache/hearth-yardstick"),
);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const reason = (e) => (e instanceof Error ? e.message : String(e));
export const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
export async function json(p) {
  return JSON.parse(await fs.readFile(p, "utf8"));
}
export async function save(p, value) {
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, JSON.stringify(value, null, 2) + "\n");
}
export async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  return (
    await Promise.all(
      entries
        .filter(
          (e) => !["node_modules", ".git", ".next", "dist"].includes(e.name),
        )
        .map((e) =>
          e.isDirectory()
            ? walk(path.join(dir, e.name))
            : e.isFile()
              ? [path.join(dir, e.name)]
              : [],
        ),
    )
  ).flat();
}
const owned = new Set();
const cleanups = [];
export function onCleanup(fn) {
  cleanups.push(fn);
  return () => {
    const index = cleanups.indexOf(fn);
    if (index >= 0) cleanups.splice(index, 1);
  };
}
export function spawnOwned(command, args, options = {}) {
  const supervisor = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "supervise.mjs"), command, ...args],
    {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      stdio: ["ignore", options.out ?? "ignore", options.err ?? "ignore", "ipc"],
    },
  );
  owned.add(supervisor);
  supervisor.once("exit", () => owned.delete(supervisor));
  return supervisor;
}
export async function stop(supervisor) {
  if (!supervisor?.pid || supervisor.exitCode != null) return;
  try {
    process.kill(supervisor.pid, "SIGTERM");
  } catch {
    /* already stopped */
  }
  const exited = await Promise.race([
    new Promise((resolve) => supervisor.once("exit", () => resolve(true))),
    sleep(8000).then(() => false),
  ]);
  if (!exited) {
    try {
      process.kill(supervisor.pid, "SIGKILL");
    } catch {
      /* already stopped */
    }
    await Promise.race([
      new Promise((resolve) => supervisor.once("exit", () => resolve(true))),
      sleep(1000),
    ]);
  }
  owned.delete(supervisor);
}
let cancellationInstalled = false;
export function installCancellation() {
  if (cancellationInstalled) return;
  cancellationInstalled = true;
  const cancel = async (signal) => {
    for (const child of [...owned]) await stop(child);
    for (const fn of [...cleanups]) {
      try {
        await fn();
      } catch {
        /* still leave */
      }
    }
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", () => void cancel("SIGINT"));
  process.once("SIGTERM", () => void cancel("SIGTERM"));
}
export async function run(cmd, args, cwd, log, env = {}, timeout = 1200000) {
  const start = performance.now();
  const handle = await fs.open(log, "w");
  const child = spawnOwned(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    out: handle.fd,
    err: handle.fd,
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void stop(child);
  }, timeout);
  try {
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", resolve);
    });
    return { ms: performance.now() - start, code, timedOut, log };
  } finally {
    clearTimeout(timer);
    await stop(child);
    await handle.close();
  }
}
export async function port() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const p = s.address().port;
  await new Promise((r) => s.close(r));
  return p > 5200 ? p : port();
}
export async function until(fn, timeout = 60000, description = "condition") {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = reason(e);
    }
    await sleep(200);
  }
  throw new Error(`Timed out: ${description}${last ? ` (${last})` : ""}`);
}
export async function toolFingerprint() {
  const hash = crypto.createHash("sha256");
  hash.update(PROTOCOL);
  const files = (await walk(path.join(root, "tools/yardstick")))
    .filter((p) => /\.(?:mjs|json|ttf)$/.test(p))
    .sort();
  for (const file of files) {
    hash.update(path.relative(root, file));
    hash.update(await fs.readFile(file));
  }
  return hash.digest("hex");
}
export function externalShare(systemBusy, own, total) {
  if (!(total > 0)) return 0;
  return Math.max(0, (systemBusy - own) / total);
}
function procStat() {
  const fields = readFileSync("/proc/stat", "utf8")
    .split("\n")[0]
    .trim()
    .split(/\s+/)
    .slice(1)
    .map(Number);
  const idle = fields[3] + (fields[4] || 0);
  const total = fields.reduce((sum, value) => sum + value, 0);
  return { idle, total, busy: total - idle };
}
function treeTicks(rootPid) {
  const stats = new Map();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    let text;
    try {
      text = readFileSync(`/proc/${entry}/stat`, "utf8");
    } catch {
      continue;
    }
    const rest = text.slice(text.lastIndexOf(")") + 2).split(" ");
    stats.set(Number(entry), {
      ppid: Number(rest[1]),
      ticks:
        Number(rest[11]) +
        Number(rest[12]) +
        Number(rest[13]) +
        Number(rest[14]),
    });
  }
  const children = new Map();
  for (const [pid, info] of stats) {
    const list = children.get(info.ppid) || [];
    list.push(pid);
    children.set(info.ppid, list);
  }
  let sum = 0;
  const stack = [rootPid];
  const seen = new Set();
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    sum += stats.get(pid)?.ticks || 0;
    for (const child of children.get(pid) || []) stack.push(child);
  }
  return sum;
}
export async function machineLoad() {
  let systemBefore = null;
  let ownBefore = 0;
  try {
    systemBefore = procStat();
    ownBefore = treeTicks(process.pid);
  } catch {
    systemBefore = null;
  }
  const before = os.cpus().map((cpu) => ({ ...cpu.times }));
  await sleep(250);
  const after = os.cpus();
  let idle = 0;
  let total = 0;
  for (let i = 0; i < before.length; i++) {
    const keys = ["user", "nice", "sys", "idle", "irq"];
    for (const key of keys) total += after[i].times[key] - before[i][key];
    idle += after[i].times.idle - before[i].idle;
  }
  let gpu = null;
  let gpuReason = null;
  try {
    const text = execFileSync(
      "nvidia-smi",
      ["--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
      { encoding: "utf8", timeout: 5000 },
    ).trim();
    const value = Number(text.split("\n")[0]);
    gpu = Number.isFinite(value) ? value / 100 : null;
    if (gpu == null) gpuReason = "Graphics load was not a number";
  } catch {
    gpuReason = "Graphics load is not available on this machine";
  }
  let freeMemory = os.freemem();
  try {
    const info = await fs.readFile("/proc/meminfo", "utf8");
    const available = info.match(/MemAvailable:\s+(\d+)/);
    if (available) freeMemory = Number(available[1]) * 1024;
  } catch {
    /* freemem remains the fallback */
  }
  const cores = after.length || 1;
  const load = os.loadavg()[0];
  const cpu = total > 0 ? 1 - idle / total : 0;
  let external = cpu;
  if (systemBefore) {
    try {
      const systemAfter = procStat();
      const own = Math.max(0, treeTicks(process.pid) - ownBefore);
      const span = systemAfter.total - systemBefore.total;
      external = externalShare(systemAfter.busy - systemBefore.busy, own, span);
    } catch {
      external = cpu;
    }
  }
  const busy =
    external > 0.5 ||
    load > cores * 0.75 ||
    freeMemory < 2 * 1024 ** 3 ||
    (gpu != null && gpu > 0.5 && external > 0.25);
  return {
    cpu,
    external,
    load,
    cores,
    freeMemory,
    gpu,
    gpuReason,
    busy,
    host: after[0]?.model || os.arch(),
  };
}
export async function waitForQuiet(log = () => {}, timeout = 30 * 60 * 1000) {
  const end = Date.now() + timeout;
  let last = await machineLoad();
  while (last.busy && Date.now() < end) {
    log(
      `Waiting for a quiet machine: other work ${((last.external ?? last.cpu) * 100).toFixed(0)}%, processor ${(last.cpu * 100).toFixed(0)}%, load ${last.load.toFixed(2)} of ${last.cores}, free memory ${(last.freeMemory / 1024 ** 3).toFixed(1)} GB${last.gpu == null ? "" : `, graphics ${(last.gpu * 100).toFixed(0)}%`}`,
    );
    await sleep(20000);
    last = await machineLoad();
  }
  return last.busy
    ? {
        ...last,
        valid: false,
        reason:
          "The machine stayed busy, so timings from this run are not comparable.",
      }
    : { ...last, valid: true, reason: null };
}
export function timeBatch(work, minimumMs = 200, now = () => performance.now()) {
  work();
  let count = 0;
  const start = now();
  let elapsed = 0;
  do {
    work();
    count += 1;
    elapsed = now() - start;
  } while (elapsed < minimumMs && count < 20000);
  return { mean: count ? elapsed / count : null, count, elapsed };
}
export function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}
export function keepSample(samples) {
  return !samples.some((sample) => sample?.busy);
}
export async function watchLoad(fn) {
  let stop = false;
  const samples = [];
  const watching = (async () => {
    while (!stop) samples.push(await machineLoad());
  })();
  try {
    return { value: await fn(), samples };
  } finally {
    stop = true;
    await watching;
  }
}
export function rememberLoad(result, taken) {
  if (taken.valid) {
    result.loads = [...(result.loads || []), ...taken.samples];
    result.load = { ...taken.samples.at(-1), valid: true, reason: null };
  } else if (!result.load?.valid)
    result.load = { valid: false, reason: taken.reason };
}
export async function retakeUntilQuiet(fn, log = () => {}, timeout = 30 * 60 * 1000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const gate = await waitForQuiet(log, Math.max(0, end - Date.now()));
    if (!gate.valid)
      return { valid: false, reason: gate.reason, value: null, samples: [gate] };
    const watched = await watchLoad(fn);
    const busy = watched.samples.find((sample) => sample.busy);
    if (!busy)
      return {
        valid: true,
        value: watched.value,
        samples: [gate, ...watched.samples],
        reason: null,
      };
    log(
      `Discarding a sample taken under load (other work ${((busy.external ?? busy.cpu) * 100).toFixed(0)}%, processor ${(busy.cpu * 100).toFixed(0)}%, load ${busy.load.toFixed(2)} of ${busy.cores}).`,
    );
  }
  return {
    valid: false,
    reason:
      "The machine stayed busy while this was being timed, so the sample was discarded.",
    value: null,
    samples: [],
  };
}
export async function releaseAbandonedLocks() {
  const entries = await fs.readdir(cache).catch(() => []);
  for (const name of entries) {
    if (!name.startsWith("measure-") || !name.endsWith(".lock")) continue;
    const file = path.join(cache, name);
    const info = await json(file).catch(() => null);
    if (processAlive(info?.pid)) continue;
    if (info?.checkout) {
      if (info.root) {
        try {
          execFileSync("git", ["worktree", "remove", "--force", info.checkout], {
            cwd: info.root,
            stdio: "pipe",
          });
        } catch {
          /* removed below */
        }
        try {
          execFileSync("git", ["worktree", "prune"], {
            cwd: info.root,
            stdio: "pipe",
          });
        } catch {
          /* already gone */
        }
      }
      await fs.rm(info.checkout, { recursive: true, force: true });
    }
    await fs.rm(file, { force: true });
  }
}
export function metric(
  result,
  id,
  label,
  unit,
  value,
  error = null,
  direction = "lower",
) {
  result.metrics[id] = {
    id,
    label,
    unit,
    direction,
    value: Number.isFinite(value) ? value : null,
    reason: Number.isFinite(value)
      ? null
      : error || "Not available in this version",
  };
}
