import { installCancellation, spawnOwned } from "./common.mjs";
installCancellation();
const owned = spawnOwned("sleep", ["120"]);
owned.on("message", (message) => console.log(JSON.stringify(message)));
setInterval(() => {}, 1000);
