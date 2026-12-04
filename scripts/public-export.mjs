#!/usr/bin/env node
// Builds the public copy of Hearth (github.com/cochon123/hearth) from a commit of this repository.
//
//   node scripts/public-export.mjs --out <dir> [--ref <ref>]   write the public tree of <ref> (default HEAD) into a new or empty <dir>, to look at
//   node scripts/public-export.mjs --push                     publish the tip of github main as one new commit on the public main
//
// Only main's tip is published, and only by the same filter it carries: an older commit can hold generators under paths
// today's filter does not name (they moved), so it is never published.
//
// What stays private is listed in scripts/public-paths.mjs. The export refuses to finish when a public file still imports
// a private one, so the public copy always stands on its own.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PRIVATE_SCRIPTS, isPrivatePath } from "./public-paths.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_REPO = "cochon123/hearth";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 30, windowsHide: true, ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${result.error?.message ?? result.stderr}`);
  return result.stdout;
}
const git = (args, options) => run("git", args, options);

const CODE = /\.(?:[cm]?[jt]sx?)$/;
// An import's specifier: static and dynamic imports (comments allowed before the specifier, a template literal without
// substitutions), re-exports, require, and vitest's module mocks.
const COMMENTS = String.raw`(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*`;
const BEFORE = String.raw`(?:\bfrom|(?:\bimport|\brequire|\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock))\s*${COMMENTS}\(|^\s*import)`;
const SPECIFIER = new RegExp(String.raw`${BEFORE}\s*${COMMENTS}(["'\`])([^"'\`$]+)\1`, "gm");
const EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs", "/index.ts", "/index.tsx", "/index.mjs", "/index.js"];

/** Workspace packages by name, with their export maps, read from the full tree. */
function readWorkspacePackages(files, read) {
  const packages = new Map();
  for (const file of files) {
    if (!/^packages\/[^/]+\/package\.json$/.test(file)) continue;
    const json = JSON.parse(read(file));
    packages.set(json.name, { dir: path.posix.dirname(file), exports: json.exports ?? { ".": json.main ?? "src/index.ts" } });
  }
  return packages;
}

/** The repository files an import may mean; any one existing in the full tree is the file it resolves to. */
function candidates(from, specifier, packages) {
  const bases = [];
  if (specifier.startsWith(".")) bases.push(path.posix.join(path.posix.dirname(from), specifier));
  else if (specifier.startsWith("@/")) {
    const rest = specifier.slice(2);
    const engine = from.startsWith("packages/engine/");
    bases.push(...(engine ? [`packages/engine/src/${rest}`] : [`src/${rest}`, `packages/engine/src/${rest}`]));
  } else {
    const match = /^(@hearth\/[^/]+)(\/.*)?$/.exec(specifier);
    const pkg = match && packages.get(match[1]);
    if (!pkg) return [];
    const target = pkg.exports[`.${match[2] ?? ""}`];
    bases.push(typeof target === "string" ? path.posix.join(pkg.dir, target) : path.posix.join(pkg.dir, `src${match[2] ?? "/index"}`));
  }
  return bases.flatMap((base) => EXTENSIONS.map((ext) => path.posix.normalize(base + ext)));
}

