import {runDirectory} from '../../packages/bench/src/storage';
import {projectRun} from '../../packages/bench/src/project';
import {CORE_IDS} from './run-bench';
import {writeReport} from './report';
const args=process.argv.slice(2),value=(name:string)=>args[args.indexOf(`--${name}`)+1];
const from=value('from'),label=value('label');
if(!from || !label || value('subset')!=='core')throw new Error('Usage: pnpm tsx tools/bench/project.ts --from <label> --subset core --label <new-label>');
console.log(projectRun(runDirectory(from),runDirectory(label),label,[...CORE_IDS]));
writeReport(runDirectory(label),label);
