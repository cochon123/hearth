import {existsSync,mkdirSync,readFileSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from './storage';
/** Project an existing run to a fixed scenario set, without inference or rescoring. */
export function projectRun(from:string,to:string,label:string,ids:readonly string[]) {
 if(existsSync(to))throw new Error('Projection label already exists');
 const source=JSON.parse(readFileSync(path.join(from,'run.json'),'utf8')) as {scenarioIds:string[];label:string};
 for(const id of ids)if(!source.scenarioIds.includes(id) || !existsSync(path.join(from,`${id}.json`)))throw new Error(`Source scenario missing: ${id}`);
 mkdirSync(to,{recursive:true});
 for(const id of ids)for(const suffix of ['.json','.house.json','.events.jsonl','.usage.json']) {
  const file=path.join(from,id+suffix);if(existsSync(file))copyFileSync(file,path.join(to,id+suffix));
 }
 writeJsonAtomic(path.join(to,'run.json'),{...source,label,scenarioIds:ids,projectedFrom:source.label});
 return {scenarios:ids.length,from:source.label,label};
}
