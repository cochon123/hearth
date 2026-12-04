import fs from "node:fs/promises";
import path from "node:path";
import { PNG } from "pngjs";
import { cache, json, save } from "./common.mjs";
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const fmt = (n) =>
  n == null ? "Unavailable" : Number(n.toFixed(2)).toLocaleString("en");
export async function pixels(a, b) {
  const [x, y] = await Promise.all([fs.readFile(a), fs.readFile(b)]);
  const p = PNG.sync.read(x),
    q = PNG.sync.read(y);
  if (p.width !== q.width || p.height !== q.height)
    return { value: null, reason: "Picture dimensions differ" };
  let changed = 0;
  for (let i = 0; i < p.data.length; i += 4)
    if (
      Math.max(
        ...[0, 1, 2, 3].map((c) => Math.abs(p.data[i + c] - q.data[i + c])),
      ) > 16
    )
      changed++;
  return { value: (100 * changed) / (p.width * p.height), reason: null };
}
const T95 = {
  1: 12.706,
  2: 4.303,
  3: 3.182,
  4: 2.776,
  5: 2.571,
  6: 2.447,
  8: 2.306,
  10: 2.228,
  20: 2.086,
  30: 2.042,
};
export function tCritical(df) {
  if (T95[df]) return T95[df];
  const known = Object.keys(T95)
    .map(Number)
    .sort((a, b) => a - b);
  return T95[known.find((value) => value >= df)] ?? 1.96;
}
export function uncertainty(values) {
  const sample = values.filter((value) => Number.isFinite(value));
  if (!sample.length) return { n: 0, mean: null, half: null };
  const mean = sample.reduce((sum, value) => sum + value, 0) / sample.length;
  if (sample.length < 2) return { n: sample.length, mean, half: null };
  const variance =
    sample.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    (sample.length - 1);
  return {
    n: sample.length,
    mean,
    half: tCritical(sample.length - 1) * Math.sqrt(variance / sample.length),
  };
}
export function judgeChange({ delta, half, exact, direction = "lower" }) {
  if (delta == null) return { state: "missing", reason: null };
  if (half == null)
    return { state: "unconfirmed", reason: "Fewer than two repeats recorded this." };
  if (exact && delta === 0) return { state: "quiet", reason: null };
  if (Math.abs(delta) <= half)
    return {
      state: "unconfirmed",
      reason: "The uncertainty still includes no change.",
    };
  const improved = direction === "higher" ? delta > 0 : delta < 0;
  return { state: improved ? "better" : "worse", reason: null };
}
export async function summarizeRepeats(runs) {
  const metrics = {};
  const ids = new Set(runs.flatMap((run) => Object.keys(run.data.metrics)));
  for (const id of ids) {
    const values = runs
      .map((run) => run.data.metrics[id]?.value)
      .filter((value) => Number.isFinite(value));
    const stats = uncertainty(values);
    metrics[id] = {
      values,
      mean: stats.mean,
      half: stats.half,
      absolute: stats.half,
      reason:
        stats.half == null ? "Fewer than two repeats recorded this." : null,
    };
  }
  const shots = {};
  const shotIds = new Set(runs.flatMap((run) => Object.keys(run.data.shots || {})));
  for (const id of shotIds) {
    const base = runs[0].data.shots?.[id];
    if (!base?.path) {
      shots[id] = { value: null, reason: "A repeat picture is missing." };
      continue;
    }
    let worst = 0;
    let reason = null;
    for (const run of runs.slice(1)) {
      const shot = run.data.shots?.[id];
      if (!shot?.path) {
        worst = null;
        reason = "A repeat picture is missing.";
        break;
      }
      const diff = await pixels(
        path.join(runs[0].dir, base.path),
        path.join(run.dir, shot.path),
      );
      if (diff.value == null) {
        worst = null;
        reason = diff.reason;
        break;
      }
      worst = Math.max(worst, diff.value);
    }
    shots[id] = { value: worst, reason };
  }
  return { metrics, shots };
}
export async function wobble(a, b, adir, bdir) {
  const output = {
    at: new Date().toISOString(),
    runs: [adir, bdir],
    metrics: {},
    shots: {},
    pixelThreshold: 16,
  };
  for (const id of new Set([
    ...Object.keys(a.metrics),
    ...Object.keys(b.metrics),
  ])) {
    const x = a.metrics[id]?.value,
      y = b.metrics[id]?.value;
    output.metrics[id] = {
      absolute: x != null && y != null ? Math.abs(y - x) : null,
      percent:
        x != null && y != null && x !== 0
          ? (100 * Math.abs(y - x)) / Math.abs(x)
          : null,
      reason:
        x == null || y == null ? "One or both repeat probes unavailable" : null,
    };
  }
  for (const id of new Set([
    ...Object.keys(a.shots),
    ...Object.keys(b.shots),
  ])) {
    const x = a.shots[id],
      y = b.shots[id];
    output.shots[id] =
      x?.path && y?.path
        ? await pixels(path.join(adir, x.path), path.join(bdir, y.path))
        : { value: null, reason: "One or both repeat pictures unavailable" };
  }
  return output;
}
export async function resolveResult(name) {
  const safe = path.basename(name);
  const aliases = await json(path.join(cache, "labels.json")).catch(() => ({}));
  const dirs = await fs.readdir(path.join(cache, "results")).catch(() => []);
  const candidates = dirs.filter((d) => d.startsWith(safe));
  const sha =
    aliases[name] ||
    (dirs.includes(safe)
      ? safe
      : candidates.length === 1
        ? candidates[0]
        : null);
  if (!sha) throw Error(`Unknown or ambiguous result: ${name}`);
  const dir = path.join(cache, "results", sha);
  return { dir, data: await json(path.join(dir, "metrics.json")) };
}
export function allowance(a, b, id, kind = "metrics") {
  const left = a.calibration,
    right = b.calibration;
  if (a.fingerprint !== b.fingerprint)
    return {
      ok: false,
      reason: "These measurements were taken with different versions of the yardstick.",
    };
  if (!left?.repeat || !right?.repeat)
    return {
      ok: false,
      reason: "No repeat runs were saved for both versions.",
    };
  if (
    left.fingerprint !== a.fingerprint ||
    right.fingerprint !== b.fingerprint ||
    left.sha !== a.sha ||
    right.sha !== b.sha
  )
    return {
      ok: false,
      reason: "The repeat runs do not match this measurement.",
    };
  if (!left.valid || !right.valid)
    return {
      ok: false,
      reason: left.reason || right.reason || "A repeat ran while the machine was busy.",
    };
  if (left.host !== right.host)
    return {
      ok: false,
      reason: "The repeat runs were not on the same kind of machine.",
    };
  const spread = left.repeat[kind]?.[id];
  const other = right.repeat[kind]?.[id];
  if (kind === "shots") {
    if (spread?.value == null || other?.value == null)
      return {
        ok: false,
        reason: "The repeat runs did not both record this.",
      };
    return {
      ok: true,
      threshold: Math.max(spread.value, other.value),
      exact: false,
    };
  }
  const leftHalf = spread?.half ?? spread?.absolute;
  const rightHalf = other?.half ?? other?.absolute;
  if (leftHalf == null || rightHalf == null)
    return {
      ok: false,
      reason:
        spread?.reason ||
        other?.reason ||
        "The repeat runs did not both record this.",
    };
  return {
    ok: true,
    threshold: Math.sqrt(leftHalf ** 2 + rightHalf ** 2),
    exact: leftHalf === 0 && rightHalf === 0,
  };
}
export async function compare(aName, bName) {
  const [a, b] = await Promise.all([
    resolveResult(aName),
    resolveResult(bName),
  ]);
  if (a.data.dirty || b.data.dirty)
    throw Error(
      "A measurement of unsaved work cannot be compared. Measure a clean commit.",
    );
  if (a.data.fingerprint !== b.data.fingerprint)
    throw Error(
      `These measurements cannot be compared: ${a.data.protocol || "an older protocol"} (${a.data.fingerprint?.slice(0, 8) || "no fingerprint"}) and ${b.data.protocol || "an older protocol"} (${b.data.fingerprint?.slice(0, 8) || "no fingerprint"}). Measure both again with this yardstick.`,
    );
  const directory = path.join(
    cache,
    "reports",
    `${path.basename(aName)}..${path.basename(bName)}`,
  );
  await fs.mkdir(directory, { recursive: true });
  const row = (id) => {
    const old = a.data.metrics[id],
      next = b.data.metrics[id],
      m = next || old,
      x = old?.value,
      y = next?.value;
    const delta = x != null && y != null ? y - x : null;
    const timing = m.unit === "ms" || m.id === "browser.memory";
    let spread = allowance(a.data, b.data, id);
    if (
      spread.ok &&
      timing &&
      a.data.calibration.freeMemory > 0 &&
      b.data.calibration.freeMemory > 0 &&
      (a.data.calibration.freeMemory / b.data.calibration.freeMemory < 0.6 ||
        a.data.calibration.freeMemory / b.data.calibration.freeMemory > 1.67)
    )
      spread = {
        ok: false,
        reason: "The two versions were measured with very different free memory.",
      };
    const judged = !spread.ok
      ? { state: delta == null ? "missing" : "unconfirmed", reason: spread.reason }
      : judgeChange({
          delta,
          half: spread.threshold,
          exact: spread.exact,
          direction: m.direction,
        });
    const state = delta == null ? "missing" : judged.state;
    const threshold = spread.ok ? spread.threshold : null;
    return {
      id,
      label: m.label,
      unit: m.unit,
      old: x ?? null,
      new: y ?? null,
      delta,
      threshold,
      state,
      note: state === "unconfirmed" ? judged.reason || spread.reason : null,
      reason: [old?.reason, next?.reason].filter(Boolean).join(" · "),
    };
  };
  const rows = [
    ...new Set([
      ...Object.keys(a.data.metrics),
      ...Object.keys(b.data.metrics),
    ]),
  ].map(row);
  const groups = {
    worse: rows.filter((r) => r.state === "worse"),
    better: rows.filter((r) => r.state === "better"),
    unconfirmed: rows.filter((r) => r.state === "unconfirmed"),
  };
  const listing = (items) =>
    items.length
      ? `<ul>${items.map((r) => `<li><a href="#m-${esc(r.id)}">${esc(r.label)}</a> · ${fmt(r.old)} → ${fmt(r.new)} ${esc(r.unit)}${r.note ? ` · ${esc(r.note)}` : ""}</li>`).join("")}</ul>`
      : "<p>None.</p>";
  const pictures = [];
  for (const id of new Set([
    ...Object.keys(a.data.shots),
    ...Object.keys(b.data.shots),
  ])) {
    const x = a.data.shots[id],
      y = b.data.shots[id];
    const encode = async (d, s) =>
      s?.path
        ? `data:image/png;base64,${(await fs.readFile(path.join(d, s.path))).toString("base64")}`
        : null;
    const [left, right] = await Promise.all([
      encode(a.dir, x),
      encode(b.dir, y),
    ]);
    const change =
      left && right
        ? await pixels(path.join(a.dir, x.path), path.join(b.dir, y.path))
        : { value: null, reason: "One or both pictures unavailable" };
    const spread = allowance(a.data, b.data, id, "shots");
    const within =
      spread.ok && change.value != null && change.value <= spread.threshold;
    const image = (src, label, s) =>
      src
        ? `<img loading="lazy" src="${src}" alt="${esc(label)}">`
        : `<div class="empty">${esc(s?.reason || "Unavailable")}</div>`;
    const caption =
      change.value == null
        ? change.reason
        : !spread.ok
          ? `${fmt(change.value)}% of the picture changed · unconfirmed · ${spread.reason}`
          : `${fmt(change.value)}% of the picture changed · repeat variation ${fmt(spread.threshold)}%${within ? " · within variation" : ""}`;
    pictures.push(
      `<section class="picture"><h3>${esc(id.replaceAll("-", " ").replace("/", " · "))}</h3><p class="${within ? "quiet" : spread.ok ? "" : "unconfirmed"}">${esc(caption)}</p><div class="pair"><figure><figcaption>Before</figcaption>${image(left, "Before " + id, x)}</figure><figure><figcaption>After</figcaption>${image(right, "After " + id, y)}</figure></div>${left && right ? `<details><summary>Slide between the pictures</summary><div class="slider"><img loading="lazy" src="${left}" alt="Before"><img loading="lazy" class="after" src="${right}" alt="After"><input aria-label="Reveal after picture" type="range" min="0" max="100" value="50" oninput="this.previousElementSibling.style.clipPath='inset(0 '+(100-this.value)+'% 0 0)'"></div></details>` : ""}</section>`,
    );
  }
  const table = (items) =>
    `<div class="scroll"><table><thead><tr><th>Measure</th><th>Before</th><th>After</th><th>Change</th><th>Repeat variation</th></tr></thead><tbody>${items.map((r) => `<tr id="m-${esc(r.id)}" class="${r.state}"><th>${esc(r.label)} <small>${esc(r.unit)}</small>${r.reason ? `<p>${esc(r.reason)}</p>` : ""}${r.note ? `<p>${esc(r.note)}</p>` : ""}</th><td>${fmt(r.old)}</td><td>${fmt(r.new)}</td><td>${r.state === "unconfirmed" ? "Unconfirmed" : r.delta == null ? "—" : r.state === "quiet" ? "No change" : `${r.delta > 0 ? "+" : ""}${fmt(r.delta)}`}</td><td>${r.threshold == null ? "—" : fmt(r.threshold)}</td></tr>`).join("")}</tbody></table></div>`;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hearth · Before and after</title><style>
:root{color-scheme:light;font-family:system-ui,sans-serif;color:#222c28;background:#f5f4ee}*{box-sizing:border-box}body{margin:0}main{max-width:1360px;margin:auto;padding:clamp(16px,4vw,56px)}h1{font-family:Georgia,serif;font-size:clamp(36px,5vw,68px);font-weight:400;margin:12px 0}h2{margin-top:54px}p{line-height:1.6}.intro{max-width:820px;color:#576059}.headline{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:30px 0}.number{background:white;border:1px solid #dedfd7;border-radius:14px;padding:22px;display:flex;flex-direction:column;gap:14px}.number strong{font-size:22px}.number small,.number span,small{font-size:12px;color:#606c64}.better{color:#227044}.worse{color:#ad3e2c}.unconfirmed{color:#8a5a12}.quiet,.missing{color:#727b75}.summary a{color:inherit}.scroll{overflow-x:auto;background:white;border-radius:12px}table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:14px;text-align:left;border-bottom:1px solid #e5e7df}td{white-space:nowrap}th p{font-weight:400;font-size:12px;max-width:500px;margin:4px 0}.picture{margin:28px 0 44px;border-top:1px solid #d8dbd2;padding-top:12px}li{overflow-wrap:anywhere}.pair>*{min-width:0}.pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}figure{margin:0;min-width:0}figcaption{font-size:12px;margin-bottom:8px}img{display:block;width:100%;height:auto;background:#e5e7df}.empty{padding:30px;background:#e6e8df;min-height:120px;font-size:13px}summary{padding:14px 0;cursor:pointer}.slider{position:relative}.slider .after{position:absolute;inset:0;clip-path:inset(0 50% 0 0)}.slider input{position:absolute;bottom:14px;left:5%;width:90%;accent-color:#46785b}code{overflow-wrap:anywhere}.details{font-size:13px;overflow-wrap:anywhere}@media(max-width:600px){.pair{grid-template-columns:1fr}td,th{padding:10px}h2{margin-top:36px}}
</style><main><p>HEARTH / YARDSTICK</p><h1>See what changed.</h1><p class="intro">${esc(a.data.label)} → ${esc(b.data.label)}. Red got worse, green got better, and amber is unconfirmed: the repeats do not match, or the uncertainty still includes no change. Grey is an exact match. A changed picture is not automatically a better picture.</p><nav class="summary"><h2 id="worse">Got worse</h2>${listing(groups.worse)}<h2 id="better">Got better</h2>${listing(groups.better)}<h2 id="unconfirmed">Unconfirmed</h2>${listing(groups.unconfirmed)}</nav><p class="details">Before: ${esc(a.data.sha)} · After: ${esc(b.data.sha)}<br>Measured ${esc(a.data.at)} and ${esc(b.data.at)}. ${esc(b.data.environment?.browser || "")} · ${esc(b.data.environment?.renderMode || "")}<br>${esc(b.data.timingProtocol || "")}<br>${esc(b.data.memoryProtocol || "")}<br>Repeat variation is the uncertainty of the difference, from every repeat of each version. A change stays unconfirmed while that uncertainty still includes no change. It is kept only when the tool, the commit and the machine match.</p>${["code", "weight", "tests", "typecheck", "browser", "engine", "ai"].map((prefix) => `<h2>${{ code: "Shape of the work", weight: "Download size", tests: "Automated checks", typecheck: "Consistency checks", browser: "Opening and moving around", engine: "House checks", ai: "Design partner results" }[prefix]}</h2>${table(rows.filter((r) => r.id.startsWith(prefix + ".")))}`).join("")}${rows.some((r) => !/^(code|weight|tests|typecheck|browser|engine|ai)\./.test(r.id)) ? `<h2>Other measurements</h2>${table(rows.filter((r) => !/^(code|weight|tests|typecheck|browser|engine|ai)\./.test(r.id)))}` : ""}<h2>Largest sources</h2><div class="pair">${[a, b].map((r) => `<ol>${(r.data.longest || []).map((f) => `<li>${esc(f.path)} · ${fmt(f.lines)} lines</li>`).join("")}</ol>`).join("")}</div><h2>Largest downloads</h2><div class="pair">${[a, b].map((r) => `<ol>${(r.data.chunks || []).map((f) => `<li>${esc(f.path)} · ${fmt(f.gzip)} compressed bytes · ${esc(f.includes.join(", ") || "Contents unknown")}</li>`).join("")}</ol>`).join("")}</div><h2>Same house, same views</h2><p>Desktop: 1440 × 900. Phone: 390 × 844. Changed pixels count colour differences greater than 16 out of 255 in any channel.</p>${pictures.join("")}</main></html>`;
  const dest = path.join(directory, "index.html");
  await fs.writeFile(dest, html);
  await save(path.join(directory, "comparison.json"), {
    before: a.data.sha,
    after: b.data.sha,
    groups,
    rows,
  });
  console.log(dest);
  return { path: dest, groups, rows };
}
