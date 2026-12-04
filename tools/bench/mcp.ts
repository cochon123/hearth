/** Wire the same MCP handler used by the desktop to an ephemeral loopback listener. */
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { handleMcpJsonRpc, parseJsonRpcBody } from '@/agent/host/mcp-jsonrpc';
import type { HearthAgentHost } from '@/agent/host/agent-host';
export async function benchMcp(getHost: () => HearthAgentHost) {
  const token = randomBytes(24).toString('hex');
  const server = createServer(async (req,res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(403).end(); return; }
    if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const owner = {threadId: url.searchParams.get('threadId') ?? '', turnId: url.searchParams.get('turnId') ?? null, houseId: null as string | null, bindHouse: () => true};
      let raw = '';
      for await (const chunk of req) { raw += String(chunk); if (raw.length > 8_000_000) throw new Error('Request too large'); }
      const messages = parseJsonRpcBody(raw);
      const replies = (await Promise.all(messages.map(message=>handleMcpJsonRpc(message, (name,args)=>getHost().invokeHouseTool(name,args,owner))))).filter(x=>x !== null);
      if (!replies.length) { res.writeHead(202).end(); return; }
      res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify(replies.length===1 ? replies[0] : replies));
    } catch { res.writeHead(400).end('Invalid request'); }
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No loopback address');
  return { token, port: () => address.port, close: () => new Promise<void>((resolve,reject)=>{server.closeAllConnections();server.close(error=>error?reject(error):resolve())}) };
}
