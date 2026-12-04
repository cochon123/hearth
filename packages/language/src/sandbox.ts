/**
 * Runs a short script where it can reach nothing.
 *
 * The script runs inside QuickJS compiled to WebAssembly: its own small JavaScript engine in its own memory.
 * It is given plain data and hands back plain data. There is no file, network, clock, timer, module loader or
 * way to reach the program that started it, because none of those exist in that engine. The host sets a time
 * limit, which stops even `while (true) {}`, and two memory limits: the engine's own count of what the script holds,
 * checked while it runs, and a hard ceiling on the WebAssembly memory itself, which the script cannot grow past.
 * Each run gets its own engine instance and its own memory, so a run that ends badly cannot affect the next.
 *
 * Why this and not `new Function` or `node:vm`: those run in the same engine as the program, where one missed
 * name (`constructor.constructor("return process")()`) reaches everything. Here, a script that escapes its
 * own checks has still only reached an empty room.
 */
import { formatNumber } from "@hearth/words";
import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSRuntime, type QuickJSContext, type QuickJSSyncVariant, type QuickJSWASMModule } from "quickjs-emscripten-core";
import type { Json } from "./value";

export interface SandboxLimits {
  /** Wall time for the whole script. */
  timeoutMs: number;
  /** Most memory the script's engine may hold. */
  memoryBytes: number;
  /** Deepest the script may call itself. */
  stackBytes: number;
  /** Longest answer accepted; a longer one is refused, never cut short. */
  maxResultChars: number;
}

export const DEFAULT_LIMITS: SandboxLimits = {
  timeoutMs: 3000,
  memoryBytes: 128 * 1024 * 1024,
  stackBytes: 1024 * 1024,
  maxResultChars: 2_000_000,
};

type Variant = QuickJSSyncVariant;

let baseVariant: Promise<Variant> | null = null;

/** The engine is loaded the first time a script runs, never before: pages that never run a script do not pay for it. */
function loadVariant(): Promise<Variant> {
  baseVariant ??= import("@jitl/quickjs-singlefile-browser-release-sync").then((m) => m.default as Variant);
  return baseVariant;
}

const PAGE = 65536;
/** The least memory this engine build starts with (256 pages); the script's allowance comes on top of it. */
const ENGINE_PAGES = 256;

/** A fresh engine whose memory can never grow past what the script is allowed on top of the engine's own start. */
async function freshEngine(limits: SandboxLimits): Promise<QuickJSWASMModule> {
  const pages = ENGINE_PAGES + Math.ceil(limits.memoryBytes / PAGE);
  const wasmMemory = new WebAssembly.Memory({ initial: ENGINE_PAGES, maximum: pages });
  return newQuickJSWASMModuleFromVariant(newVariant(await loadVariant(), { wasmMemory }));
}

export type SandboxResult = { ok: true; value: Json } | { ok: false; reason: "time" | "memory" | "error" | "too-large"; message: string };

/** How often the memory count is taken while a script runs: it walks the heap, so not on every tick. */
const MEMORY_CHECK_EVERY_MS = 5;

/**
 * Run `setup` (trusted code that defines `globalThis.__run`), then `script`'s function, then `__run()`.
 * `input` is available to the trusted code as the global `__inputText` (JSON). `__run` leaves its answer in the global
 * `__output` as text, so only data can leave. Line numbers in a failure refer to the person's own script.
 * Never throws: whatever goes wrong, including the engine failing to shut down after a stack overflow, is a result.
 */
export async function runSandboxed(setup: string, script: string, input: Json, limits: SandboxLimits = DEFAULT_LIMITS): Promise<SandboxResult> {
  let runtime: QuickJSRuntime | null = null;
  let vm: QuickJSContext | null = null;
  let result: SandboxResult;
  try {
    const quickjs = await freshEngine(limits);
    runtime = quickjs.newRuntime();
    vm = runtime.newContext();
    result = execute(runtime, vm, setup, script, input, limits);
  } catch (error) {
    result = { ok: false, reason: "error", message: `The script could not be run (${error instanceof Error ? error.message : "unknown problem"}).` };
  }
  try {
    vm?.dispose();
    runtime?.dispose();
  } catch {
    // A runaway recursion can leave the engine unable to free itself. Its memory is its own and is dropped with it;
    // the answer is that the script failed.
    return { ok: false, reason: "error", message: "The script called itself too deeply and was stopped." };
  }
  return result;
}

