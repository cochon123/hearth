import "@hearth/checks";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { Command as Program } from "commander";
import { countBySeverity, findingsSummary } from "@/core/validation";
import type { Issue } from "@/core/validation/types";
import type { Command } from "@/core/commands/types";
import { createEmptyHouse } from "@/core/samples/empty";
import { runAllValidation } from "@/core/registry";
import { collectQuantities } from "@/core/quantities";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import { buildDefaultHouse } from "@/systems/sample";
import { isRoom } from "@/core/model/guards";
import { applyCommandsToClone } from "@/ai/apply";
import { getCommandCatalog } from "@/ai/catalog";
import { HEARTH_DAEMON_PORT } from "@/ai/daemon";
import { isSendPlatform, sendPlatformLabel } from "@/core/bim/presentation";
// The agent, the daemon and the delivery service load only for the commands that
// use them, so the house commands (init, inspect, validate, quantities, apply)
// run on the engine package alone.
import { ansi } from "./ansi";
import { DEFAULT_HOUSE_FILE, jsonOut, loadHouse, readStdin, resolveHousePath, saveHouse } from "./io";

function fail(message: string, code = 1): never {
  process.stderr.write(`${ansi.red("error")} ${message}\n`);
  process.exit(code);
}

process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(0);
});

function printIssues(issues: Issue[]): void {
  if (issues.length === 0) {
    process.stdout.write(`${ansi.green("No issues.")}\n`);
    return;
  }
  for (const issue of issues) {
    const sev =
      issue.severity === "error"
        ? ansi.red("need")
        : issue.severity === "warning"
          ? ansi.yellow("look")
          : ansi.dim("note");
    const title = issue.title ?? issue.message;
    process.stdout.write(
      `${sev}  ${ansi.dim((issue.systemId).padEnd(12))} ${title}  ${ansi.dim(issue.elementIds.join(","))}\n`,
    );
    if (issue.suggestion) {
      process.stdout.write(`      ${ansi.dim(issue.suggestion)}\n`);
    }
  }
}

function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return Promise.resolve(false);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(/^\s*y(es)?\s*$/i.test(answer));
    });
  });
}

const program = new Program()
  .name("hearth")
  .description("Hearth CLI — inspect, validate, and ask an AI to edit a house document.")
  .version("0.1.0");

program
  .command("init")
  .description("Write a house.hearth.json in the current directory")
  .option("--template <name>", "sample or empty", "sample")
  .option("-f, --file <path>", "output path", DEFAULT_HOUSE_FILE)
  .action((opts: { template: string; file: string }) => {
    const dest = resolveHousePath(opts.file);
    if (fs.existsSync(dest)) fail(`${dest} already exists.`);
    const template = opts.template === "empty" ? "empty" : "sample";
    const model = template === "empty" ? createEmptyHouse() : buildDefaultHouse();
    saveHouse(dest, model);
    process.stdout.write(`${ansi.gold("Wrote")} ${dest} (${template})\n`);
  });

program
  .command("inspect")
  .description("Summarise levels, rooms, elements, and issues")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--json", "machine output")
  .action((opts: { file: string; json?: boolean }) => {
    const file = resolveHousePath(opts.file);
    const model = loadHouse(file);
    const issues = runAllValidation(model, ENGINE_SYSTEMS);
    const counts = countBySeverity(issues);
    const rooms = Object.values(model.elements).filter(isRoom);
    const perSystem: Record<string, number> = {};
    for (const el of Object.values(model.elements)) {
      perSystem[el.systemId] = (perSystem[el.systemId] ?? 0) + 1;
    }
    const payload = {
      file,
      name: model.name,
      id: model.id,
      levels: model.levels.map((l) => ({ id: l.id, name: l.name, elevationMm: l.elevationMm })),
      rooms: rooms.length,
      elements: Object.keys(model.elements).length,
      perSystem,
      issues: counts,
    };
    if (opts.json) {
      jsonOut(payload);
      return;
    }
    process.stdout.write(`${ansi.bold(model.name)}\n`);
    process.stdout.write(
      `${ansi.dim("Levels")}  ${model.levels.map((l) => l.name).join(", ")}\n`,
    );
    process.stdout.write(`${ansi.dim("Rooms")}   ${rooms.length}\n`);
    process.stdout.write(`${ansi.dim("Elements")} ${payload.elements}\n`);
    for (const [id, n] of Object.entries(perSystem).sort()) {
      process.stdout.write(`  ${id.padEnd(14)} ${n}\n`);
    }
    process.stdout.write(
      `${ansi.dim("Findings")}  ${findingsSummary(issues)}\n`,
    );
  });

