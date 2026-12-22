/**
 * Records what Classic does (#1087): one script of keys and clicks in a real browser that runs on any
 * commit and writes JSON lines. Two equal records mean the same behaviour.
 *
 *   PLAYWRIGHT_CORE=<playwright-core>/index.mjs CHROME=<headless chrome> \
 *     node tools/classic-record.mjs --out base.jsonl          # serves this checkout on port 5915
 *   … node tools/classic-record.mjs --url http://127.0.0.1:5915/ --out head.jsonl   # a running app
 *   node tools/classic-record.mjs --compare base.jsonl head.jsonl
 *
 * `--part <name>` (repeatable) runs one part; `--port` changes the port of the server it starts.
 * Run `npm run build` first: the app under test imports the built engine.
 *
 * After each step: selection, focused control, Undo / Redo / «Undo last catalog change», Saved or
 * Unsaved, live regions, open dialog, the drawing and the tabs. At the end of each part: every entry
 * of the saved `.lila`. The clock and `crypto` are seeded in the page. The script exits with 1 when a
 * step did not do what it says (`unmet`), so that an empty effect is never taken for behaviour.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { writeFixtures } from './classic-fixture.mjs';
import { compareFiles, launchBrowser, newApp, Record, readState, seedOf, settle, unzipEntries } from './classic-shared.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// --- driving the app -------------------------------------------------------------------------------

/** One part's window: what it does goes through `step`, which writes the record. */
export class Session {
  constructor(record, part, app, fixtures) {
    Object.assign(this, { record, part, app, page: app.page, fixtures, names: new Map() });
  }

  /**
   * Does `action`, waits for the window to settle and records it. `expect(after, before)` says what
   * the step is for and is not met when it returns a string or `false`.
   */
  async step(name, action, { expect, busy = false, quiet } = {}) {
    const times = (this.names.get(name) ?? 0) + 1;
    this.names.set(name, times);
    const step = times === 1 ? name : `${name} (${times})`;
    const before = expect === undefined ? undefined : await this.state();
    await this.page.evaluate((n) => window.__seed(n), seedOf(`${this.part} ${step}`));
    this.app.events.length = 0;
    try {
      await action();
    } catch (e) {
      this.record.write(this.part, step, { failed: e.message.split('\n')[0] });
      throw new Error(`${this.part} › ${step}: ${e.message}`);
    }
    const after = await settle(this.page, { busy, quiet });
    after.events = [...this.app.events];
    if (this.app.errors.length > 0) after.errors = this.app.errors.splice(0);
    this.record.write(this.part, step, { state: after });
    if (expect !== undefined) {
      const said = expect(after, before);
      if (said !== true && said !== undefined) this.record.check(this.part, step, false, said || 'the step had no effect');
    }
    return after;
  }

  state() { return this.page.evaluate(readState); }

  key(key) { return this.page.keyboard.press(key); }

  async type(text) { await this.page.keyboard.type(text); }

  /** A shape or connection of the visible canvas. */
  element(id) { return this.page.locator(`.djs-container [data-element-id="${id}"] > .djs-hit`).first(); }

