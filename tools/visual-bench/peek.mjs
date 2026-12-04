import { WebSocket } from "ws";
const port = process.argv[2];
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const t = list.find(t => t.type === "page");
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise(r => ws.once("open", r));
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: process.argv[3], returnByValue: true, awaitPromise: true } }));
ws.on("message", m => { const d = JSON.parse(m); if (d.id === 1) { console.log(JSON.stringify(d.result).slice(0, 2000)); process.exit(0); } });
setTimeout(() => { console.log("timeout"); process.exit(1); }, 10000);
