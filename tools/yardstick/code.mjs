import fs from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import ts from "typescript";
import { walk, metric, run, json, reason, timeBatch, retakeUntilQuiet, rememberLoad } from "./common.mjs";
export async function shape(cwd, result) {
  const counts = [];
  const totals = {
    client: 0,
    state: 0,
    desktop: 0,
    architect: 0,
    migrations: 0,
  };
  const violations = [];
  const config = ts.readConfigFile(
    path.join(cwd, "tsconfig.json"),
    ts.sys.readFile,
  );
  const options = ts.parseJsonConfigFileContent(
    config.config || {},
    ts.sys,
    cwd,
  ).options;
  const resolutionCache = ts.createModuleResolutionCache(
    cwd,
    (p) => p,
    options,
  );
  for (const dir of ["src", "packages"]) {
    const files = [];
    for (const p of (await walk(path.join(cwd, dir))).filter((p) =>
      /\.(?:[cm]?[jt]sx?|css)$/.test(p),
    )) {
      const text = await fs.readFile(p, "utf8");
      const relative = path.relative(cwd, p);
      files.push({
        path: relative,
        lines: text ? text.split("\n").length - Number(text.endsWith("\n")) : 0,
      });
      if (p.endsWith(".css")) continue;
      const source = ts.createSourceFile(
        p,
        text,
        ts.ScriptTarget.Latest,
        true,
        p.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );
      const test = /\.(test|spec)\.|__tests__/.test(relative);
      if (
        dir === "src" &&
        source.statements.some(
          (n) =>
            ts.isExpressionStatement(n) &&
            ts.isStringLiteral(n.expression) &&
            n.expression.text === "use client",
        )
      )
        totals.client++;
      const visit = (n) => {
        if (dir === "src" && !test) {
          if (ts.isCallExpression(n)) {
            if (
              ts.isPropertyAccessExpression(n.expression) &&
              n.expression.name.text === "getState"
            )
              totals.state++;
            if (
              ts.isIdentifier(n.expression) &&
              n.expression.text === "getHearthDesktop"
            )
              totals.desktop++;
          }
          if (
            ts.isBinaryExpression(n) &&
            n.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
            ts.isStringLiteral(n.right) &&
            n.right.text === "architect" &&
            ((ts.isIdentifier(n.left) && n.left.text === "mode") ||
              (ts.isPropertyAccessExpression(n.left) &&
                n.left.name.text === "mode"))
          )
            totals.architect++;
        }
        const specifier =
          ts.isImportDeclaration(n) || ts.isExportDeclaration(n)
            ? n.moduleSpecifier
            : ts.isCallExpression(n) &&
                (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
                  (ts.isIdentifier(n.expression) &&
                    n.expression.text === "require"))
              ? n.arguments[0]
              : null;
        if (specifier && ts.isStringLiteral(specifier)) {
          const target = specifier.text;
          const resolved = ts.resolveModuleName(
            target,
            p,
            options,
            ts.sys,
            resolutionCache,
          ).resolvedModule?.resolvedFileName;
          const destination =
            resolved ??
            (target.startsWith(".")
              ? path.resolve(path.dirname(p), target)
              : null);
          const intoSrc = destination?.startsWith(
            path.join(cwd, "src") + path.sep,
          );
          if (dir === "packages" && intoSrc)
            violations.push({ path: relative, target });
          if (
            dir === "src" &&
            resolved?.startsWith(path.join(cwd, "packages") + path.sep)
          )
            totals.migrations++;
        }
        ts.forEachChild(n, visit);
      };
      visit(source);
    }
    counts.push(...files);
    metric(
      result,
      `code.${dir}.lines`,
      `Lines in ${dir}`,
      "lines",
      files.reduce((s, f) => s + f.lines, 0),
      null,
      dir === "packages" ? "higher" : "lower",
    );
  }
  for (const [id, label] of [
    ["client", "Browser-only declarations"],
    ["state", "Direct state reads outside tests"],
    ["desktop", "Desktop checks"],
    ["architect", "Architect mode checks"],
    ["migrations", "Old application imports of new packages"],
  ])
    metric(
      result,
      `code.${id}`,
      label,
      "count",
      totals[id],
      null,
      id === "migrations" ? "higher" : "lower",
    );
  result.boundaryViolations = violations;
  metric(
    result,
    "code.boundaries",
    "Packages reaching into the old application",
    "count",
    violations.length,
  );
  result.longest = counts.sort((a, b) => b.lines - a.lines).slice(0, 10);
  metric(
    result,
    "code.large",
    "Sources longer than 400 lines",
    "count",
    counts.filter((r) => r.lines > 400).length,
  );
}
export async function suite(cwd, out, result) {
  const state = await fs.mkdtemp(path.join(out, "test-state-"));
  const report = path.join(out, "tests.json");
  await fs.rm(report, { force: true });
  const log = (line) => console.log(`  ${line}`);
  const tests = await retakeUntilQuiet(
    () =>
      run(
        "pnpm",
        [
          "run",
          "test",
          "--reporter=json",
          `--outputFile=${report}`,
          "--maxWorkers=2",
        ],
        cwd,
        path.join(out, "tests.log"),
        { HEARTH_STATE_DIR: state },
      ),
    log,
  );
  rememberLoad(result, tests);
  result.tests = tests.value;
  metric(
    result,
    "tests.ms",
    "Full test suite time",
    "ms",
    tests.valid && tests.value?.code === 0 ? tests.value.ms : null,
    tests.valid
      ? `Test suite failed; see tests.log (exit ${tests.value?.code})`
      : tests.reason,
  );
  const data = await json(report).catch(() => null);
  metric(
    result,
    "tests.count",
    "Tests discovered",
    "tests",
    data?.numTotalTests,
    "Runner did not produce a test count",
    "higher",
  );
  metric(
    result,
    "tests.passed",
    "Tests passing",
    "tests",
    data?.numPassedTests,
    "Runner did not produce a test count",
    "higher",
  );
  const tc = await retakeUntilQuiet(
    () => run("pnpm", ["typecheck"], cwd, path.join(out, "typecheck.log")),
    log,
  );
  rememberLoad(result, tc);
  result.typecheck = tc.value;
  metric(
    result,
    "typecheck.ms",
    "Type checking time",
    "ms",
    tc.valid && tc.value?.code === 0 ? tc.value.ms : null,
    tc.valid ? "Type checking failed; see typecheck.log" : tc.reason,
  );
}
export async function weight(cwd, out, result) {
  const built = await run("pnpm", ["build"], cwd, path.join(out, "build.log"));
  result.build = built;
  for (const id of ["total.raw", "total.gzip", "first.raw", "first.gzip"])
    metric(
      result,
      `weight.${id}`,
      `${id.startsWith("first") ? "First open" : "All studio"} scripts (${id.endsWith("gzip") ? "compressed" : "uncompressed"})`,
      "bytes",
      null,
      "Production build unavailable",
    );
  if (built.code !== 0) return;
  // Vite studios build to dist/studio/assets; older revisions are Next apps.
  const viteAssets = path.join(cwd, "dist/studio/assets");
  const chunksDir = await fs.stat(viteAssets).then(() => viteAssets, () => path.join(cwd, ".next/static/chunks"));
  const chunks = [];
  for (const p of (await walk(chunksDir)).filter((p) => p.endsWith(".js"))) {
    const bytes = await fs.readFile(p);
    const text = bytes.toString();
    const includes = [
      "three",
      "react",
      "lexical",
      "ExploreView",
      "Studio",
      "pdfkit",
      "zod",
      "zustand",
    ].filter((s) => text.includes(s));
    chunks.push({
      path: path.relative(cwd, p),
      raw: bytes.length,
      gzip: gzipSync(bytes).length,
      includes,
    });
  }
  result.chunks = chunks.sort((a, b) => b.raw - a.raw).slice(0, 10);
  for (const kind of ["raw", "gzip"])
    metric(
      result,
      `weight.total.${kind}`,
      `All studio scripts (${kind === "gzip" ? "compressed" : "uncompressed"})`,
      "bytes",
      chunks.length ? chunks.reduce((s, c) => s + c[kind], 0) : null,
      "Unknown build layout",
    );
}
/** Where this version keeps the screen-free house engine. Older commits use `src/`. */
export async function engineSources(cwd) {
  const found = {};
  for (const [key, candidates] of [
    [
      "schema",
      ["src/core/model/schema.ts", "packages/engine/src/core/model/schema.ts"],
    ],
    ["registry", ["src/core/registry.ts", "packages/engine/src/core/registry.ts"]],
    [
      "analysis",
      [
        "src/systems/analysis-registry.ts",
        "packages/engine/src/systems/analysis-registry.ts",
      ],
    ],
    [
      "validation",
      [
        "src/core/validation/run.ts",
        "packages/engine/src/core/validation/run.ts",
      ],
    ],
  ]) {
    for (const rel of candidates) {
      if (
        await fs
          .stat(path.join(cwd, rel))
          .then((s) => s.isFile())
          .catch(() => false)
      ) {
        found[key] = rel;
        break;
      }
    }
  }
  return found;
}
export async function engine(cwd, out, houses, result) {
  const entry = path.join(out, "engine-entry.mjs");
  const sources = await engineSources(cwd);
  const imports = [
    ["parseHouseModel", sources.schema],
    ["runAllValidation", sources.registry],
    ["ANALYSIS_SYSTEMS", sources.analysis],
    ["collectIssues", sources.validation],
  ];
  const schema = sources.schema
    ? await fs.readFile(path.join(cwd, sources.schema), "utf8").catch(() => "")
    : "";
  imports[0][0] = schema.includes("export function parseHouseModel")
    ? "parseHouseModel"
    : "safeParseHouseModel";
  if (imports.some(([, file]) => !file)) {
    result.houses = houses.map((p) => ({
      house: path.basename(p, ".json"),
      error: "House engine modules are not in src or packages/engine",
    }));
  } else {
    const source = `${timeBatch.toString()}
${imports.map(([name, p]) => `import {${name}} from ${JSON.stringify(path.join(cwd, p))};`).join("\n")}
import fs from 'node:fs';
const output=[];
for(const p of ${JSON.stringify(houses)}) {try {
 const raw=JSON.parse(fs.readFileSync(p,'utf8'));
 let model;
 const loadMs=timeBatch(()=>{const parsed=${imports[0][0]}(raw); model=parsed.data ?? parsed; if(parsed.success===false) throw Error(parsed.message);}).mean;
 let issues;
 const checkMs=timeBatch(()=>{issues=collectIssues(model,ANALYSIS_SYSTEMS);}).mean;
 output.push({house:p.split('/').pop().replace('.json',''),loadMs,checkMs,blocking:issues.filter(i=>i.blocking ?? i.severity==='error').length,nonblocking:issues.filter(i=>!(i.blocking ?? i.severity==='error')).length});
} catch(e) {output.push({house:p.split('/').pop().replace('.json',''),error:String(e)})}}
console.log(JSON.stringify(output));`;
    await fs.writeFile(entry, source);
    try {
      const bundled = path.join(out, "engine.cjs");
      await build({
        entryPoints: [entry],
        outfile: bundled,
        bundle: true,
        platform: "node",
        format: "cjs",
        tsconfig: path.join(cwd, "tsconfig.json"),
        logLevel: "silent",
      });
      const runResult = await retakeUntilQuiet(
        () => run("node", [bundled], cwd, path.join(out, "engine.log")),
        (line) => console.log(`  ${line}`),
      );
      rememberLoad(result, runResult);
      if (!runResult.valid) throw Error(runResult.reason);
      if (runResult.value.code !== 0)
        throw Error("Engine adapter failed; see engine.log");
      result.houses = JSON.parse(
        (await fs.readFile(path.join(out, "engine.log"), "utf8"))
          .trim()
          .split("\n")
          .at(-1),
      );
    } catch (e) {
      result.houses = houses.map((p) => ({
        house: path.basename(p, ".json"),
        error: reason(e),
      }));
    }
  }
  for (const house of result.houses)
    for (const [key, label, unit] of [
      ["loadMs", "Load time", "ms"],
      ["checkMs", "Full house check", "ms"],
      ["blocking", "Blocking findings", "findings"],
      ["nonblocking", "Other findings", "findings"],
    ])
      metric(
        result,
        `engine.${house.house}.${key}`,
        `${house.house}: ${label}`,
        unit,
        house[key],
        house.error,
      );
}

