import { test } from "vitest";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { pixels, wobble } from "./report.mjs";
import { metric } from "./common.mjs";
test("walk frames need one clock, a fixed resolution and a completed render per step", async () => {
  const { acceptWalkSample } = await import("./browser.mjs");
  const times = Array.from({ length: 120 }, (_, i) => i + 1);
  const ok = acceptWalkSample({ times, renders: 120, dpr: 1, locked: 1 });
  assert.equal(ok.median, 61);
  assert.equal(ok.slowest, 114);
  assert.match(
    acceptWalkSample({ times, renders: 137, dpr: 1, locked: 1 }).error,
    /Another clock/,
  );
  assert.match(
    acceptWalkSample({ times, renders: 120, dpr: 0.8, locked: 1 }).error,
    /Resolution changed/,
  );
  assert.match(acceptWalkSample({ error: "No fixed camera path" }).error, /camera/);
});

test("unavailable metrics retain identity, direction and reason instead of zero", () => {
  const r = { metrics: {} };
  metric(r, "missing", "Opening time", "ms", undefined, "No handle");
  assert.deepEqual(r.metrics.missing, {
    id: "missing",
    label: "Opening time",
    unit: "ms",
    direction: "lower",
    value: null,
    reason: "No handle",
  });
});
test("repeat noise uses absolute spread, preserves missing values and measures pixels", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-test-"));
  try {
    const a = new PNG({ width: 2, height: 1 });
    a.data.fill(255);
    const b = new PNG({ width: 2, height: 1 });
    b.data.fill(255);
    b.data[0] = 0;
    await fs.writeFile(path.join(dir, "a.png"), PNG.sync.write(a));
    await fs.writeFile(path.join(dir, "b.png"), PNG.sync.write(b));
    assert.equal(
      (await pixels(path.join(dir, "a.png"), path.join(dir, "b.png"))).value,
      50,
    );
    assert.equal(
      (await pixels(path.join(dir, "a.png"), path.join(dir, "a.png"))).value,
      0,
    );
    const before = {
      metrics: {
        time: { value: 100 },
        zero: { value: 0 },
        missing: { value: null },
      },
      shots: { view: { path: "a.png" }, missing: { path: null } },
    };
    const after = {
      metrics: {
        time: { value: 110 },
        zero: { value: 0 },
        missing: { value: 1 },
      },
      shots: { view: { path: "b.png" }, missing: { path: null } },
    };
    const n = await wobble(before, after, dir, dir);
    assert.equal(n.metrics.time.absolute, 10);
    assert.equal(n.metrics.time.percent, 10);
    assert.equal(n.metrics.zero.percent, null);
    assert.equal(n.metrics.missing.absolute, null);
    assert.equal(n.shots.view.value, 50);
    assert.equal(n.shots.missing.value, null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("source counters ignore comments and detect forbidden import direction", async () => {
  const { shape } = await import("./code.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-shape-"));
  try {
    await fs.mkdir(path.join(dir, "src"), { recursive: true });
    await fs.mkdir(path.join(dir, "packages/a/src"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } },
      }),
    );
    await fs.writeFile(
      path.join(dir, "src/example.ts"),
      '"use client";\n// store.getState(); getHearthDesktop(); mode === "architect"\nstore.getState(); getHearthDesktop(); if (mode === "architect") {}\nimport "../packages/a";\n',
    );
    await fs.writeFile(
      path.join(dir, "packages/a/index.ts"),
      'export {x} from "@/example";\nexport {local} from "./src/local";\n',
    );
    await fs.writeFile(
      path.join(dir, "packages/a/src/local.ts"),
      "export const local=1;\n",
    );
    const result = { metrics: {} };
    await shape(dir, result);
    assert.equal(result.metrics["code.client"].value, 1);
    assert.equal(result.metrics["code.state"].value, 1);
    assert.equal(result.metrics["code.desktop"].value, 1);
    assert.equal(result.metrics["code.architect"].value, 1);
    assert.equal(result.metrics["code.migrations"].value, 1);
    assert.equal(result.metrics["code.boundaries"].value, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("package engine imports stay inside the package and lines stay separate", async () => {
  const { shape, engineSources } = await import("./code.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-engine-"));
  try {
    await fs.mkdir(path.join(dir, "packages/engine/src/core/model"), {
      recursive: true,
    });
    await fs.mkdir(path.join(dir, "src/editor"), { recursive: true });
    await fs.writeFile(
      path.join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: { "@/*": ["./src/*", "./packages/engine/src/*"] },
        },
      }),
    );
    await fs.writeFile(
      path.join(dir, "packages/engine/src/core/ids.ts"),
      "export const id = 1;\n",
    );
    await fs.writeFile(
      path.join(dir, "packages/engine/src/core/model/schema.ts"),
      "export {}\n",
    );
    await fs.writeFile(
      path.join(dir, "src/editor/store.ts"),
      'import { id } from "@/core/ids";\nexport const store = id;\n',
    );
    await fs.writeFile(
      path.join(dir, "packages/engine/src/core/house.ts"),
      'import { id } from "@/core/ids";\nimport { store } from "@/editor/store";\nexport const house = id + store;\n',
    );
    const result = { metrics: {} };
    await shape(dir, result);
    assert.equal(result.metrics["code.src.lines"].value > 0, true);
    assert.equal(result.metrics["code.packages.lines"].value > 0, true);
    assert.equal(result.metrics["code.boundaries"].value, 1);
    assert.equal(result.metrics["code.migrations"].value, 1);
    assert.deepEqual(result.boundaryViolations, [
      {
        path: "packages/engine/src/core/house.ts",
        target: "@/editor/store",
      },
    ]);
    const sources = await engineSources(dir);
    assert.equal(sources.schema, "packages/engine/src/core/model/schema.ts");
    assert.equal(sources.registry, undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("comparison embeds pictures, handles missing numbers and greys changes inside repeat variation", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-compare-"));
  try {
    const image = new PNG({ width: 2, height: 1 });
    image.data.fill(255);
    for (const [name, value] of [
      ["a", 10],
      ["b", 9],
    ]) {
      const destination = path.join(dir, "results", name);
      await fs.mkdir(destination, { recursive: true });
      await fs.writeFile(
        path.join(destination, "shot.png"),
        PNG.sync.write(image),
      );
      await fs.writeFile(
        path.join(destination, "metrics.json"),
        JSON.stringify({
          sha: name,
          label: name,
          fingerprint: "same",
          protocol: "yardstick-2",
          calibration: {
            fingerprint: "same",
            sha: name,
            host: "cpu",
            valid: true,
            freeMemory: 8e9,
            repeat: {
              metrics: {
                lower: { absolute: 2 },
                higher: { absolute: 0 },
                missing: { absolute: null },
              },
              shots: { view: { value: 0 } },
            },
          },
          metrics: {
            lower: {
              id: "lower",
              label: "Opening",
              unit: "ms",
              direction: "lower",
              value,
            },
            higher: {
              id: "higher",
              label: "Passing",
              unit: "count",
              direction: "higher",
              value: name === "a" ? 1 : 3,
            },
            missing: {
              id: "missing",
              label: "Unavailable probe",
              unit: "ms",
              direction: "lower",
              value: null,
              reason: "No handle",
            },
          },
          shots: { view: { path: "shot.png" } },
          wobble: {
            metrics: { lower: { absolute: 2 }, higher: { absolute: 0 } },
            shots: { view: { value: 0 } },
          },
        }),
      );
    }
    await promisify(execFile)(
      process.execPath,
      [path.join(import.meta.dirname, "index.mjs"), "compare", "a", "b"],
      { env: { ...process.env, HEARTH_YARDSTICK_DIR: dir } },
    );
    const report = await fs.readFile(
      path.join(dir, "reports/a..b/index.html"),
      "utf8",
    );
    assert.match(report, /data:image\/png;base64,/);
    assert.match(report, /type="range"/);
    assert.match(report, /No handle/);
    assert.doesNotMatch(report, /<(?:script|link)[^>]+(?:src|href)="https?:/);
    const rows = JSON.parse(
      await fs.readFile(path.join(dir, "reports/a..b/comparison.json"), "utf8"),
    ).rows;
    assert.equal(rows.find((r) => r.id === "lower").state, "unconfirmed");
    assert.match(
      rows.find((r) => r.id === "lower").note,
      /uncertainty still includes no change/,
    );
    assert.equal(rows.find((r) => r.id === "higher").state, "better");
    assert.equal(rows.find((r) => r.id === "missing").state, "missing");
    assert.match(report, /id="worse"/);
    assert.match(report, /id="unconfirmed"/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("killing the yardstick parent leaves no child running", async () => {
  const { spawn } = await import("node:child_process");
  const parent = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "fixture-parent.mjs")],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  const line = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("the child never started")), 10000);
    parent.stdout.on("data", (chunk) => {
      clearTimeout(timer);
      resolve(String(chunk));
    });
    parent.once("exit", (code) => {
      clearTimeout(timer);
      reject(Error(`parent exited ${code} before the child started`));
    });
  });
  const { pid } = JSON.parse(line);
  process.kill(parent.pid, "SIGKILL");
  const deadline = Date.now() + 8000;
  let alive = true;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(alive, false);
});

test("a clean request never reuses a dirty or outdated result", async () => {
  const { usableCache } = await import("./index.mjs");
  const clean = { dirty: false, fingerprint: "a", protocol: "yardstick-2" };
  assert.equal(usableCache(clean, "a"), true);
  assert.equal(usableCache({ ...clean, dirty: true }, "a"), false);
  assert.equal(usableCache(clean, "b"), false);
  assert.equal(usableCache({ ...clean, protocol: "yardstick-1" }, "a"), false);
  assert.equal(usableCache(null, "a"), false);
});

test("different measuring tools are not compared", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-fingerprint-"));
  try {
    for (const name of ["a", "b"]) {
      const destination = path.join(dir, "results", name);
      await fs.mkdir(destination, { recursive: true });
      await fs.writeFile(
        path.join(destination, "metrics.json"),
        JSON.stringify({
          sha: name,
          label: name,
          fingerprint: name,
          metrics: {},
          shots: {},
        }),
      );
    }
    await assert.rejects(
      promisify(execFile)(
        process.execPath,
        [path.join(import.meta.dirname, "index.mjs"), "compare", "a", "b"],
        { env: { ...process.env, HEARTH_YARDSTICK_DIR: dir } },
      ),
      /cannot be compared/,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("every repeat is used, and a microsecond change stays unconfirmed", async () => {
  const { uncertainty, judgeChange, summarizeRepeats } = await import("./report.mjs");
  const before = uncertainty([0.86, 0.885]);
  const after = uncertainty([0.861, 0.886]);
  const half = Math.sqrt(before.half ** 2 + after.half ** 2);
  assert.equal(
    judgeChange({
      delta: after.mean - before.mean,
      half,
      exact: false,
      direction: "lower",
    }).state,
    "unconfirmed",
  );
  const runs = [1, 2, 3, 4, 100].map((value) => ({
    dir: os.tmpdir(),
    data: { metrics: { "engine.services.loadMs": { value } }, shots: {} },
  }));
  const summary = await summarizeRepeats(runs);
  assert.equal(summary.metrics["engine.services.loadMs"].values.length, 5);
  assert.equal(summary.metrics["engine.services.loadMs"].mean, 22);
  const same = uncertainty([48, 48, 48, 48, 48]);
  assert.equal(same.half, 0);
  assert.equal(
    judgeChange({ delta: 0, half: 0, exact: true }).state,
    "quiet",
  );
  assert.equal(
    judgeChange({ delta: -49067, half: 0, exact: true, direction: "lower" }).state,
    "better",
  );
});

test("a fast probe is repeated until the sample is long enough to time", async () => {
  const { timeBatch } = await import("./common.mjs");
  let tick = 0;
  const timed = timeBatch(() => {}, 5, () => tick++);
  assert.equal(timed.count, 5);
  assert.equal(timed.elapsed, 5);
  assert.equal(timed.mean, 1);
});

test("house checks are timed without the remembered validation result", async () => {
  const source = await fs.readFile(
    path.join(import.meta.dirname, "code.mjs"),
    "utf8",
  );
  assert.match(source, /collectIssues\(model,ANALYSIS_SYSTEMS\)/);
  assert.doesNotMatch(source, /timeBatch\(\(\)=>\{issues=runAllValidation/);
});

test("the probe's own processor use is not other work", async () => {
  const { externalShare } = await import("./common.mjs");
  assert.ok(externalShare(80, 70, 100) < 0.5);
  assert.ok(externalShare(80, 10, 100) > 0.5);
  assert.equal(externalShare(0, 0, 0), 0);
});

test("a sample taken under load is not kept", async () => {
  const { keepSample } = await import("./common.mjs");
  assert.equal(keepSample([{ busy: false }, { busy: false }]), true);
  assert.equal(keepSample([{ busy: false }, { busy: true }]), false);
});

test("opening waits for the new document's painted plan", async () => {
  const { openingReady } = await import("./browser.mjs");
  assert.equal(
    openingReady({ documentChanged: true, painted: false }).ready,
    false,
  );
  assert.match(
    openingReady({ documentChanged: false, painted: true }).reason,
    /previous page/,
  );
  assert.equal(
    openingReady({ documentChanged: true, painted: true }).ready,
    true,
  );
});

test("a child that ignores SIGTERM does not outlive the process group", async () => {
  const { spawn } = await import("node:child_process");
  const parent = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "fixture-group.mjs")],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, YARDSTICK_STOP_GRACE_MS: "400" },
    },
  );
  let grandchild;
  try {
    const line = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("the grandchild never started")), 10000);
      parent.stdout.on("data", (chunk) => {
        clearTimeout(timer);
        resolve(String(chunk));
      });
    });
    grandchild = JSON.parse(line).grandchild;
    process.kill(parent.pid, "SIGKILL");
    const deadline = Date.now() + 5000;
    let alive = true;
    while (Date.now() < deadline) {
      try {
        process.kill(grandchild, 0);
      } catch {
        alive = false;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(alive, false);
  } finally {
    try {
      process.kill(grandchild, "SIGKILL");
    } catch {
      /* already stopped */
    }
  }
}, 20000);