program
  .command("ledger")
  .description("What the house owes, and whether each requirement is proven, not met, or waiting for an answer")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--since <path>", "an earlier version of the house: say what changed since then")
  .option("--json", "machine output")
  .action(async (opts: { file: string; since?: string; json?: boolean }) => {
    const { buildLedger, diffLedgers } = await import("@hearth/rules");
    const { describeLedger, describeDiff } = await import("@hearth/words/ledger");
    const now = buildLedger(loadHouse(resolveHousePath(opts.file)));
    if (opts.since) {
      const diff = diffLedgers(buildLedger(loadHouse(resolveHousePath(opts.since))), now);
      if (opts.json) jsonOut(diff);
      else process.stdout.write(`${describeDiff(diff).join("\n")}\n`);
      return;
    }
    if (opts.json) jsonOut(now);
    else process.stdout.write(`${describeLedger(now).join("\n")}\n`);
  });

program
  .command("text")
  .description("Write the whole house as readable text (house.hearth), or read such text back into a house")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--from <path>", "read this text and print the house it describes")
  .action(async (opts: { file: string; from?: string }) => {
    const { houseToText, textToHouse } = await import("@hearth/language");
    if (opts.from) {
      const fs = await import("node:fs");
      jsonOut(textToHouse(fs.readFileSync(resolveHousePath(opts.from), "utf8")));
      return;
    }
    process.stdout.write(houseToText(loadHouse(resolveHousePath(opts.file))));
  });

program
  .command("validate")
  .description("Run every system validator")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--system <id>", "limit to one system id")
  .option("--fail-on <level>", "error | warning", "error")
  .option("--json", "machine output")
  .action((opts: { file: string; system?: string; failOn: string; json?: boolean }) => {
    const file = resolveHousePath(opts.file);
    const model = loadHouse(file);
    const systems = opts.system
      ? ENGINE_SYSTEMS.filter((s) => s.id === opts.system)
      : ENGINE_SYSTEMS;
    if (opts.system && systems.length === 0) fail(`Unknown system "${opts.system}".`);
    const issues = runAllValidation(model, systems);
    if (opts.json) {
      jsonOut({ issues, counts: countBySeverity(issues) });
    } else {
      printIssues(issues);
    }
    const counts = countBySeverity(issues);
    const threshold = opts.failOn;
    if (threshold === "warning" && counts.error + counts.warning > 0) process.exit(1);
    if (threshold === "error" && counts.error > 0) process.exit(1);
  });

program
  .command("quantities")
  .description("Print quantity lines from every system")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--csv", "CSV output")
  .option("--json", "machine output")
  .action((opts: { file: string; csv?: boolean; json?: boolean }) => {
    const model = loadHouse(resolveHousePath(opts.file));
    let lines;
    try {
      lines = collectQuantities(model);
    } catch (err) {
      // a house that cannot be read as a building has no material list: it says so, and prints nothing
      fail(err instanceof Error ? err.message : "The material list could not be made.");
    }
    if (opts.json) {
      jsonOut(lines);
      return;
    }
    if (opts.csv) {
      process.stdout.write("systemId,kind,label,quantity,unit,elementIds\n");
      for (const line of lines) {
        const cells = [
          line.systemId,
          line.kind,
          `"${line.label.replace(/"/g, '""')}"`,
          String(line.quantity),
          line.unit,
          line.elementIds.join("|"),
        ];
        process.stdout.write(`${cells.join(",")}\n`);
      }
      return;
    }
    if (lines.length === 0) {
      process.stdout.write(`${ansi.dim("No quantities.")}\n`);
      return;
    }
    for (const line of lines) {
      process.stdout.write(
        `${ansi.dim(line.systemId.padEnd(14))} ${line.label.padEnd(28)} ${String(line.quantity).padStart(8)} ${line.unit}\n`,
      );
    }
  });

program
  .command("apply")
  .description("Apply typed commands from a JSON file or stdin")
  .argument("<source>", "commands.json or - for stdin")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--json", "machine output")
  .action(async (source: string, opts: { file: string; json?: boolean }) => {
    const file = resolveHousePath(opts.file);
    const model = loadHouse(file);
    const raw = source === "-" ? await readStdin() : fs.readFileSync(source, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      fail("Commands file is not valid JSON.");
    }
    let commands: Command[] = [];
    if (Array.isArray(parsed)) commands = parsed as Command[];
    else if (parsed && typeof parsed === "object" && "commands" in parsed) {
      commands = (parsed as { commands: Command[] }).commands;
    } else {
      fail("Expected a command array or { commands: Command[] }.");
    }
    const next = applyCommandsToClone(model, commands);
    const issues = runAllValidation(next, ENGINE_SYSTEMS);
    saveHouse(file, next);
    if (opts.json) {
      jsonOut({ wrote: file, commands: commands.length, issues: countBySeverity(issues) });
      return;
    }
    process.stdout.write(`${ansi.gold("Applied")} ${commands.length} command(s) → ${file}\n`);
    printIssues(issues);
  });

