/**
 * Captures of Classic on two commits, and which differ (#1089). Zero different pixels: no tolerance,
 * no threshold, no masked area.
 *
 *   npm ci && npm run build                     # in both checkouts
 *   export PLAYWRIGHT_CORE=<playwright-core>/index.mjs CHROME=<headless chrome>
 *   node tools/classic-shots.mjs --base <checkout> --head <checkout> --out <folder>
 *   node tools/classic-shots.mjs --capture <checkout> --out <folder>     # one side, to compare later
 *   node tools/classic-shots.mjs --compare <folder a> <folder b> --out <folder>
 *
 * The same script, data and browser drive both checkouts; each is served by its own `vite`.
 * `--only <regex>` keeps the captures whose name matches (`<theme>_<language>_<density>_<size>/<screen>`),
 * `--windows` how many windows walk at once in the one browser (2), `--port` the port of the server.
 *
 * Exit 0: every capture equal. 1: some differ (`<out>/report.html`). 2: a run did not finish, so
 * there is no verdict.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';

import { tsImport } from 'tsx/esm/api';

import { writeFixtures } from './classic-fixture.mjs';
import { serve, Session } from './classic-record.mjs';
import { SIZES, windows } from './classic-screens.mjs';
import { launchBrowser, newApp, seedOf, settle } from './classic-shared.mjs';

// --- the comparison --------------------------------------------------------------------------------

/** The pixels of an 8-bit RGB or RGBA PNG without interlace, which is what Chrome writes, as RGBA. */
export function pixels(png) {
  let at = 8;
  let width;
  let height;
  let channels;
  const data = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
      channels = { 2: 3, 6: 4 }[body[9]];
      if (body[8] !== 8 || channels === undefined || body[12] !== 0) throw new Error('not an 8-bit RGB(A) PNG without interlace');
    }
    if (type === 'IDAT') data.push(body);
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? rows[y * stride + x - channels] : 0;
      const b = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels] : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const predicted = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      rows[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + predicted) & 255;
    }
  }
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i += 1) rows.copy(rgba, i * 4, i * channels, (i + 1) * channels);
  return { width, height, rgba };
}

/** `null` when two PNGs show the same pixels; otherwise how many differ and the box around them. */
export function compareImages(a, b) {
  if (a.equals(b)) return null;
  const [x, y] = [pixels(a), pixels(b)];
  if (x.width !== y.width || x.height !== y.height) return { size: `${x.width}x${x.height} → ${y.width}x${y.height}` };
  let count = 0;
  let [left, top, right, bottom] = [x.width, x.height, -1, -1];
  for (let i = 0; i < x.width * x.height; i += 1) {
    if (x.rgba.readUInt32LE(i * 4) === y.rgba.readUInt32LE(i * 4)) continue;
    count += 1;
    const [col, row] = [i % x.width, Math.floor(i / x.width)];
    [left, top, right, bottom] = [Math.min(left, col), Math.min(top, row), Math.max(right, col), Math.max(bottom, row)];
  }
  return count === 0 ? null : { pixels: count, box: { left, top, width: right - left + 1, height: bottom - top + 1 } };
}

