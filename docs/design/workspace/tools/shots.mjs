// Screenshots of the prototypes for these documents, as WebP (needs cwebp on the PATH).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { browser } from './recorder.mjs';

const dir = (d) => { const p = fileURLToPath(new URL(`../img/${d}/`, import.meta.url)); mkdirSync(p, { recursive: true }); return p; };
const tmp = mkdtempSync(`${tmpdir()}/shots-`); const verify = 'sel=el:checkin/verify';
const A = 'a-studio'; const D = [1440, 900]; const T = [390, 844];
const jobs = [
  ['directions/a', A, verify, D], ['directions/b', 'b-library', 'at=process:checkin', D], ['directions/b-edit', 'b-library', 'at=edit:process:checkin', D], ['directions/c-model', 'c-two-rooms', verify, D], ['directions/c-repository', 'c-two-rooms', 'room=repo&view=register&sel=risk:fraud', D],
  ['computer/model-light-1440', A, verify, D], ['computer/model-dark-1440', A, `${verify}&theme=lila-dark`, D], ['computer/model-1280', A, `${verify}&panel=elements`, [1280, 720]], ['computer/model-beside-1920', A, `${verify}&beside=elements`, [1920, 1080]],
  ['computer/simulate-dark', A, 'layout=simulate&sel=el:checkin/pay&theme=lila-dark', D], ['computer/results-compare-dark', A, 'layout=results&ran&cmp=TO-BE&sel=el:checkin/pay&theme=lila-dark', D], ['computer/results-light', A, 'layout=results&ran&sel=el:checkin/verify', D],
  ['computer/repository-light', A, 'layout=repository&sel=role:recep', D], ['computer/object-page-dark', A, 'layout=repository&doc=page:role:recep&sel=role:recep&theme=lila-dark', D], ['computer/risks-light', A, 'layout=risks&sel=risk:fraud', D], ['computer/risks-dark', A, 'layout=risks&sel=risk:fraud&theme=lila-dark&panel=problems', D], ['computer/read-es', A, 'layout=read&lang=es', D],
  ['computer/state-empty', A, 'data=empty&layout=repository', D], ['computer/state-loading', A, 'data=large&state=loading', D], ['computer/state-error', A, 'state=error', D], ['computer/state-long-es', A, `long&${verify}&lang=es&panel=elements`, [1280, 720]], ['computer/state-large', A, 'data=large&layout=repository', D], ['computer/state-large-diagram', A, 'data=large', D],
  ['computer/zoom-200', A, verify, [720, 450], { dsf: 2 }], ['computer/search', A, '', D, { js: 'openSearch();const i=document.querySelector(".pal input");i.value="check";i.oninput()' }],
  ['computer/docking', A, verify, D, { act: async (p) => { const b = await p.locator('[data-panel=shapes]').boundingBox(); await p.mouse.move(b.x + 10, b.y + 10); await p.mouse.down(); await p.mouse.move(1290, 760, { steps: 6 }); } }],
  ...['papel', 'tieso', 'eva-01', 'akira', 'montana'].map((t) => [`computer/theme-${t}`, A, `layout=results&ran&${verify}&theme=${t}`, D]),
  ['phone/home', 'phone', '', T], ['phone/steps', 'phone', 'at=process:checkin', T], ['phone/diagram', 'phone', 'at=process:checkin&facet=walk&sel=el:checkin/x', T], ['phone/detail', 'phone', `at=process:checkin&${verify}&sheet`, T], ['phone/large', 'phone', 'data=large&at=process:L0-0-0&facet=walk', T, { js: 'for(let i=0;i<23;i++)act("walk:1")' }], ['phone/notes-offline-dark', 'phone', 'tab=notes&note&offline&theme=lila-dark', T], ['phone/role-es', 'phone', 'at=role:recep&lang=es', T], ['phone/fix-dark', 'phone', 'tab=fix&theme=lila-dark', T], ['phone/repository', 'phone', 'tab=repo', T], ['phone/long-360', 'phone', `long&at=process:checkin&lang=es`, [360, 740]], ['phone/empty', 'phone', 'data=empty', T], ['phone/landscape', 'phone', 'at=process:checkin&facet=walk&sel=el:checkin/pay', [844, 390]], ['phone/tablet', 'phone', 'at=process:checkin&facet=walk&sel=el:checkin/pay', [768, 1024]],
];
const only = process.argv[2];
for (const [name, file, q, [width, height], o = {}] of jobs) {
  if (only && !name.includes(only)) continue;
  const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: o.dsf ?? (file === 'phone' ? 2 : 1), reducedMotion: 'reduce', hasTouch: file === 'phone' }); const p = await c.newPage(); p.on('pageerror', (e) => { throw e; });
  await p.goto(new URL(`../prototypes/${file}.html?fresh&${q}`, import.meta.url).href); await p.waitForTimeout(300); if (o.js) await p.evaluate(o.js); if (o.act) await o.act(p); await p.waitForTimeout(200);
  const png = `${tmp}/x.png`; await p.screenshot({ path: png }); const [d, f] = name.split('/'); execFileSync('cwebp', ['-quiet', '-q', '86', png, '-o', `${dir(d)}${f}.webp`]); await c.close();
}
await browser.close();