program
  .command("catalog")
  .description("Print the AI command catalog")
  .option("--json", "machine output")
  .action(async (opts: { json?: boolean }) => {
    const catalog = getCommandCatalog();
    if (opts.json) {
      // Studio shortcuts belong to the screen; load them only for this listing.
      const { SYSTEM_MODULES } = await import("@/systems/registry");
      const intents = SYSTEM_MODULES.flatMap((system) =>
        (system.intents ?? []).map((intent) => ({
          id: intent.id,
          label: intent.label,
          keywords: intent.keywords ?? [],
          group: intent.group,
          systemId: system.id,
        })),
      );
      jsonOut({
        systems: catalog.systems,
        commands: catalog.commands.map((c) => ({
          type: c.type,
          systemId: c.systemId,
          summary: c.summary,
          example: c.example,
          payloadSchema: c.jsonSchema,
        })),
        intents,
      });
      return;
    }
    process.stdout.write(`${ansi.bold("Command catalog")}\n`);
    for (const cmd of catalog.commands) {
      if (cmd.type.endsWith(".note")) {
        process.stdout.write(`${ansi.dim(`  ${cmd.systemId}`)}  ${cmd.summary}\n`);
        continue;
      }
      process.stdout.write(`${ansi.gold(cmd.type)}\n  ${ansi.dim(cmd.summary)}\n`);
    }
  });

program
  .command("ask")
  .description("Ask Hearth to change the house")
  .argument("<prompt>", "natural-language instruction")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("--model <name>", "model id")
  .option("--yes", "write without confirming")
  .option("--json", "machine output")
  .action(async (prompt: string, opts: {
    file: string;
    model?: string;
    yes?: boolean;
    json?: boolean;
  }) => {
    const file = resolveHousePath(opts.file);
    const model = loadHouse(file);
    try {
      const { runAgentAsk } = await import("./ask-agent");
      const result = await runAgentAsk({
        house: model,
        prompt,
        model: opts.model,
        rehearsalFile: process.env.HEARTH_AGENT_REHEARSAL,
      });
      if (opts.json) {
        jsonOut({
          harness: "agent",
          changeCount: result.changeCount,
          events: result.events.map((event) => event.type),
        });
      } else {
        process.stdout.write(`${ansi.gold("Hearth")} finished with ${result.changeCount} net element change(s)\n`);
      }
      const write = opts.yes || (await confirm("Write these changes? [y/N] "));
      if (!write) {
        process.stdout.write(`${ansi.dim("Discarded.")}\n`);
        return;
      }
      saveHouse(file, result.model);
      process.stdout.write(`${ansi.green("Wrote")} ${file}\n`);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command("send")
  .description("Write a building interchange for FreeCAD or Revit (IFC)")
  .requiredOption("--to <platform>", "freecad or revit")
  .option("-f, --file <path>", "house file", DEFAULT_HOUSE_FILE)
  .option("-o, --out <path>", "output path")
  .action(async (opts: { to: string; file: string; out?: string }) => {
    if (!isSendPlatform(opts.to)) fail('Use --to freecad or --to revit.');
    const file = resolveHousePath(opts.file);
    const model = loadHouse(file);
    const { remoteSendHouse } = await import("@/delivery/send");
    const result = await remoteSendHouse(model, opts.to);
    const dest = opts.out
      ? path.resolve(opts.out)
      : path.resolve(path.dirname(file), result.filename);
    fs.writeFileSync(dest, result.body, "utf8");
    process.stdout.write(
      `${ansi.gold("Sent")} ${sendPlatformLabel(opts.to)} → ${dest}  (${result.schema}, ${result.stats.walls} walls, ${result.stats.spaces} rooms)\n`,
    );
  });

program
  .command("serve")
  .description("Local CLI daemon for the studio (default port 4712)")
  .option("--port <n>", "port", String(HEARTH_DAEMON_PORT))
  .action(async (opts: { port: string }) => {
    const port = Number(opts.port);
    if (!Number.isFinite(port) || port <= 0) fail("Invalid port.");
    const { startLocalDaemon } = await import("./local-daemon");
    startLocalDaemon(port);
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  fail(err instanceof Error ? err.message : String(err));
});