test("killing the runner removes the checkout and the lock", async () => {
  const { spawn } = await import("node:child_process");
  const checkout = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-checkout-"));
  const lock = path.join(os.tmpdir(), `yardstick-lock-${process.pid}-${Date.now()}`);
  await fs.writeFile(lock, "held");
  const parent = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "fixture-guard.mjs"), checkout, lock],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("the guard never started")), 10000);
      parent.stdout.on("data", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    process.kill(parent.pid, "SIGKILL");
    const deadline = Date.now() + 5000;
    let leftover = true;
    while (Date.now() < deadline) {
      const checkoutGone = await fs.stat(checkout).then(() => false, () => true);
      const lockGone = await fs.stat(lock).then(() => false, () => true);
      if (checkoutGone && lockGone) {
        leftover = false;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(leftover, false);
  } finally {
    await fs.rm(checkout, { recursive: true, force: true });
    await fs.rm(lock, { force: true });
  }
}, 20000);

test("the next start clears a lock whose process is already gone", async () => {
  const { releaseAbandonedLocks, cache } = await import("./common.mjs");
  const checkout = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-stale-"));
  const lock = path.join(cache, `measure-stale-${process.pid}.lock`);
  await fs.mkdir(cache, { recursive: true });
  await fs.writeFile(
    lock,
    JSON.stringify({ pid: 1 << 30, root: os.tmpdir(), checkout }),
  );
  try {
    await releaseAbandonedLocks();
    await assert.rejects(fs.stat(lock));
    await assert.rejects(fs.stat(checkout));
  } finally {
    await fs.rm(lock, { force: true });
    await fs.rm(checkout, { recursive: true, force: true });
  }
});

