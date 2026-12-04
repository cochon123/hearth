#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import {
  PROTOCOL,
  cache,
  root,
  git,
  json,
  save,
  metric,
  reason,
  installCancellation,
  onCleanup,
  run,
  toolFingerprint,
  releaseAbandonedLocks,
} from "./common.mjs";
import { shape, suite, weight, engine, readiness } from "./code.mjs";
import { browser } from "./browser.mjs";
import { compare, summarizeRepeats } from "./report.mjs";
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? null : args[i + 1];
};
export async function foldAI(
  result,
  label,
  dir = path.join(os.homedir(), ".cache/hearth-bench/runs"),
) {
  if (!result.metrics["ai.available"])
    metric(
      result,
      "ai.available",
      "Matching design partner benchmark",
      "runs",
      null,
      "No matching saved benchmark",
      "higher",
    );
  const names = [
    ...new Set([
      ...(label ? [label] : []),
      ...(await fs.readdir(dir).catch(() => [])).sort(),
    ]),
  ];
  for (const name of names) {
    if (path.basename(name) !== name) continue;
    const summary = await json(path.join(dir, name, "summary.json")).catch(
      () => null,
    );
    if (!summary) continue;
    const sha = [
      summary.sha,
      summary.commit,
      summary.commitSha,
      summary.gitSha,
      summary.commit?.sha,
      summary.git?.sha,
      summary.git?.commit,
      summary.metadata?.commit,
    ].find((value) => typeof value === "string");
    if (
      typeof sha !== "string" ||
      !result.sha.startsWith(sha) ||
      sha.length < 7
    )
      continue;
    if (
      Array.isArray(summary.executionGitShas) &&
      summary.executionGitShas.some(
        (commit) =>
          typeof commit !== "string" ||
          !result.sha.startsWith(commit) ||
          commit.length < 7,
      )
    ) {
      if (!result.ai)
        result.metrics["ai.available"].reason =
          "Saved benchmark combines different commits";
      continue;
    }
    for (const id of Object.keys(result.metrics))
      if (id.startsWith("ai.")) delete result.metrics[id];
    result.ai = { label: name, summary };
    metric(
      result,
      "ai.available",
      "Matching design partner benchmark",
      "runs",
      1,
      null,
      "higher",
    );
    // These are the producer's flat headline fields. Ratios are stored as 0..1;
    // message durations are seconds. Do not turn metadata or suites into headlines.
    const known = {
      scenarios: ["Scenarios checked", "scenarios", "higher"],
      completed: ["Scenarios completed", "scenarios", "higher"],
      timeouts: ["Scenarios that timed out", "scenarios", "lower"],
      errors: ["Scenarios that failed", "scenarios", "lower"],
      taskScore: ["Requests achieved", "%", "higher", 100],
      blockingIntroduced: ["New blocking findings", "findings", "lower"],
      scenariosWithBlocking: [
        "Scenarios with new blocking findings",
        "scenarios",
        "lower",
      ],
      scenariosWithAnyBlocking: [
        "Scenarios with blocking findings",
        "scenarios",
        "lower",
      ],
      falseDone: ["Finished claims with work left open", "count", "lower"],
      failedActionRate: ["Actions that failed", "%", "lower", 100],
      noOpRate: ["Changes that did nothing", "%", "lower", 100],
      roundsPerMessage: ["AI rounds per request", "rounds", "lower"],
      medianSecondsPerMessage: ["Request time, median", "s", "lower"],
      p90SecondsPerMessage: ["Request time, slowest 10%", "s", "lower"],
      inputTokensPerScenario: ["Input per scenario", "tokens", "lower"],
      outputTokensPerScenario: ["Output per scenario", "tokens", "lower"],
    };
    const explicit = summary.headline ?? summary.metrics;
    const collect = (obj, prefix = "") => {
      for (const [key, value] of Object.entries(obj)) {
        const id = prefix ? `${prefix}.${key}` : key;
        const definition = known[id];
        if (
          typeof value === "number" &&
          Number.isFinite(value) &&
          (definition || explicit)
        ) {
          const [label, unit, direction, multiplier = 1] = definition ?? [
            id.replaceAll(/[._]/g, " "),
            /seconds/i.test(id)
              ? "s"
              : /ms|duration/i.test(id)
                ? "ms"
                : "value",
            /success|passed|score|closed|achieved/i.test(id)
              ? "higher"
              : "lower",
            1,
          ];
          metric(
            result,
            `ai.${id}`,
            label,
            unit,
            value * multiplier,
            null,
            direction,
          );
        } else if (
          explicit &&
          value &&
          typeof value === "object" &&
          !Array.isArray(value)
        )
          collect(value, id);
      }
    };
    collect(explicit ?? summary);
    return;
  }
}
async function publishRepeats({ ref = null, label = null, repeats = 2 } = {}) {
  const sha = git("rev-parse", `${ref || "HEAD"}^{commit}`);
  const base = path.join(cache, "checks", `${sha}-${Date.now()}`);
  const runs = [];
  for (let i = 0; i < repeats; i++)
    runs.push(
      await measure({
        ref,
        label,
        force: true,
        repeats: 1,
        destination: path.join(base, String(i)),
      }),
    );
  const noise = await summarizeRepeats(runs);
  const fingerprint = runs[0].data.fingerprint;
  const host = runs[0].data.load?.host;
  const valid = runs.every(
    (run) =>
      run.data.load?.valid &&
      run.data.fingerprint === fingerprint &&
      run.data.load?.host === host,
  );
  const published = structuredClone(runs.at(-1).data);
  for (const [id, summary] of Object.entries(noise.metrics))
    if (published.metrics[id] && summary.mean != null)
      published.metrics[id].value = summary.mean;
  const frees = runs
    .flatMap((run) => run.data.loads || [])
    .map((sample) => sample.freeMemory)
    .filter((value) => value > 0);
  published.calibration = {
    fingerprint,
    protocol: PROTOCOL,
    sha,
    host,
    valid,
    repeats: runs.length,
    freeMemory: frees.length ? Math.min(...frees) : 0,
    reason: valid
      ? null
      : "A repeat ran while the machine was busy or on a different machine.",
    repeat: noise,
  };
  const dir = published.dirty
    ? path.join(cache, "dirty", `${sha}-${Date.now()}`)
    : path.join(cache, "results", sha);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.cp(runs.at(-1).dir, dir, { recursive: true });
  await save(path.join(dir, "metrics.json"), published);
  if (label && !published.dirty) {
    const aliases = await json(path.join(cache, "labels.json")).catch(
      () => ({}),
    );
    aliases[label] = sha;
    await save(path.join(cache, "labels.json"), aliases);
  }
  console.log(
    `\nRepeat variation (${valid ? "confirmed" : "unconfirmed"})`,
  );
  for (const [id, value] of Object.entries(noise.metrics))
    console.log(
      `${id}: ${value.absolute == null ? "unavailable" : value.absolute.toFixed(3)}`,
    );
  console.log(dir);
  return { data: published, dir };
}
export function usableCache(existing, fingerprint) {
  return Boolean(
    existing &&
    !existing.dirty &&
    existing.fingerprint === fingerprint &&
    existing.protocol === PROTOCOL,
  );
}
export async function measure({
  ref = null,
  label = null,
  force = false,
  destination = null,
  repeats = 1,
} = {}) {
  if (repeats > 1) return publishRepeats({ ref, label, repeats });
  const sha = git("rev-parse", `${ref || "HEAD"}^{commit}`);
  const fingerprint = await toolFingerprint();
  const dirty = !ref && !!git("status", "--porcelain");
  const out =
    destination ||
    (dirty
      ? path.join(cache, "dirty", `${sha}-${Date.now()}`)
      : path.join(cache, "results", sha));
  await fs.mkdir(out, { recursive: true });
  const lock = path.join(cache, `measure-${sha}.lock`);
  await fs.mkdir(cache, { recursive: true });
  await releaseAbandonedLocks();
  const lockHandle = await fs.open(lock, "wx").catch(async () => {
    await releaseAbandonedLocks();
    return fs.open(lock, "wx").catch(() => {
      throw Error(
        `Another measurement owns ${lock}; remove it only after that process has stopped`,
      );
    });
  });
  let checkout = null;
  const noteLock = async () => {
    await fs.writeFile(
      lock,
      JSON.stringify({ pid: process.pid, root, checkout }),
    );
  };
  await noteLock();
  const guard = spawn(process.execPath, [path.join(import.meta.dirname, "guard.mjs")], {
    detached: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  guard.unref();
  guard.send({ lock, root, checkout: null });
  const releaseCheckout = async () => {
    if (!checkout) return;
    try {
      execFileSync("git", ["worktree", "remove", "--force", checkout], {
        cwd: root,
        stdio: "pipe",
      });
    } catch {
      /* a busy file can leave the directory; it is removed below */
    }
    await fs.rm(checkout, { recursive: true, force: true });
    try {
      execFileSync("git", ["worktree", "prune"], { cwd: root, stdio: "pipe" });
    } catch {
      /* the checkout is already gone */
    }
  };
  const forgetCleanup = onCleanup(async () => {
    await releaseCheckout();
    await lockHandle.close().catch(() => {});
    await fs.rm(lock, { force: true });
  });
  try {
    const existing = destination
      ? null
      : await json(path.join(cache, "results", sha, "metrics.json")).catch(
          () => null,
        );
    if (!dirty && !force && usableCache(existing, fingerprint)) {
      await foldAI(existing, label);
      await save(path.join(out, "metrics.json"), existing);
      console.log(`Cached ${sha}: ${out}`);
      if (label) {
        const aliases = await json(path.join(cache, "labels.json")).catch(
          () => ({}),
        );
        aliases[label] = sha;
        await save(path.join(cache, "labels.json"), aliases);
      }
      return { data: existing, dir: out };
    }
    let cwd = root;
    const result = {
      schemaVersion: 1,
      protocol: PROTOCOL,
      fingerprint,
      sha,
      label: label || sha.slice(0, 7),
      at: new Date().toISOString(),
      metrics: {},
      shots: {},
      probeErrors: [],
      host: {
        platform: os.platform(),
        cpus: os.cpus()[0]?.model,
        node: process.version,
      },
      dirty,
      toolSha: git("rev-parse", "HEAD"),
    };
    if (ref) {
      checkout = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-yardstick-"));
      execFileSync("git", ["worktree", "add", "--detach", checkout, sha], {
        cwd: root,
        stdio: "pipe",
      });
      await noteLock();
      guard.send({ checkout, lock, root });
      cwd = checkout;
    }
    console.log(`Measuring ${result.label} (${sha.slice(0, 7)}) in ${cwd}`);
    const probe = async (name, fn) => {
      console.log(`  ${name}`);
      try {
        await fn();
      } catch (e) {
        result.probeErrors.push({ probe: name, reason: reason(e) });
        console.log(`  unavailable: ${reason(e).slice(0, 180)}`);
      }
      await save(path.join(out, "progress.json"), result);
    };
    if (
      ref ||
      !(await fs.stat(path.join(cwd, "node_modules")).catch(() => null))
    ) {
      const install = await run(
        "pnpm",
        ["install", "--frozen-lockfile"],
        cwd,
        path.join(out, "install.log"),
        { NEXT_TELEMETRY_DISABLED: "1" },
      );
      result.install = install;
    }
    await probe("Code shape", () => shape(cwd, result));
    await probe("Tests and type checking", () => suite(cwd, out, result));
    await probe("Production build", () => weight(cwd, out, result));
    const houses = (await fs.readdir(path.join(root, "tools/yardstick/houses")))
      .filter((p) => p.endsWith(".json"))
      .sort()
      .map((p) => path.join(root, "tools/yardstick/houses", p));
    await probe("House engine", () => engine(cwd, out, houses, result));
    // the mission number: over the frozen houses and the bench houses of this checkout, by the ledger of the revision measured
    const benchHouses = (await fs.readdir(path.join(root, "tools/bench/houses")).catch(() => []))
      .filter((p) => p.endsWith(".json"))
      .sort()
      .map((p) => path.join(root, "tools/bench/houses", p));
    await probe("Readiness scoreboard", () => readiness(cwd, out, [...houses, ...benchHouses], result));
    await fs.mkdir(path.join(out, "shots"), { recursive: true });
    await probe("Browser and pictures", async () =>
      browser(
        cwd,
        out,
        await json(path.join(root, "tools/yardstick/houses/willow.json")),
        result,
      ),
    );
    await probe("Saved design partner benchmark", () => foldAI(result, label));
    result.completedAt = new Date().toISOString();
    await save(path.join(out, "metrics.json"), result);
    if (label && !destination && !result.dirty) {
      const aliases = await json(path.join(cache, "labels.json")).catch(
        () => ({}),
      );
      aliases[label] = sha;
      await save(path.join(cache, "labels.json"), aliases);
    }
    console.log(
      `Saved ${Object.values(result.metrics).filter((m) => m.value !== null).length}/${Object.keys(result.metrics).length} numbers, ${Object.values(result.shots).filter((s) => s.path).length}/${Object.keys(result.shots).length} pictures: ${out}`,
    );
    return { data: result, dir: out };
  } finally {
    await releaseCheckout();
    await lockHandle.close();
    await fs.rm(lock, { force: true });
    try {
      guard.send({ done: true });
    } catch {
      /* the guard already stopped */
    }
    forgetCleanup();
  }
}
async function check() {
  await publishRepeats({ repeats: 2 });
}
async function main() {
  switch (args[0]) {
    case "measure":
      await measure({
        ref: option("--ref"),
        label: option("--label"),
        force: args.includes("--force"),
        repeats: Number(option("--repeats") || 1),
      });
      break;
    case "compare":
      if (!args[1] || !args[2])
        throw Error("Usage: pnpm yardstick compare <before> <after>");
      await compare(args[1], args[2]);
      break;
    case "check":
      await check();
      break;
    default:
      throw Error(
        "Usage: pnpm yardstick measure [--ref <ref>] [--label <name>] [--force] | compare <A> <B> | check",
      );
  }
}
if (process.argv[1] === import.meta.filename) {
  installCancellation();
  main().catch((e) => {
    console.error(reason(e));
    process.exitCode = 1;
  });
}