const index = (folder) => {
  const path = join(folder, 'captures.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
};

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Compares two capture folders, writes `<out>/report.html` and returns the exit code. */
export function compareFolders(a, b, out, log = console.log) {
  const [left, right] = [index(a), index(b)];
  for (const [folder, found] of [[a, left], [b, right]]) {
    const why = found === null ? 'has no captures.json: the run was cut'
      : found.failed.length > 0 ? `did not finish: ${found.failed.join('; ')}`
        : Object.keys(found.shots).length === 0 ? 'holds no capture'
          : Object.keys(found.shots).find((n) => !existsSync(join(folder, `${n}.png`)));
    if (why !== undefined) { log(`No verdict: ${folder} ${why}`); return 2; }
  }
  const names = Object.keys(left.shots).sort();
  if (JSON.stringify(names) !== JSON.stringify(Object.keys(right.shots).sort())) {
    log('No verdict: the two folders do not hold the same captures.');
    return 2;
  }
  const differ = [];
  for (const name of names) {
    const found = compareImages(readFileSync(join(a, `${name}.png`)), readFileSync(join(b, `${name}.png`)));
    // What is scrolled out of the window is in no picture: how far the page reaches is compared too.
    const page = left.shots[name] === right.shots[name] ? null : `page ${left.shots[name]} → ${right.shots[name]}`;
    if (found !== null || page !== null) differ.push({ name, ...found, ...(page && { page }) });
  }
  mkdirSync(out, { recursive: true });
  const say = (d) => [d.size && `size ${d.size}`, d.pixels && `${d.pixels} pixels in ${d.box.width}x${d.box.height} at ${d.box.left},${d.box.top}`, d.page].filter(Boolean).join(', ');
  const picture = (folder, name) => `<img src="${escape(relative(out, join(folder, `${name}.png`)).split('\\').join('/'))}" style="width:48%">`;
  writeFileSync(join(out, 'report.html'), `<!doctype html><meta charset="utf-8"><title>Captures of Classic</title><h1>${differ.length} of ${names.length} captures differ</h1>${differ.map((d) => `<h2>${escape(d.name)}</h2><p>${escape(say(d))}</p>${picture(a, d.name)} ${picture(b, d.name)}`).join('')}\n`);
  writeFileSync(join(out, 'differences.json'), `${JSON.stringify(differ, null, 2)}\n`);
  for (const d of differ) log(`differs: ${d.name} (${say(d)})`);
  log(`${differ.length} of ${names.length} captures differ. Report: ${join(out, 'report.html')}`);
  return differ.length === 0 ? 0 : 1;
}

// --- the walk --------------------------------------------------------------------------------------

/** Antialiasing that does not depend on what was painted before: without these, a few pixels differ between runs. */
const STILL = ['--disable-partial-raster', '--disable-skia-runtime-opts', '--disable-gpu', '--disable-threaded-animation', '--disable-checker-imaging', '--force-color-profile=srgb', '--font-render-hinting=none'];

const lanesBpmn = new URL('../packages/engine/test/fixtures/service-request/model.bpmn', import.meta.url);

/** A window of the walk: `Session` with the labels of the language on screen. */
class Walk extends Session {
  async menu(label) {
    await this.page.click('details.menu-archivo > summary');
    await this.page.click(`details.menu-archivo button:text-is("${label}")`);
  }

  async mode(id) { await this.page.click(`.modos .modo:has-text("${this.S.app.modos[id]}")`); }

  async map(name) {
    await this.page.click(`button:text-is("${this.S.mapas.boton}")`);
    await this.page.click(`[role=menuitem]:has-text("${name}")`);
    await this.page.waitForSelector('.lienzo-mapa .djs-element');
  }
}

/** A window with the preferences set and the stage's file open. */
async function openWindow(browser, url, w, stage, S, fixtures) {
  const colorScheme = w.theme === 'lila-light' || w.theme === 'papel' ? 'light' : 'dark';
  const app = await newApp(browser, url, { viewport: SIZES[w.size], colorScheme });
  await app.context.addInitScript((prefs) => { for (const [k, v] of Object.entries(prefs)) localStorage.setItem(`lila.${k}`, v); },
    { tema: w.theme, idioma: w.language, densidad: w.density, seguirSistema: '0', avisoSeguirSistema: '1' });
  await app.page.reload();
  await app.page.waitForSelector('.djs-container', { timeout: 120_000 });
  const t = Object.assign(new Walk(null, w.name, app, fixtures), { S });
  const chooser = app.page.waitForEvent('filechooser');
  await t.menu(stage === 'lanes' ? S.app.importarBpmn : S.app.abrir);
  await (await chooser).setFiles(stage === 'lanes' ? fixtures.lanes : join(fixtures.folder, 'hotel.lila'));
  await app.page.waitForSelector(`.djs-container [data-element-id="${stage === 'lanes' ? 'Gateway_Screening' : 'Task_Greet'}"]`);
  return t;
}

/** Back to the window before the screen: nothing open, nothing held, the first process of the file. */
async function back(t, stage) {
  await t.page.evaluate(() => { window.__holdWorker = false; });
  // The run that was held never answers: it is cancelled.
  if (await t.page.locator('.boton.cancelar').count() > 0) await t.page.click('.boton.cancelar');
  for (let i = 0; i < 5 && await t.page.locator('dialog[open], details.menu-archivo[open]').count() > 0; i += 1) await t.page.keyboard.press('Escape');
  if (await t.page.locator('dialog[open]').count() > 0) throw new Error('a dialog does not close');
  await t.mode('modelar');
  if (stage === 'hotel' && await t.page.locator('.pestana-proceso').count() > 0) await t.page.click('.pestana-proceso:text-is("Check-in")');
}

/** The picture of the window once it is still: fonts loaded and two captures in a row alike. */
async function picture(t, busy) {
  const { page } = t;
  // The pointer on the status bar, where nothing lights up under it.
  await page.mouse.move(1, page.viewportSize().height - 1);
  await settle(page, { busy });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const bad = [...document.fonts].filter((f) => f.status === 'error').map((f) => f.family);
    if (bad.length > 0) throw new Error(`fonts not loaded: ${bad}`);
  });
  let last;
  for (let i = 0; i < 20; i += 1) {
    const now = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    if (last !== undefined && now.equals(last)) {
      const size = await page.evaluate(() => `${document.documentElement.scrollWidth}x${document.documentElement.scrollHeight}`);
      return { png: now, size };
    }
    last = now;
    await page.waitForTimeout(100);
  }
  throw new Error('the picture does not stop changing');
}

