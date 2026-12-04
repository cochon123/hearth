import {writeFileSync,renameSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
export const RUNS_DIR = path.join(os.homedir(), '.cache/hearth-bench/runs');
export function runDirectory(label: string): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(label)) throw new Error('Label must contain only letters, digits, dots, underscores and hyphens');
  return path.join(RUNS_DIR, label);
}

/** Publish a complete JSON document so concurrent summary readers never see a partial write. */
export function writeJsonAtomic(file:string,value:unknown):void {
  const temporary=`${file}.${process.pid}.tmp`;
  writeFileSync(temporary,JSON.stringify(value,null,2));
  renameSync(temporary,file);
}