function execute(runtime: QuickJSRuntime, vm: QuickJSContext, setup: string, script: string, input: Json, limits: SandboxLimits): SandboxResult {
  const deadline = Date.now() + limits.timeoutMs;
  let timedOut = false;
  let overMemory = false;
  let lastCheck = 0;
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(limits.stackBytes);
  runtime.setInterruptHandler(() => {
    const now = Date.now();
    if (now > deadline) timedOut = true;
    // This build cannot charge array storage to the limit above, so what the engine reports it holds is the budget.
    if (!timedOut && !overMemory && now - lastCheck >= MEMORY_CHECK_EVERY_MS) {
      lastCheck = now;
      const usage = runtime.computeMemoryUsage();
      const used = (vm.dump(usage) as { memory_used_size?: number }).memory_used_size ?? 0;
      usage.dispose();
      if (used > limits.memoryBytes) overMemory = true;
    }
    return timedOut || overMemory;
  });
  const failure = (error: unknown, lineShift: number): SandboxResult => {
    if (timedOut) return { ok: false, reason: "time", message: `The script took longer than ${Math.round(limits.timeoutMs / 100) / 10} seconds and was stopped.` };
    const e = error as { name?: string; message?: string; stack?: string } | string;
    const message = typeof e === "string" ? e : `${e.name ?? "Error"}: ${e.message ?? ""}`.trim();
    if (overMemory || /out of memory/i.test(message)) return { ok: false, reason: "memory", message: "The script used more memory than it is allowed and was stopped." };
    if (/stack/i.test(message) && /overflow|too much recursion|exceed/i.test(message)) return { ok: false, reason: "error", message: "The script called itself too deeply and was stopped." };
    const at = typeof e === "string" ? null : /script\.js:(\d+)(?::(\d+))?/.exec(e.stack ?? "");
    const line = at ? Number(at[1]) - lineShift : null;
    return { ok: false, reason: "error", message: line && line > 0 ? `${message} (script line ${line})` : message };
  };
  const inputText = vm.newString(JSON.stringify(input));
  vm.setProp(vm.global, "__inputText", inputText);
  inputText.dispose();

  const prepared = vm.evalCode(setup, "setup.js");
  if (prepared.error) {
    const error = vm.dump(prepared.error);
    prepared.error.dispose();
    return failure(error, 0);
  }
  prepared.value.dispose();

  const defined = vm.evalCode(`globalThis.__userFunction = (function (house, log, measure) {\n"use strict";\n${script}\n});`, "script.js");
  if (defined.error) {
    const error = vm.dump(defined.error);
    defined.error.dispose();
    return failure(error, 2);
  }
  defined.value.dispose();

  const ran = vm.evalCode("__run()", "run.js");
  if (ran.error) {
    const error = vm.dump(ran.error);
    ran.error.dispose();
    return failure(error, 2);
  }
  ran.value.dispose();

  // The length is read inside the engine, so a huge answer is refused before any of it is copied out.
  const size = vm.evalCode("typeof __output === 'string' ? __output.length : -1", "size.js");
  if (size.error) {
    size.error.dispose();
    return { ok: false, reason: timedOut ? "time" : overMemory ? "memory" : "error", message: "The script left no answer." };
  }
  const length = vm.getNumber(size.value);
  size.value.dispose();
  if (length > limits.maxResultChars) {
    return { ok: false, reason: "too-large", message: `The answer is ${formatNumber(length, { lang: "en" })} characters long; ask for less (the limit is ${formatNumber(limits.maxResultChars, { lang: "en" })}).` };
  }
  if (length <= 0) return { ok: false, reason: "error", message: "The script left no answer." };
  const out = vm.evalCode("__output", "result.js");
  if (out.error) {
    out.error.dispose();
    return { ok: false, reason: "error", message: "The script left no answer." };
  }
  const text = vm.getString(out.value);
  out.value.dispose();
  try {
    return { ok: true, value: JSON.parse(text) as Json };
  } catch {
    return { ok: false, reason: "error", message: "The script's answer could not be read." };
  }
}
