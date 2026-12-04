#!/usr/bin/env node
/** One house, one dev server and one Chrome. Pictures only: no production build or full-matrix lock hold. */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { CDP } from './browser.mjs';
import { port, spawnOwned, stop, until, sleep, installCancellation } from './common.mjs';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, s, i, all) => s.startsWith('--') ? [...a, [s.slice(2), all[i + 1]]] : a, []));
const root = path.resolve(args.root ?? path.join(import.meta.dirname, '../..'));
const out = path.resolve(args.out ?? '/tmp/hearth-yardstick-capture');
const house = JSON.parse(await fs.readFile(path.resolve(args.house ?? path.join(import.meta.dirname, 'houses/willow.json')), 'utf8'));
await fs.mkdir(out, { recursive: true });
const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'hearth-capture-'));
const http = await port(), debug = await port(), url = `http://127.0.0.1:${http}`;
let server, chrome, cdp;
const log = await fs.open(path.join(out, 'capture.log'), 'w');
installCancellation();
const manifest = { house: house.name, root, pictures: [], frames: [] };
const views = new Set((args.views ?? 'exterior,xray,rooms').split(','));
try {
  const vite = await fs.stat(path.join(root, 'vite.config.mts')).then(() => true, () => false);
  const serverArgs = vite
    ? ['exec', 'vite', '--host', '127.0.0.1', '--port', String(http), '--strictPort']
    : ['exec', 'next', 'dev', '-H', '127.0.0.1', '-p', String(http)];
  server = spawnOwned('pnpm', serverArgs, { cwd: root, env: { ...process.env, HEARTH_STATE_DIR: path.join(out, 'state'), NEXT_TELEMETRY_DISABLED: '1' }, out: log.fd, err: log.fd });
  await until(async () => (await fetch(url)).ok, 180000, 'studio');
  chrome = spawnOwned('google-chrome', ['--headless=new', `--remote-debugging-port=${debug}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-dev-shm-usage', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl', '--force-color-profile=srgb', '--window-size=1100,760', 'about:blank'], { out: log.fd, err: log.fd });
  let target;
  await until(async () => { target = (await (await fetch(`http://127.0.0.1:${debug}/json/list`)).json()).find(t => t.type === 'page'); return !!target; }, 30000, 'Chrome');
  cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false });
  const prefs = { v: 1, mode: 'simple', theme: 'light', onboardingComplete: true, projectName: house.name, projectKind: 'sample', projectHouseId: house.id, chatRevealed: false, recents: [] };
  const panels = { state: { byProjectId: { [house.id]: { canvasOpen: true, canvasOpenedOnce: true, canvasExpanded: true, canvasWidthPct: 80, sidebarOpen: false, sidebarWidthPx: 260 } } }, version: 0 };
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.clear();localStorage.setItem('hearth.house.v1',${JSON.stringify(JSON.stringify({ v: 1, model: house, editor: { viewMode: 'plan', showAllLevels: true } }))});localStorage.setItem('hearth.experience.v1',${JSON.stringify(JSON.stringify(prefs))});localStorage.setItem('hearth:panel-state:v1',${JSON.stringify(JSON.stringify(panels))});` });
  await cdp.send('Page.navigate', { url: url + '/explore-study/house' });
  await until(() => cdp.eval(`!!window.__HEARTH_EXPLORE__?.editor`), 120000, 'walkthrough controls');
  await cdp.eval(`window.__HEARTH_EXPLORE__.explore.getState().setQuality('beautiful');window.__HEARTH_EXPLORE__.editor.getState().loadModel(${JSON.stringify(house)})`);
  await cdp.eval(`document.querySelector('main > div:last-child')?.style.setProperty('display','none')`);
  await until(() => cdp.eval(`window.__HEARTH_EXPLORE__?.stats().status==='ready'`), 240000, 'walkthrough');
  await cdp.eval(`window.__HEARTH_EXPLORE__.dpr(1)`);
  const debugState = () => cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__,p=h.probes(),g=h.renderer.getContext(),ext=g.getExtension('WEBGL_debug_renderer_info');return {pose:h.stats().pose,quality:h.explore.getState().quality,indoor:p?.indoor,t:p?.t,gpu:ext?g.getParameter(ext.UNMASKED_RENDERER_WEBGL):null,rooms:h.walkWorld()?.rooms.map(r=>r.id)}})()`);
  const step = () => cdp.eval(`window.__HEARTH_EXPLORE__.step(3)`);
  const shot = async (name, roomId) => {
    await sleep(1200);
    await step();
    if (roomId) {
      await until(() => cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;h.step(1/60);const p=h.probes();return h.stats().pose?.roomId===${JSON.stringify(roomId)}&&p?.indoor===1&&p.t===1})()`),
        25000, `settled indoor exposure in ${roomId}`).catch(async error => {
        console.error(await debugState());
        throw error;
      });
    }
    await sleep(2000);
    const picture = `${name}.jpg`;
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 72 });
    await fs.writeFile(path.join(out, picture), Buffer.from(data, 'base64'));
    manifest.pictures.push(picture);
  };
  await cdp.eval(`window.__HEARTH_EXPLORE__.explore.getState().setTimeOfDay(12.5);window.__HEARTH_EXPLORE__.explore.getState().requestNav({kind:'overview'})`);
  if (views.has('exterior')) await shot('exterior');
  if (views.has('xray')) for (const [name, kind] of [['xray-structure',['structure']],['xray-services',['plumbing','hvac','electrical']]]) {
    await cdp.eval(`window.__HEARTH_EXPLORE__.explore.getState().setXray({on:true,layers:${JSON.stringify(kind)},scope:'all',wallOpacity:0.12})`);
    await shot(name);
  }
  await cdp.eval(`window.__HEARTH_EXPLORE__.explore.getState().setXray({on:false})`);
  const roomIds = views.has('rooms') ? await cdp.eval(`(()=>{const rooms=window.__HEARTH_EXPLORE__.walkWorld().visit.rooms;return ['living','kitchen'].map(type=>rooms.find(r=>r.roomType===type)?.id??null)})()`) : [];
  if (roomIds.some(id => !id)) throw new Error(`Living and kitchen rooms required for this capture: ${JSON.stringify(roomIds)}`);
  for (const roomId of roomIds) {
    await cdp.eval(`window.__HEARTH_EXPLORE__.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(roomId)}})`);
    await shot(roomId, roomId);
    manifest.frames.push(await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__,g=h.renderer.getContext(),pixel=new Uint8Array(4),times=[];for(let i=0;i<60;i++){const s=performance.now();h.step(1/60);g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,pixel);times.push(performance.now()-s)}times.sort((a,b)=>a-b);return {room:${JSON.stringify(roomId)},median:times[30],p95:times[57],draws:h.stats().draws}})()`));
  }
  manifest.gpu = (await debugState()).gpu;
  await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest));
} finally {
  cdp?.close();
  await stop(chrome);
  await stop(server);
  await log.close();
  await fs.rm(profile, { recursive: true, force: true });
}