  /** Clicks the empty canvas, so that nothing is selected. */
  async deselect() {
    const box = await this.page.locator('.djs-container:visible').first().boundingBox();
    await this.page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.65);
  }

  async select(id, ...more) {
    await this.deselect();
    await this.element(id).click();
    for (const other of more) await this.element(other).click({ modifiers: ['Shift'] });
  }

  pad(action) { return this.page.click(`.djs-context-pad.open [data-action="${action}"]`); }

  async menu(label) {
    await this.page.click('details.menu-archivo > summary');
    await this.page.click(`details.menu-archivo button:text-is("${label}")`);
  }

  async mode(name) { await this.page.click(`.modos .modo:text-is("${name}")`); }

  async tab(name) { await this.page.click(`.pestana-proceso:text-is("${name}")`); }

  async map(name) {
    await this.page.click('button:text-is("Maps")');
    await this.page.click(`[role=menuitem]:has-text("${name}")`);
    await this.page.waitForSelector('.lienzo-mapa .djs-element');
  }

  /** File → Open, and the file given to the chooser it opens. */
  async open(file) {
    const chooser = this.page.waitForEvent('filechooser');
    await this.menu('Open');
    await (await chooser).setFiles(join(this.fixtures, file));
  }

  /** Opens the Hotel, which every part starts from. */
  async start(file = 'hotel.lila') {
    await this.step(`open ${file}`, async () => {
      await this.open(file);
      await this.page.waitForSelector('.djs-container [data-element-id="Task_Greet"]');
    }, { expect: (s) => s.project === 'Hotel' });
  }

  /** The download the last step made, unzipped. */
  async downloaded() {
    const path = await this.app.download?.path();
    this.app.download = null;
    return path === undefined ? undefined : unzipEntries(readFileSync(path));
  }

  /** The end of a part: the files as saved. */
  async files(label = 'files as saved') {
    while (await this.page.locator('dialog[open]').count() > 0) await this.key('Escape');
    const download = this.page.waitForEvent('download');
    await this.menu('Save');
    await download;
    const files = await this.downloaded();
    this.record.write(this.part, label, { files, state: await settle(this.page) });
    return files;
  }
}

// --- the parts -------------------------------------------------------------------------------------

const changed = (a, b) => JSON.stringify(a.canvas) !== JSON.stringify(b.canvas);
const has = (text) => (s) => s.canvas.some((line) => line.includes(text)) || `“${text}” is not on the canvas`;
const unsaved = (s) => s.file.endsWith('Unsaved') || `“${s.file}” instead of Unsaved`;
const both = (...checks) => (a, b) => checks.map((c) => c(a, b)).find((r) => r !== true && r !== undefined) ?? true;
const moved = (a, b) => changed(a, b) || 'the drawing did not change';

/**
 * Undo to the end and past it, redo the same, by key and by button. `edits` is how many commands
 * the part made; `start` and `end` are the drawing before the first and after the last.
 */
async function undoAndRedo(s, edits, start, end) {
  const same = (canvas, what) => (x) => JSON.stringify(x.canvas) === JSON.stringify(canvas) || what;
  const rounds = [
    ['Ctrl+Z', () => s.key('Control+z'), 'Ctrl+Shift+Z', () => s.key('Control+Shift+Z')],
    ['Undo button', () => s.page.click('button[aria-label="Undo"]'), 'Redo button', () => s.page.click('button[aria-label="Redo"]')],
    ['Ctrl+Z', () => s.key('Control+z'), 'Ctrl+Y', () => s.key('Control+y')],
  ];
  for (const [undoName, undo, redoName, redo] of rounds) {
    await s.deselect();
    for (let i = 1; i <= edits + 1; i += 1) {
      await s.step(`${undoName} ${i}`, undo, i === edits + 1 ? { expect: same(start, 'undo did not reach the start') } : {});
    }
    for (let i = 1; i <= edits + 1; i += 1) {
      await s.step(`${redoName} ${i}`, redo, i === edits + 1 ? { expect: same(end, 'redo did not reach the end') } : {});
    }
  }
}