test("yardstick tests are included in the project suite", async () => {
  const config = await fs.readFile(
    path.resolve(import.meta.dirname, "../../vitest.config.mts"),
    "utf8",
  );
  assert.match(config, /tools\/yardstick\/\*\*\/\*\.test\.mjs/);
});

test("a timing change without matching repeat runs is unconfirmed, not a regression", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { allowance } = await import("./report.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-noise-"));
  try {
    assert.equal(
      allowance(
        { sha: "a", fingerprint: "tool", calibration: null },
        { sha: "b", fingerprint: "tool", calibration: null },
        "browser.walk.median",
      ).ok,
      false,
    );
    for (const [name, value] of [
      ["a", 34.4],
      ["b", 42],
    ]) {
      const destination = path.join(dir, "results", name);
      await fs.mkdir(destination, { recursive: true });
      await fs.writeFile(
        path.join(destination, "metrics.json"),
        JSON.stringify({
          sha: name,
          label: name,
          fingerprint: "tool",
          metrics: {
            "browser.walk.median": {
              id: "browser.walk.median",
              label: "Typical walk frame",
              unit: "ms",
              direction: "lower",
              value,
            },
          },
          shots: {},
        }),
      );
    }
    await promisify(execFile)(
      process.execPath,
      [path.join(import.meta.dirname, "index.mjs"), "compare", "a", "b"],
      { env: { ...process.env, HEARTH_YARDSTICK_DIR: dir } },
    );
    const rows = JSON.parse(
      await fs.readFile(path.join(dir, "reports/a..b/comparison.json"), "utf8"),
    ).rows;
    assert.equal(rows[0].state, "unconfirmed");
    assert.equal(rows[0].threshold, null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("AI headlines match the commit even when the run label differs, and optional fields may be absent", async () => {
  const { foldAI } = await import("./index.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-ai-"));
  try {
    const sha = "a".repeat(40),
      result = { sha, metrics: {} };
    for (const [label, summary] of [
      ["after", { sha: "b".repeat(40), headline: { passed: 999 } }],
      ["producer-run", { commit: { sha }, headline: { passed: 7 } }],
    ]) {
      await fs.mkdir(path.join(dir, label), { recursive: true });
      await fs.writeFile(
        path.join(dir, label, "summary.json"),
        JSON.stringify(summary),
      );
    }
    await foldAI(result, "after", dir);
    assert.equal(result.ai.label, "producer-run");
    assert.equal(result.metrics["ai.passed"].value, 7);
    assert.equal(result.metrics["ai.available"].value, 1);
    await fs.rm(dir, { recursive: true, force: true });
    await foldAI(result, "after", dir);
    assert.equal(
      result.metrics["ai.passed"].value,
      7,
      "keep the measured benchmark if its external source is later removed",
    );
    const missing = { sha: "c".repeat(40), metrics: {} };
    await foldAI(missing, null, dir);
    assert.equal(missing.metrics["ai.available"].value, null);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("AI producer schema preserves seconds, converts ratios, and refuses mixed commits", async () => {
  const { foldAI } = await import("./index.mjs");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "yardstick-ai-schema-"));
  try {
    const sha = "d".repeat(40);
    await fs.mkdir(path.join(dir, "run"));
    const summary = {
      gitSha: sha,
      taskScore: 0.9,
      failedActionRate: 0.2,
      medianSecondsPerMessage: 12,
      axes: { score: 999 },
    };
    await fs.writeFile(
      path.join(dir, "run/summary.json"),
      JSON.stringify(summary),
    );
    const r = { sha, metrics: {} };
    await foldAI(r, null, dir);
    assert.equal(r.metrics["ai.taskScore"].value, 90);
    assert.equal(r.metrics["ai.failedActionRate"].value, 20);
    assert.equal(r.metrics["ai.failedActionRate"].direction, "lower");
    assert.equal(r.metrics["ai.medianSecondsPerMessage"].unit, "s");
    assert.equal(r.metrics["ai.axes.score"], undefined);
    await fs.writeFile(
      path.join(dir, "run/summary.json"),
      JSON.stringify({ ...summary, executionGitShas: [sha, "e".repeat(40)] }),
    );
    const mixed = { sha, metrics: {} };
    await foldAI(mixed, null, dir);
    assert.equal(mixed.metrics["ai.available"].value, null);
    assert.match(mixed.metrics["ai.available"].reason, /different commits/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