/**
 * The captures of the app served at `url`, whose sources are in `checkout`, written to `out`.
 * `captures.json` is written last: without it, or with `failed` in it, the run gives no verdict.
 */
export async function capture({ checkout, url, out, only, parallel = 2, log = console.log }) {
  rmSync(join(out, 'captures.json'), { force: true });
  const catalog = {};
  for (const language of ['en', 'es']) catalog[language] = (await tsImport(pathToFileURL(join(checkout, `apps/web/src/strings.${language}.ts`)).href, import.meta.url))[language];
  const folder = mkdtempSync(join(tmpdir(), 'classic-shots-'));
  await writeFixtures(folder);
  const fixtures = { folder, lanes: join(folder, 'lanes.bpmn') };
  writeFileSync(fixtures.lanes, readFileSync(lanesBpmn));
  const shots = {};
  const failed = [];
  const queue = windows().map((w) => ({ ...w, screens: w.screens.filter((s) => only === undefined || only.test(`${w.name}/${s.id}`)) })).filter((w) => w.screens.length > 0);
  const started = Date.now();
  const browser = await launchBrowser(STILL);
  const walk = async () => {
    for (let w = queue.shift(); w !== undefined; w = queue.shift()) {
      mkdirSync(join(out, w.name), { recursive: true });
      for (const stage of ['hotel', 'lanes']) {
        let t;
        for (const s of w.screens.filter((x) => x.stage === stage)) {
          const name = `${w.name}/${s.id}`;
          try {
            t ??= await openWindow(browser, `${url.replace(/\/$/, '')}/?editor`, w, stage, catalog[w.language], fixtures);
            t.page.setDefaultTimeout(30_000);
            await t.page.evaluate((n) => window.__seed(n), seedOf(name));
            await s.go(t);
            const { png, size } = await picture(t, s.id === 'simulate-running');
            if (t.app.errors.length > 0) throw new Error(`the page threw: ${t.app.errors.join('; ')}`);
            writeFileSync(join(out, `${name}.png`), png);
            shots[name] = size;
            await back(t, stage);
          } catch (e) {
            failed.push(`${name}: ${e.message.split('\n')[0]}`);
            log(`failed: ${failed.at(-1)}`);
            // What the window showed, to find out why.
            await t?.page.screenshot({ path: join(out, `${name}.failed.png`) }).catch(() => {});
            await t?.app.context.close();
            t = undefined;
          }
        }
        await t?.app.context.close();
      }
      log(`${w.name}: done at ${Math.round((Date.now() - started) / 1000)} s`);
    }
  };
  try {
    await Promise.all(Array.from({ length: parallel }, walk));
  } finally {
    await browser.close();
    rmSync(folder, { recursive: true, force: true });
  }
  writeFileSync(join(out, 'captures.json'), `${JSON.stringify({ shots, failed }, null, 2)}\n`);
  log(`${Object.keys(shots).length} captures, ${failed.length} failed, in ${Math.round((Date.now() - started) / 1000)} s → ${out}`);
  return failed.length === 0 && Object.keys(shots).length > 0;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' }, head: { type: 'string' }, capture: { type: 'string' }, compare: { type: 'boolean' }, out: { type: 'string', default: 'classic-shots' },
      only: { type: 'string' }, windows: { type: 'string', default: '2' }, port: { type: 'string', default: '5915' },
    },
  });
  const out = resolve(values.out);
  if (values.compare) {
    if (positionals.length !== 2) throw new Error('usage: --compare a b --out <folder>');
    return compareFolders(resolve(positionals[0]), resolve(positionals[1]), out);
  }
  const sides = values.capture !== undefined ? [[values.capture, out]]
    : values.base !== undefined && values.head !== undefined ? [[values.base, join(out, 'base')], [values.head, join(out, 'head')]] : undefined;
  if (sides === undefined) throw new Error('usage: --base <checkout> --head <checkout> | --capture <checkout> | --compare a b');
  const only = values.only === undefined ? undefined : new RegExp(values.only);
  let complete = true;
  for (const [checkout, folder] of sides) {
    mkdirSync(folder, { recursive: true });
    const server = await serve(Number(values.port), resolve(checkout));
    try {
      complete = await capture({ checkout: resolve(checkout), url: server.url, out: folder, only, parallel: Number(values.windows) }) && complete;
    } finally { await server.close(); }
  }
  if (sides.length === 1) return complete ? 0 : 2;
  return compareFolders(sides[0][1], sides[1][1], out);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  // Also a crash is “no verdict”, not “they differ”.
  process.exitCode = await main().catch((e) => { console.error(e); return 2; });
}
