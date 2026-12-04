// Optional report smoke check. Uses the same isolated, hardware-backed Chrome as measurement.
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { CDP, sizes } from "./browser.mjs";
import { port, until, spawnOwned, stop, sleep, save } from "./common.mjs";

const target = process.argv[2];
if (!target) throw Error("Pass the path to a generated index.html");
const report = path.resolve(target);
await fs.access(report);
const profile = await fs.mkdtemp(
  path.join(os.tmpdir(), "hearth-yardstick-report-"),
);
const debug = await port();
const log = await fs.open(
  path.join(path.dirname(report), "verification-chrome.log"),
  "w",
);
const chrome = spawnOwned(
  process.env.HEARTH_YARDSTICK_CHROME || "google-chrome",
  [
    "--headless=new",
    `--remote-debugging-port=${debug}`,
    `--user-data-dir=${profile}`,
    "--ignore-gpu-blocklist",
    "--enable-gpu",
    "--use-angle=gl",
    "--no-first-run",
    "--no-default-browser-check",
    "--force-color-profile=srgb",
    "about:blank",
  ],
  { out: log.fd, err: log.fd },
);
let cdp;
try {
  const tab = await until(
    async () =>
      (await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json()).find(
        (t) => t.type === "page",
      ),
    30000,
    "report browser",
  );
  cdp = new CDP(tab.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Page.navigate", { url: pathToFileURL(report).href });
  await until(
    () =>
      cdp.eval(
        `document.readyState==='complete' && document.querySelectorAll('table tbody tr').length>0`,
      ),
    60000,
    "report numbers",
  );
  const checks = [];
  for (const size of sizes) {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: size.width,
      height: size.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.eval(
      `for(const image of document.images)image.loading='eager';document.querySelectorAll('details').forEach(e=>e.open=true);`,
    );
    await until(
      () =>
        cdp.eval(`[...document.images].every(i=>i.complete&&i.naturalWidth>0)`),
      60000,
      "embedded pictures",
    );
    const state = await cdp.eval(
      `(()=>{const range=document.querySelector('input[type=range]');if(range){range.value='75';range.dispatchEvent(new Event('input',{bubbles:true}));}return {rows:document.querySelectorAll('table tbody tr').length,pictures:document.querySelectorAll('.picture').length,images:document.images.length,loaded:[...document.images].filter(i=>i.naturalWidth>0).length,slider:range?.previousElementSibling.style.clipPath,overflow:document.documentElement.scrollWidth>innerWidth}})()`,
    );
    if (
      !state.rows ||
      !state.pictures ||
      state.loaded !== state.images ||
      (state.slider !== "inset(0px 25% 0px 0px)" &&
        state.slider !== "inset(0 25% 0 0)") ||
      state.overflow
    )
      throw Error(`Report verification failed: ${JSON.stringify(state)}`);
    await cdp.eval(
      `document.querySelectorAll('details').forEach(e=>e.open=false);scrollTo(0,0)`,
    );
    await sleep(250);
    const shot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await fs.writeFile(
      path.join(path.dirname(report), `report-${size.id}.png`),
      Buffer.from(shot.data, "base64"),
    );
    checks.push({ viewport: size.id, ...state });
  }
  await save(path.join(path.dirname(report), "verification.json"), {
    at: new Date().toISOString(),
    checks,
  });
  console.log(JSON.stringify(checks, null, 2));
} finally {
  cdp?.close();
  await stop(chrome);
  await log.close();
  await fs.rm(profile, { recursive: true, force: true });
}
