export interface RunManifest {
 label:string;gitSha:string;provider:string;model:string;effort:string;
 scenarioIds:string[];turnTimeoutMs:number;setupTimeoutMs:number;executionGitShas?:string[];
 /** The general language actions were offered beside the catalogue. */
 language?:boolean;
 /** The model was also told to make its changes with them. */
 languageFirst?:boolean;
}
export function resumeManifest(previous:RunManifest,current:RunManifest,allowResume:boolean,sourceUnchanged:boolean):RunManifest {
 for(const key of ['label','provider','model','effort','scenarioIds','turnTimeoutMs','setupTimeoutMs','language','languageFirst'] as const)
  if(JSON.stringify(previous[key])!==JSON.stringify(current[key]))throw new Error(`Run ${key} changed; choose a new label`);
 if(previous.gitSha===current.gitSha)return previous;
 if(!allowResume)throw new Error('Run revision changed; use a new label or --resume after verifying the same house code and scenarios');
 if(!sourceUnchanged)throw new Error('House code or scenario inputs changed; this run cannot be resumed');
 return {...previous,executionGitShas:[...new Set([...(previous.executionGitShas ?? [previous.gitSha]),current.gitSha])]};
}
