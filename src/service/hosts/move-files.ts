import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PreparedHouse, MoveInbox } from "../house-handoff";

export class FileMoveInbox implements MoveInbox {
  constructor(private readonly directory: string) {}

  private location(id: string): string {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error("That house could not be moved.");
    return path.join(this.directory, `${id}.json`);
  }

  async read(id: string): Promise<PreparedHouse | null> {
    try {
      return JSON.parse(await fs.readFile(this.location(id), "utf8")) as PreparedHouse;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async keep(move: PreparedHouse): Promise<void> {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const file = this.location(move.receipt.key);
    const temporary = `${file}.${randomUUID()}`;
    try {
      await fs.writeFile(temporary, JSON.stringify(move), { mode: 0o600, flush: true });
      await fs.rename(temporary, file);
      // Keep the directory entry as well as the staged text before acknowledging it.
      if (process.platform !== "win32") {
        const dir = await fs.open(this.directory, "r");
        try { await dir.sync(); } finally { await dir.close(); }
      }
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }

  async forget(id: string): Promise<void> {
    await fs.rm(this.location(id), { force: true });
  }
}