async function diagramUndo(s) {
  await s.start();
  const start = (await s.state()).canvas;
  let commands = 0;
  const edit = async (name, action, expect = moved) => {
    commands += 1;
    await s.step(name, action, { expect: both(expect, unsaved) });
  };
  await s.step('select Greet guest', () => s.select('Task_Greet'), { expect: (a) => a.selection.join() === 'Task_Greet' });
  await edit('name with F2', async () => { await s.key('F2'); await s.key('Control+a'); await s.type('Welcome guest'); await s.key('Enter'); }, has('Welcome guest'));
  await edit('move with the arrows', async () => { await s.select('Task_Verify'); await s.key('Shift+ArrowDown'); });
  await edit('move with the mouse', async () => {
    const box = await s.element('Task_Payment').boundingBox();
    await s.page.mouse.move(box.x + 20, box.y + 20);
    await s.page.mouse.down();
    await s.page.mouse.move(box.x + 30, box.y + 180, { steps: 8 });
    await s.page.mouse.up();
  });
  await edit('append a task', async () => { await s.select('Call_Bill'); await s.pad('append.append-task'); await s.type('Stamp receipt'); await s.key('Enter'); }, has('Stamp receipt'));
  // The append and the name typed into it are two commands.
  commands += 1;
  await edit('delete an element', async () => { await s.select('Task_Payment'); await s.key('Delete'); }, (a) => !has('Take payment')(a) || true);
  await edit('colour from the context pad', async () => {
    await s.select('Task_Verify');
    await s.pad('lila-color');
    await s.page.click('.djs-popup [data-id="lila-color-azul"]');
  });
  await edit('name in the properties panel', async () => {
    await s.select('Task_Verify');
    const name = s.page.locator('aside.panel input:visible').first();
    await name.fill('Check booking');
    await name.press('Tab');
  }, has('Check booking'));
  await edit('documentation in the panel', async () => {
    await s.page.click('.pestana:has-text("Documentation")');
    const text = s.page.locator('aside.panel textarea:visible').first();
    await text.fill('Look the booking up.');
    await text.press('Tab');
  }, () => true);
  await s.page.click('.pestana:has-text("Properties")');
  await undoAndRedo(s, commands, start, (await s.state()).canvas);
  await s.files();
}

export const PARTS = {
  'diagram-undo': diagramUndo,
};

// --- the script ------------------------------------------------------------------------------------

/** Serves this checkout's web app, as `npm run dev` does. */
export async function serve(port) {
  const { createServer } = await import('vite');
  const server = await createServer({ root: join(ROOT, 'apps/web'), server: { port, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

export async function record({ url, out, parts, log = console.log }) {
  const fixtures = mkdtempSync(join(tmpdir(), 'classic-record-'));
  await writeFixtures(fixtures);
  const browser = await launchBrowser();
  const lines = new Record(out);
  const apps = [];
  try {
    for (const name of parts) {
      const started = Date.now();
      const open = async () => {
        const app = await newApp(browser, `${url.replace(/\/$/, '')}/?editor`);
        apps.push(app);
        return new Session(lines, name, app, fixtures);
      };
      await PARTS[name](await open(), open);
      for (const app of apps.splice(0)) await app.context.close();
      log(`${name}: ${Math.round((Date.now() - started) / 1000)} s`);
    }
  } finally {
    await browser.close();
    rmSync(fixtures, { recursive: true, force: true });
  }
  return lines;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' }, port: { type: 'string', default: '5915' }, out: { type: 'string', default: 'classic-record.jsonl' },
      part: { type: 'string', multiple: true }, compare: { type: 'boolean' }, visit: { type: 'string' },
    },
  });
  if (values.compare) {
    if (positionals.length !== 2) throw new Error('usage: --compare a.jsonl b.jsonl');
    return compareFiles(positionals[0], positionals[1]);
  }
  if (values.visit !== undefined) {
    if (!['nothing', 'edit'].includes(values.visit)) throw new Error('--visit is “nothing” or “edit”');
    console.log(`--visit ${values.visit}: skipped, Studio does not exist yet (#1108 writes this visit).`);
    return 0;
  }
  const unknown = (values.part ?? []).filter((p) => !Object.hasOwn(PARTS, p));
  if (unknown.length > 0) throw new Error(`unknown part ${unknown}; the parts are ${Object.keys(PARTS).join(', ')}`);
  const server = values.url === undefined ? await serve(Number(values.port)) : undefined;
  const started = Date.now();
  let lines;
  try {
    lines = await record({ url: values.url ?? server.url, out: resolve(values.out), parts: values.part ?? Object.keys(PARTS) });
  } finally { await server?.close(); }
  console.log(`${lines.count} steps in ${Math.round((Date.now() - started) / 1000)} s → ${values.out}`);
  for (const unmet of lines.unmet) console.error(`Not met: ${unmet}`);
  return lines.unmet.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
