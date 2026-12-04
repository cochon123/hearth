// What a real-app check run is asked to do: which steps, in which mode. One parser for run.sh (which starts what the steps need) and for the driver (which runs them), so the two can never
// disagree, and a run that was asked for something it does not know stops before anything starts instead of running nothing and passing.
//
//   node tools/real-app-check/args.mjs [--mode simple|architect] <step>...     prints the run as shell variables for run.sh, or says what is wrong and exits 2
//
// A step that forces a mode (the plan, 3D, walkthrough and views steps work in Architect; the phone, stranger, pictures and shots steps in Simple) runs in it whatever the run's mode, and asking for the other one is
// refused. Every other step runs in the run's mode, Simple unless `--mode` says otherwise. Every step checks, when it starts, the mode and the host it actually got.

/** host: where the houses live in that step (the paired daemon of the dev server, the browser's own helper on the built studio, or the desktop app). */
export const STEPS = {
  browser: { host: "daemon", what: "open, edit, undo, rename, duplicate, switch, close and reopen a house" },
  ai: { host: "daemon", what: "AI turns: preview, merge, edits while the AI works, stop, reload, a second window, switching house mid-turn, switching layout mid-turn" },
  old: { host: "daemon", what: "three of the owner's saved houses open on their history (read-only copies)" },
  houses: { host: ["daemon", "browser"], qa: true, what: "where houses live, close and reopen, two windows on one house, switching houses; on the paired Hearth and on the browser's own helper" },
  practice: { host: "browser", qa: true, dev: false, what: "Practice through the house service in a browser with no daemon" },
  journal: { host: "daemon", what: "the conversation journal in IndexedDB" },
  claude: { host: "daemon", fake: "claude", what: "a turn and a stopped turn on Claude (a fake one)" },
  grok: { host: "daemon", fake: "grok", what: "a turn and a stopped turn on Grok Build (a fake one)" },
  desktop: { host: "desktop", alone: true, dev: false, what: "the desktop shell: houses on disk, rename, duplicate, switch, an AI turn and its journal, an edit, a reload and a house switch in the middle of a turn, an old house folder, quitting" },
  plan: { host: "daemon", forces: "architect", what: "the plan by mouse, touch and keyboard: tools, picking, dragging, pinch" },
  three: { host: "daemon", forces: "architect", what: "the 3D view: orbit, an edit, selecting a building system, cutting away the floors above" },
  walk: { host: "daemon", forces: "architect", what: "the walkthrough: walking, floors, pictures, an edit while walking" },
  phone: { host: "daemon", forces: "simple", what: "Simple at 390 x 844 with touch" },
  stranger: { host: "daemon", forces: "simple", what: "Simple as a stranger meets it: Tab through it (each control named by its visible words), the plan, 3D and the walkthrough reached and moved with keys alone, and nothing technical in what it shows or names" },
  views: { host: "daemon", forces: "architect", what: "one AI turn seen in the plan, 3D and the walkthrough, and a house set aside under them" },
  inventory: { host: "daemon", what: "every control a person can reach, and every list of actions, compared with src/shell/__inventory__/<mode>.json" },
  edits: { host: "daemon", what: "the hand edits (box selection, drag, Delete, the plan's and 3D's right-click menus) and the hidden-parts bar, in the run's mode" },
  pictures: { host: "daemon", forces: "simple", writes: true, what: "pictures of Simple's phone plan for a pull request (writes docs/pr-pictures)" },
  canvas: { host: "daemon", forces: "architect", what: "the house panel: resizing the window in 3D and in the walkthrough, the view switcher, the walkthrough's bar, the plan check strip while the AI works" },
  shots: { host: "daemon", forces: "simple", writes: true, what: "pictures of Simple at 1440 x 900 and 390 x 844 with touch, and of Architect at 1440 x 900, for a pull request (writes RAC_SHOTS_DIR)" },
};

export const MODES = ["simple", "architect"];
export const MODE_WORDS = { simple: "Simple", architect: "Architect" };
/** The studio's own name for each mode (`ExperienceMode`). */
export const STUDIO_MODE = { simple: "beginner", architect: "architect" };

export class UsageError extends Error {}

/** `argv` without the program: `["--mode", "architect", "browser", "ai"]`. Throws `UsageError` with a plain sentence. */
export function parseArgs(argv) {
  let mode = null;
  const steps = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mode" || arg.startsWith("--mode=")) {
      const value = arg === "--mode" ? argv[++i] : arg.slice("--mode=".length);
      if (!MODES.includes(value)) throw new UsageError(`--mode takes simple or architect, not ${value === undefined ? "nothing" : JSON.stringify(value)}`);
      if (mode !== null && mode !== value) throw new UsageError(`--mode is given twice (${mode}, ${value})`);
      mode = value;
    } else if (arg === "--lang" || arg.startsWith("--lang=")) {
      throw new UsageError("--lang is not available yet: the studio has no language setting until slice S7a of docs/rebuild/step6-layouts.md");
    } else if (arg.startsWith("-")) {
      throw new UsageError(`unknown option ${JSON.stringify(arg)}; the options are --mode simple|architect`);
    } else if (!Object.hasOwn(STEPS, arg)) {
      throw new UsageError(`unknown step ${JSON.stringify(arg)}; the steps are ${Object.keys(STEPS).join(", ")}`);
    } else if (!steps.includes(arg)) {
      steps.push(arg);
    }
  }
  if (steps.length === 0) throw new UsageError(`no step named, so nothing would be checked; name one or more of ${Object.keys(STEPS).join(", ")}`);
  const alone = steps.filter((s) => STEPS[s].alone);
  if (alone.length && steps.length > 1) throw new UsageError(`${alone[0]} runs on its own (it starts the desktop shell instead of a browser); run the other steps separately`);
  if (mode !== null) {
    for (const s of steps) {
      const forced = STEPS[s].forces;
      if (forced && forced !== mode) throw new UsageError(`${s} always runs in ${MODE_WORDS[forced]}, so --mode ${mode} contradicts it; run it without --mode or with --mode ${forced}`);
    }
  }
  const runMode = mode ?? "simple";
  return {
    steps,
    mode: runMode,
    /** The mode each step will run in. */
    modeOf: Object.fromEntries(steps.map((s) => [s, STEPS[s].forces ?? runMode])),
    dev: steps.some((s) => STEPS[s].dev !== false),
    qa: steps.some((s) => STEPS[s].qa),
    desktop: steps.includes("desktop"),
    fakes: [...new Set(steps.map((s) => STEPS[s].fake).filter(Boolean))],
  };
}

/** For run.sh: the run as shell variables (`RAC_STEPS`, `RAC_MODE`, `RAC_DEV`, `RAC_QA`, `RAC_DESKTOP`, `RAC_FAKES`). */
export function shellVariables(run) {
  return [
    `RAC_STEPS='${run.steps.join(" ")}'`,
    `RAC_MODE='${run.mode}'`,
    `RAC_DEV=${run.dev ? 1 : 0}`,
    `RAC_QA=${run.qa ? 1 : 0}`,
    `RAC_DESKTOP=${run.desktop ? 1 : 0}`,
    `RAC_FAKES='${run.fakes.join(" ")}'`,
  ].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    console.log(shellVariables(parseArgs(process.argv.slice(2))));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`[run] ${error.message}`);
    process.exit(2);
  }
}
