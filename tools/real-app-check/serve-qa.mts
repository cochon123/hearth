// A built studio (with its test handles) served on its own, with no Hearth on the computer beside it: a page here has nothing to pair with, so the browser's own helper keeps its houses.
//   tsx --tsconfig tsconfig.json tools/real-app-check/serve-qa.mts <dist folder> <port>
import { startStudioServer } from "../../src/studio-server/node";

const [dist, port] = [process.argv[2], Number(process.argv[3])];
if (!dist || !port) throw new Error("usage: serve-qa.mts <dist folder> <port>");
const started = await startStudioServer({ dist, port });
console.log(`qa studio on ${started.origin}`);