/**
 * The mission number: how many houses are ready, and how much of what they owe is proven on a verified record, by the readiness ledger of the version measured, over the frozen houses and
 * the bench houses of this checkout (the same on every revision). Aggregate numbers only: no house is named. A revision with no readiness ledger reports nothing, with the reason; one with no
 * scoreboard (`packages/rules/src/scoreboard.ts`) still reports the shares, from the ledger's own summary, and leaves the breakdown of the provisional empty.
 */
/**
 * The readiness scoreboard of a revision. The probe is timed with the rest of the yardstick, so it waits for a quiet machine and retakes a sample taken under load. `options.quiet: false` takes it once, at
 * once: for a test of the shares themselves, which are counts and do not depend on the machine's load.
 */
export async function readiness(cwd, out, houses, result, options = {}) {
  const ledgerFile = path.join(cwd, "packages/rules/src/ledger.ts");
  const scoreFile = path.join(cwd, "packages/rules/src/scoreboard.ts");
  const has = (f) => fs.stat(f).then(() => true, () => false);
  const sources = await engineSources(cwd);
  const schema = sources.schema ? await fs.readFile(path.join(cwd, sources.schema), "utf8").catch(() => "") : "";
  const parse = schema.includes("export function parseHouseModel") ? "parseHouseModel" : "safeParseHouseModel";
  const withLedger = await has(ledgerFile);
  const withBoard = await has(scoreFile);
  // From the revision that reads the architecture check off the compiler's building, the engine's check needs the checks package loaded; an earlier revision has none.
  const checksFile = path.join(cwd, "packages/checks/src/index.ts");
  const withChecks = await has(checksFile);
  const rows = [
    ["housesReady", "Houses ready", "houses", "higher"],
    ["provenShare", "Proven on a verified record, share of all obligations", "%", "higher"],
    ["provisionalShare", "Provisional, share of all obligations", "%", "lower"],
    ["needsInputShare", "Needs input, share of all obligations", "%", "lower"],
    ["notMetShare", "Not met, share of all obligations", "%", "lower"],
    ["kindsNotChecked", "Kinds the ledger does not check", "kinds", "lower"],
    ["housesBlockedOnlyByUnchecked", "Houses held back only by the kinds not checked", "houses", "lower"],
    ["cause.no-finding", "Provisional on no finding (nothing measured)", "obligations", "lower"],
    ["cause.stand-in", "Provisional on a stand-in", "obligations", "lower"],
    ["cause.unverified-record", "Provisional on an unverified record", "obligations", "lower"],
    ["cause.rule-of-thumb", "Provisional on a rule of thumb", "obligations", "lower"],
    ["cause.no-source", "Provisional on no stated source", "obligations", "lower"],
    ["cause.typed-in-fact", "Provisional on a typed-in fact", "obligations", "lower"],
  ];
  let measured = {};
  let failure = !sources.schema ? "House engine modules are not in src or packages/engine" : withLedger ? undefined : "This revision has no readiness ledger";
  if (!failure) {
    const entry = path.join(out, "readiness-entry.mjs");
    const source = `${withChecks ? `import ${JSON.stringify(checksFile)};\n` : ""}import {${parse}} from ${JSON.stringify(path.join(cwd, sources.schema))};
import {buildLedger} from ${JSON.stringify(ledgerFile)};
${withBoard ? `import {scoreboard} from ${JSON.stringify(scoreFile)};` : ""}
import fs from 'node:fs';
const houses=[];
for(const p of ${JSON.stringify(houses)}) {
 const parsed=${parse}(JSON.parse(fs.readFileSync(p,'utf8')));
 if(parsed.success===false) throw Error('cannot read a house: '+parsed.message);
 houses.push({label:p.split('/').pop(),ledger:buildLedger(parsed.data ?? parsed)});
}
const n=houses.length, ready=houses.filter(h=>h.ledger.ready).length;
const sum=(f)=>houses.reduce((a,h)=>a+f(h.ledger.summary),0);
const total=sum(s=>s.total), share=(x)=>total?Math.round(10000*x/total)/100:0;
const out={housesReady:ready,houses:n,obligations:total,provenShare:share(sum(s=>s.proven+s.provenUs)),provisionalShare:share(sum(s=>s.provisional)),needsInputShare:share(sum(s=>s.needsInput)),notMetShare:share(sum(s=>s.failed)),kindsNotChecked:houses[0]?.ledger.notChecked.length??0,housesBlockedOnlyByUnchecked:houses.filter(h=>{const s=h.ledger.summary;return !h.ledger.ready&&(h.ledger.facts?.counts?.rooms??0)>=3&&s.failed+s.needsInput+s.provisional+s.provenUs+s.unownedBlocking===0}).length};
${withBoard ? "for(const c of scoreboard(houses).causes) out['cause.'+c.cause]=c.n;" : ""}
console.log(JSON.stringify(out));`;
    await fs.writeFile(entry, source);
    try {
      const bundled = path.join(out, "readiness.cjs");
      await build({ entryPoints: [entry], outfile: bundled, bundle: true, platform: "node", format: "cjs", tsconfig: path.join(cwd, "tsconfig.json"), logLevel: "silent" });
      const take = () => run("node", [bundled], cwd, path.join(out, "readiness.log"));
      const runResult = options.quiet === false ? { valid: true, value: await take(), samples: [], reason: null } : await retakeUntilQuiet(take, (line) => console.log(`  ${line}`));
      rememberLoad(result, runResult);
      if (!runResult.valid) throw Error(runResult.reason);
      if (runResult.value.code !== 0) throw Error("Readiness probe failed; see readiness.log");
      measured = JSON.parse((await fs.readFile(path.join(out, "readiness.log"), "utf8")).trim().split("\n").at(-1));
    } catch (e) {
      failure = reason(e);
    }
  }
  // what was scored is workload, not a measure: kept beside the metrics so a reader knows what the shares are shares of
  result.readiness = failure ? { error: failure } : { houses: measured.houses, obligations: measured.obligations };
  for (const [key, label, unit, direction] of rows) {
    const why = failure ?? (key.startsWith("cause.") && !withBoard ? "This revision has no scoreboard to break the provisional down" : undefined);
    metric(result, `readiness.${key}`, label, unit, why ? null : measured[key], why, direction);
  }
}
