import { HearthAgentHost } from '@/agent/host/agent-host';
import { discoverAcpModels } from '@/agent/host/acp-design-adapter';
import { isAcpProvider } from '@/agent/host/acp-adapter';
import { RUNS_DIR } from '../../packages/bench/src/storage';
import path from 'node:path';
export async function catalog(provider: string) {
  // An ACP program (Grok Build, the older Cursor...) is asked directly: the host would not offer Cursor where Grok Build is installed.
  if (isAcpProvider(provider)) return discoverAcpModels({provider,scratch:path.join(RUNS_DIR,`../catalog/${provider}`)});
  let models: unknown[] = [];
  const host = new HearthAgentHost({onEvent:event=>{if(event.type==='host.ready') models=event.models}});
  try {await host.start(); return models;} finally {await host.stop();}
}
