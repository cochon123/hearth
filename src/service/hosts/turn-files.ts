/**
 * Where a Node host (the desktop app's main process, the daemon) keeps the turns that are running: a small file for each, in a folder of its own, written whole and renamed into place so that a partly
 * written file is never what a restart finds. A file that cannot be read is left alone and not listed (it is not a turn that can be built again).
 */
import fs from "node:fs";
import path from "node:path";
import type { StoredTurn, TurnStore } from "../turn-port";

export class FileTurnStore implements TurnStore {
  constructor(private readonly dir: string) {}

  private file(turn: string): string {
    return path.join(this.dir, `${encodeURIComponent(turn)}.json`);
  }

  async write(turn: StoredTurn): Promise<void> {
    await fs.promises.mkdir(this.dir, { recursive: true });
    const target = this.file(turn.turn);
    const temp = `${target}.${process.pid}.tmp`;
    await fs.promises.writeFile(temp, JSON.stringify(turn));
    await fs.promises.rename(temp, target);
  }

  async remove(turn: string): Promise<void> {
    await fs.promises.rm(this.file(turn), { force: true });
  }

  async list(): Promise<StoredTurn[]> {
    let names: string[];
    try {
      names = await fs.promises.readdir(this.dir);
    } catch {
      return [];
    }
    const out: StoredTurn[] = [];
    for (const name of names.filter((n) => n.endsWith(".json"))) {
      try {
        const read = JSON.parse(await fs.promises.readFile(path.join(this.dir, name), "utf8")) as Partial<StoredTurn>;
        if (typeof read.turn === "string" && typeof read.house === "string" && Array.isArray(read.log) && read.base && typeof read.base.seq === "number") out.push(read as StoredTurn);
      } catch {
        /* not readable: left where it is */
      }
    }
    return out;
  }
}
