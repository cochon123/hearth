/**
 * One-page HTML report for a bench run: score card, judges, findings.md
 * (when present), suites, failing actions, heavy results, and every scenario
 * linked to its judge sheet.
 *
 *   pnpm tsx eval/bench/html.ts --label baseline-luna-medium
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { RUNS_DIR } from "../../packages/bench/src/storage"
import { loadJudges, loadResults, summarize } from "./report"

const args = process.argv.slice(2)
const label = args[args.indexOf("--label") + 1] ?? "baseline-luna-medium"
const dir = path.join(RUNS_DIR,label)

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const pct = (v: number) => `${(v * 100).toFixed(1)}%`
const k = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : `${(v / 1000).toFixed(0)}k`)
const sec = (ms: number) => `${Math.round(ms / 1000)}s`

/** Just enough markdown for findings.md: headings, bullets, tables, bold, code. */
function markdown(md: string): string {
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>")
  const out: string[] = []
  const lines = md.split("\n")
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.startsWith("### ")) out.push(`<h3>${inline(line.slice(4))}</h3>`)
    else if (line.startsWith("## ")) out.push(`<h2>${inline(line.slice(3))}</h2>`)
    else if (line.startsWith("- ")) {
      const items: string[] = []
      while (i < lines.length && lines[i].startsWith("- ")) items.push(`<li>${inline(lines[i++].slice(2))}</li>`)
      i -= 1
      out.push(`<ul>${items.join("")}</ul>`)
    } else if (line.startsWith("|")) {
      const rows: string[][] = []
      while (i < lines.length && lines[i].startsWith("|")) {
        const cells = lines[i++].split("|").slice(1, -1).map((c) => c.trim())
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells)
      }
      i -= 1
      out.push(`<table>${rows.map((r, n) => `<tr>${r.map((c) => (n ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join("")}</tr>`).join("")}</table>`)
    } else if (line.trim()) out.push(`<p>${inline(line)}</p>`)
  }
  return out.join("\n")
}

const results = loadResults(dir)
const judges = loadJudges(dir)
const s = summarize(results, judges)
const a = s.axes
const judgeOf = (id: string) => {
  const list = judges.get(id)
  return list?.length ? list.reduce((n, j) => n + j.overall, 0) / list.length : undefined
}
const findings = existsSync(path.join(dir, "findings.md")) ? markdown(readFileSync(path.join(dir, "findings.md"), "utf8")) : ""

const card = [
  ["Tool errors", pct(a.errors.failedRate), `of ${a.errors.actions} actions failed · ${Object.entries(a.errors.byClass).map(([c, n]) => `${c} ${n}`).join(", ")} · ${a.errors.scenariosWithFailures}/${s.scenarios} scenarios hit one`],
  ["Context", k(a.context.meanInputTokensPerScenario), `input tokens per scenario · peak prompt median ${k(a.context.medianPeakInputTokens)}, max ${k(a.context.maxPeakInputTokens)} · ${pct(a.context.meanCachedShare)} cached · ≈${k(s.static.approxFixedTokens)} fixed tokens per model call (${s.static.tools} tools) · ${a.context.meanModelCallsPerTurn.toFixed(1)} model calls per message`],
  ["Flexibility", pct(a.flexibility.taskScore), `task checks on ${a.flexibility.scenarios} unusual requests · ${a.flexibility.fullyPassed} fully passed`],
  ["Quality", `${a.quality.judgeOverall.toFixed(1)}/10`, `judges · task checks ${pct(a.quality.taskScore)} · ${a.quality.blockingIntroduced} new blocking findings in ${a.quality.scenariosIntroducingBlocking} scenarios · checker jargon in ${a.quality.clientWordsFailures} · coding words in ${a.quality.plainWordsFailures}`],
  ["Speed", sec(a.speed.medianTurnMs), `median per message · p90 ${sec(a.speed.p90TurnMs)} · first action ${sec(a.speed.medianFirstToolMs)} · first change ${sec(a.speed.medianFirstChangeMs)} · ${a.speed.meanActionsPerTurn.toFixed(0)} actions per message`],
]