/** A specifier without its query (`?raw`, `?url`) or hash. */
function bare(specifier) {
  return specifier.replace(/[?#].*$/, "");
}

/** Public files that import a private one, as "file -> specifier". */
export function findPrivateImports(files, read) {
  const all = new Set(files);
  const packages = readWorkspacePackages(files, read);
  const leaks = [];
  for (const file of files) {
    if (isPrivatePath(file) || !CODE.test(file)) continue;
    for (const [, , written] of read(file).matchAll(SPECIFIER)) {
      const specifier = bare(written);
      const resolved = candidates(file, specifier, packages).find((name) => all.has(name) || all.has(name.replace(/\.js$/, ".ts")));
      const target = resolved && (all.has(resolved) ? resolved : resolved.replace(/\.js$/, ".ts"));
      if (target && isPrivatePath(target)) leaks.push(`${file} -> ${specifier}`);
    }
  }
  return leaks;
}

/** The export writes only into a new or empty folder: it never deletes anything that was there. */
function assertSafeDestination(out) {
  const target = path.resolve(out);
  if (fs.existsSync(target) && (!fs.statSync(target).isDirectory() || fs.readdirSync(target).length > 0)) {
    throw new Error(`${target} is not a new or empty folder; the export writes only into one.`);
  }
}

/** Writes the public tree of `ref` into `out`, and returns the commit it came from. */
export function exportPublicTree(ref, out) {
  assertSafeDestination(out);
  // One commit for the list, the leak check and the archive, however the ref moves meanwhile.
  const sha = git(["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  const files = git(["ls-tree", "-r", "--name-only", "-z", sha]).split("\0").filter(Boolean);
  const read = (file) => git(["show", `${sha}:${file}`]);
  const leaks = findPrivateImports(files, read);
  if (leaks.length) throw new Error(`These public files import private ones; move the shared part into a public file first:\n${leaks.join("\n")}`);

  fs.mkdirSync(out, { recursive: true });
  // The archive goes through a file of its own (it is too large for memory); tar ships with Windows 10 and later.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-public-"));
  try {
    const archive = path.join(scratch, "tree.tar");
    git(["archive", "--format=tar", `--output=${archive}`, sha]);
    run("tar", ["-x", "-f", archive, "-C", out]);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  for (const file of files) if (isPrivatePath(file)) fs.rmSync(path.join(out, file), { force: true });
  removeEmptyDirs(out);
  const leftovers = files.filter((file) => isPrivatePath(file) && fs.existsSync(path.join(out, file)));
  if (leftovers.length) throw new Error(`Private files reached the public tree:\n${leftovers.join("\n")}`);

  rewriteManifests(out);
  return { sha, kept: files.filter((file) => !isPrivatePath(file)).length, removed: files.filter(isPrivatePath).length };
}

function removeEmptyDirs(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (item.isDirectory()) removeEmptyDirs(path.join(dir, item.name));
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

/** package.json files without the scripts and package entry points that point at private files. */
function rewriteManifests(out) {
  const manifest = path.join(out, "package.json");
  const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
  for (const name of PRIVATE_SCRIPTS) delete pkg.scripts[name];
  fs.writeFileSync(manifest, `${JSON.stringify(pkg, null, 2)}\n`);
  const packages = path.join(out, "packages");
  for (const dir of fs.readdirSync(packages)) {
    const file = path.join(packages, dir, "package.json");
    if (!fs.existsSync(file)) continue;
    const json = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!json.exports || typeof json.exports !== "object") continue;
    let changed = false;
    for (const [entry, target] of Object.entries(json.exports)) {
      if (typeof target === "string" && isPrivatePath(path.posix.join("packages", dir, target))) {
        delete json.exports[entry];
        changed = true;
      }
    }
    if (changed) fs.writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  }
}

/** The filter files must be the ones the published commit carries, so the filter matches the paths of that commit. */
const FILTER_FILES = ["scripts/public-paths.mjs", "scripts/check-delivery-boundary.mjs", "scripts/public-export.mjs"];

function publish() {
  // The private repository's remote, whatever it is called here.
  const remote = git(["remote", "-v"]).split("\n").find((line) => /github\.com[:/]cochon123\/hearth-ai(?:\.git)?\s/.test(line))?.split(/\s/)[0];
  if (!remote) throw new Error("No remote points to github.com/cochon123/hearth-ai.");
  git(["fetch", "--quiet", remote, "main"]);
  const ref = `${remote}/main`;
  const sha = git(["rev-parse", "--verify", `${ref}^{commit}`]).trim();
  const stale = FILTER_FILES.filter((file) => git(["show", `${sha}:${file}`]) !== fs.readFileSync(path.join(root, file), "utf8"));
  if (stale.length) throw new Error(`Run this from a checkout of github main's tip: these differ from it:\n${stale.join("\n")}`);
  // Each run has folders of its own, so two runs at once cannot mix their trees; the push refuses the slower one.
  const parent = path.join(root, "work/public-mirror");
  fs.mkdirSync(parent, { recursive: true });
  const work = fs.mkdtempSync(path.join(parent, "run-"));
  try {
    const tree = path.join(work, "tree");
    const clone = path.join(work, "repo");
    exportPublicTree(sha, tree);
    const version = JSON.parse(git(["show", `${sha}:package.json`])).version;

    const url = `https://github.com/${PUBLIC_REPO}.git`;
    const cloned = spawnSync("git", ["clone", "--depth", "1", url, clone], { stdio: "inherit" });
    if (cloned.error || cloned.status !== 0) throw new Error(`Could not clone ${url}. Create the public repository first.`);
    const inClone = (args) => git(args, { cwd: clone });

    for (const item of fs.readdirSync(clone)) if (item !== ".git") fs.rmSync(path.join(clone, item), { recursive: true, force: true });
    fs.cpSync(tree, clone, { recursive: true });
    inClone(["add", "-A"]);
    if (!inClone(["status", "--porcelain"]).trim()) {
      console.log("The public copy already matches this commit.");
      return;
    }
    inClone(["commit", "-q", "-m", `Hearth ${version} (${sha.slice(0, 8)})`]);
    inClone(["push", "origin", "HEAD:main"]);
    console.log(`Published ${sha.slice(0, 8)} to https://github.com/${PUBLIC_REPO}`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const ref = option("--ref") ?? "HEAD";
  if (args.includes("--push")) {
    if (option("--ref")) throw new Error("--push publishes github main's tip only.");
    publish();
  }
  else if (option("--out")) {
    const { kept, removed } = exportPublicTree(ref, path.resolve(option("--out")));
    console.log(`Public tree of ${ref}: ${kept} files kept, ${removed} kept private.`);
  } else {
    console.error("Usage: node scripts/public-export.mjs --out <new or empty dir> [--ref <ref>] | --push");
    process.exit(2);
  }
}