const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Hearth harness bench — ${esc(label)}</title>
<style>
:root{--ink:#1f1d1a;--muted:#6f6a62;--line:#e4dfd6;--bg:#faf8f4;--card:#fff;--good:#2f6b3a;--bad:#a3341f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1180px;margin:0 auto;padding:40px 24px 80px}h1{font-size:28px;margin:0}h2{font-size:20px;margin:40px 0 12px}h3{font-size:16px;margin:24px 0 6px}
.muted{color:var(--muted)}code{font:12.5px ui-monospace,monospace;background:#f0ece4;padding:1px 4px;border-radius:4px}
.card{display:grid;grid-template-columns:150px 140px 1fr;gap:0;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-top:20px}
.card div{padding:12px 16px;border-top:1px solid var(--line)}.card div:nth-child(-n+3){border-top:0}.card .axis{font-weight:600}.card .big{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}
table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden;font-size:13.5px}
th,td{padding:7px 10px;border-top:1px solid var(--line);text-align:left;vertical-align:top}th{background:#f3efe8;font-weight:600;border-top:0}
td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.low{color:var(--bad);font-weight:600}.high{color:var(--good);font-weight:600}
a{color:#2a5db0;text-decoration:none}a:hover{text-decoration:underline}ul{padding-left:20px}li{margin:3px 0}
.findings{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:4px 24px 16px;margin-top:20px}.findings table{margin:8px 0}
</style><main>
<h1>Hearth harness bench</h1>
<div class="muted">${esc(label)} · ${esc(results[0]?.model ?? "")} · effort ${esc(results[0]?.effort ?? "")} · ${s.scenarios} scenarios in ${s.suites.length} suites · ${s.completed} completed</div>
<div class="card">${card.map(([axis, big, detail]) => `<div class="axis">${axis}</div><div class="big">${big}</div><div class="muted">${esc(detail)}</div>`).join("")}</div>
<p class="muted">Judges (0–10): ${Object.entries(a.quality.judgeScores).map(([key, v]) => `${key} <b>${v.toFixed(1)}</b>`).join(" · ")}</p>
${findings ? `<div class="findings">${findings}</div>` : ""}
<h2>Suites</h2>
<table><tr><th>suite</th><th>scenarios</th><th>task checks</th><th>judges</th><th>failed actions</th><th>median time</th><th>input tokens</th></tr>
${s.suites.map((x) => `<tr><td>${esc(x.suite)}</td><td class="n">${x.scenarios}</td><td class="n">${pct(x.taskScore)}</td><td class="n ${x.judgeOverall && x.judgeOverall < 5 ? "low" : x.judgeOverall >= 8 ? "high" : ""}">${x.judgeOverall ? x.judgeOverall.toFixed(1) : "–"}</td><td class="n">${pct(x.failedActionRate)}</td><td class="n">${sec(x.medianWallMs)}</td><td class="n">${k(x.meanInputTokens)}</td></tr>`).join("")}</table>
<h2>Actions that fail most</h2>
<table><tr><th>action</th><th>calls</th><th>failed</th><th>first failure</th></tr>
${a.errors.worstTools.map((t) => `<tr><td><code>${esc(t.tool)}</code></td><td class="n">${t.calls}</td><td class="n">${t.failed}</td><td>${esc((t.sample ?? "").slice(0, 200))}</td></tr>`).join("")}</table>
<h2>Heaviest results sent back to the model</h2>
<table><tr><th>action</th><th>calls</th><th>total characters</th><th>mean characters</th></tr>
${a.context.heaviestResults.map((t) => `<tr><td><code>${esc(t.tool)}</code></td><td class="n">${t.calls}</td><td class="n">${t.totalChars.toLocaleString("en")}</td><td class="n">${t.meanChars.toLocaleString("en")}</td></tr>`).join("")}</table>
<h2>Scenarios</h2>
<p class="muted">Each name opens its judge sheet: the conversation, the checks, and the before/after plans.</p>
<table><tr><th>scenario</th><th>judges</th><th>task</th><th>time</th><th>actions (failed)</th><th>input tokens</th><th>peak prompt</th><th>new blocking</th><th>judge note</th></tr>
${results.map((r) => {
  const j = judgeOf(r.id)
  const note = judges.get(r.id)?.[0]?.notes ?? ""
  return `<tr><td><a href="sheets/${encodeURIComponent(r.id)}.html">${esc(r.id)}</a><div class="muted">${esc(r.title)}</div></td><td class="n ${j !== undefined && j < 5 ? "low" : j !== undefined && j >= 8 ? "high" : ""}">${j !== undefined ? j.toFixed(0) : "–"}</td><td class="n">${pct(r.taskScore)}</td><td class="n">${sec(r.wallMs)}</td><td class="n">${r.totals.toolCalls} (${r.totals.failedToolCalls})</td><td class="n">${k(r.totals.usage.inputTokens)}</td><td class="n">${k(r.totals.peakInputTokens)}</td><td class="n">${r.validation.blockingIntroduced}</td><td class="muted">${esc(note)}</td></tr>`
}).join("")}</table>
</main></html>`

writeFileSync(path.join(dir, "index.html"), html)
console.log(path.join(dir, "index.html"))
