/**
 * Records what Classic does (#1087): one script of keys and clicks in a real browser that runs on any
 * commit and writes JSON lines. Two equal records mean the same behaviour.
 *
 *   PLAYWRIGHT_CORE=<playwright-core>/index.mjs CHROME=<headless chrome> \
 *     node tools/classic-record.mjs --out base.jsonl          # serves this checkout on port 5915
 *   … node tools/classic-record.mjs --url http://127.0.0.1:5915/ --out head.jsonl   # a running app
 *   node tools/classic-record.mjs --compare base.jsonl head.jsonl
 *
 * `--part <name>` (repeatable) runs one part; `--port` changes the port of the server it starts;
 * `--windows` how many parts run at once in the one browser (2), which does not change the record.
 * Run `npm run build` first: the app under test imports the built engine.
 *
 * After each step: selection, focused control, Undo / Redo / «Undo last catalog change», Saved or
 * Unsaved, live regions, open dialog, the drawing and the tabs. At the end of each part: every entry
 * of the saved `.lila`; a step that saves or exports records its file too. The clock and `crypto` are
 * seeded in the page. The script exits with 1 when a step did not do what it says (`unmet`), so that
 * an empty effect is never taken for behaviour.
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { writeFixtures } from './classic-fixture.mjs';
import { compareFiles, filePickers, launchBrowser, newApp, Record, readState, seedOf, settle, textOrHash, unzipEntries } from './classic-shared.mjs';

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
    await this.page.evaluate(() => { window.__said.length = 0; });
    try {
      await action();
    } catch (e) {
      this.record.write(this.part, step, { failed: e.message.split('\n')[0] });
      throw new Error(`${this.part} › ${step}: ${e.message}`);
    }
    const until = Date.now() + 20_000;
    let after;
    let unmet;
    for (;;) {
      after = await settle(this.page, { busy, quiet });
      after.events = [...this.app.events];
      // What another script records besides the window (#1088: disk, native dialogs, menu).
      if (this.more) Object.assign(after, await this.more());
      const said = expect?.(after, before);
      unmet = said === true || said === undefined ? undefined : said || 'the step had no effect';
      if (unmet === undefined || Date.now() > until) break;
      await this.page.waitForTimeout(200);
    }
    after.said = await this.page.evaluate(() => window.__said.slice());
    if (this.app.errors.length > 0) after.errors = this.app.errors.splice(0);
    this.record.write(this.part, step, { state: after });
    if (unmet !== undefined) this.record.check(this.part, step, false, unmet);
    return after;
  }

  state() { return this.page.evaluate(readState); }

  key(key) { return this.page.keyboard.press(key); }

  async type(text) { await this.page.keyboard.type(text); }

  /** A shape or connection of the visible canvas. Clicked with `force`: the wait for it to be still costs 100 ms. */
  element(id) { return this.page.locator(`.djs-container [data-element-id="${id}"] > .djs-hit`).first(); }

  /** Clicks the empty canvas, so that nothing is selected. */
  async deselect() {
    const box = await this.page.locator('.djs-container:visible').first().boundingBox();
    await this.page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.65);
  }

  async select(id, ...more) {
    await this.deselect();
    await this.element(id).click({ force: true });
    for (const other of more) await this.element(other).click({ force: true, modifiers: ['Shift'] });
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

  /** Saves (by `how`, a key or an action) and waits for the download. */
  async save(how = 'Control+s') {
    const download = this.page.waitForEvent('download');
    await (typeof how === 'string' ? this.key(how) : how());
    await download;
  }

  /** The download the last step made, unzipped; one that is not a zip, as its text or its hash. */
  async downloaded() {
    const { download } = this.app;
    const path = await download?.path();
    this.app.download = null;
    if (path === undefined) return undefined;
    const bytes = readFileSync(path);
    return bytes.toString('latin1', 0, 2) === 'PK' ? unzipEntries(bytes) : { [download.suggestedFilename()]: textOrHash(bytes) };
  }

  /** ⌘K, `text` and Enter: the first command it finds. */
  async command(text) { await this.key('Control+k'); await this.type(text); await this.key('Enter'); }

  /** Holds the simulation worker, so that a run stays in progress, or lets it go. */
  async hold(yes) { await this.page.evaluate((on) => { window.__holdWorker = on; }, yes); }

  button(label) { return this.page.click(`button:text-is("${label}"):visible`); }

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
    await s.deselect();
    const box = await s.element('Task_Payment').boundingBox();
    await s.page.mouse.move(box.x + 20, box.y + 20);
    await s.page.mouse.down();
    await s.page.mouse.move(box.x + 30, box.y + 180, { steps: 8 });
    await s.page.mouse.up();
  });
  await edit('append a task', async () => { await s.select('Call_Bill'); await s.pad('append.append-task'); await s.type('Stamp receipt'); await s.key('Enter'); }, has('Stamp receipt'));
  // The append and the name typed into it are two commands.
  commands += 1;
  await edit('delete an element', async () => { await s.select('Task_Payment'); await s.key('Delete'); }, (a) => !a.canvas.some((l) => l.includes('Take payment')) || 'the task is still there');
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
  const files = await s.files();
  s.record.check(s.part, 'files', files['processes/check-in/model.bpmn'].includes('Look the booking up.'), 'the documentation was not saved');
}

async function mapUndo(s) {
  await s.start();
  await s.step('open the map', () => s.map('Hotel'), { expect: has('Guest stay') });
  const start = (await s.state()).canvas;
  const node = (id) => `n:node-${id}`;
  const linked = (a, b) => a.canvas.filter((l) => l.startsWith('l:')).length > b.canvas.filter((l) => l.startsWith('l:')).length || 'no link was added';
  const gone = (a) => !a.canvas.some((l) => l.includes('Draft for the 2027 season')) || 'the box is still there';
  const link = async () => {
    await s.select(node('arch1v300001'));
    await s.pad('mapa-enlazar');
    await s.element(node('b4ck0ff1c301')).click();
  };
  const rename = (from, name) => async () => {
    await s.select(node(from));
    await s.key('F2');
    await s.key('Control+a');
    await s.type(name);
    await s.key('Enter');
  };
  const remove = async () => { await s.select(node('n0t3l4b3l001')); await s.key('Delete'); };
  const move = async () => { await s.select(node('pl4nn1ng0001')); await s.key('Shift+ArrowRight'); };
  await s.step('select a box', () => s.select(node('pl4nn1ng0001')), { expect: (a) => a.selection.length === 1 });
  await s.step('move a box with the arrows', move, { expect: both(moved, unsaved) });
  await s.step('link two boxes', link, { expect: both(linked, unsaved) });
  await s.step('rename a box', rename('ch3ck1n00001', 'Arrival'), { expect: both(has('Arrival'), unsaved) });
  await s.step('delete a box', remove, { expect: both(gone, unsaved) });
  await undoAndRedo(s, 4, start, (await s.state()).canvas);

  // Each kind of change once more, from Saved: a change that stops marking the project shows here.
  await s.step('undo button, back to the start', async () => { for (let i = 0; i < 4; i += 1) await s.page.click('button[aria-label="Undo"]'); });
  const again = [
    ['move', move, moved],
    ['link', link, linked],
    ['rename', rename('pl4nn1ng0001', 'Plan ahead'), has('Plan ahead')],
    ['delete', remove, gone],
    ['rename the map', async () => {
      await s.page.click('button[aria-label^="Rename map"]');
      await s.page.locator('dialog[open] input').fill('Whole hotel');
      await s.key('Enter');
    }, () => true],
  ];
  for (const [name, action, expect] of again) {
    await s.step(`save before ${name}`, () => s.save(), { expect: (a) => a.file.endsWith('Saved') || 'not saved' });
    await s.step(`${name} from Saved`, action, { expect: both(expect, unsaved) });
  }
  const accept = () => s.page.click('dialog[open] button.primario');
  await s.step('save before a new map', () => s.save());
  await s.step('new map', async () => {
    await s.page.click('button:text-is("Maps")');
    await s.page.click('[role=menuitem]:text-is("New map…")');
    await s.page.locator('dialog[open] input').fill('Annex');
    await accept();
  }, { expect: both((a) => a.tabs.some((t) => t.includes('Annex')) || 'no tab for the new map', unsaved) });
  await s.step('save before deleting a map', () => s.save());
  await s.step('delete the new map: asked', () => s.page.click('button[aria-label^="Delete map"]'), { expect: (a) => a.dialogs.length === 1 || 'no question' });
  await s.step('delete the new map: accept', accept, { expect: both((a) => !a.tabs.some((t) => t.includes('Annex')) || 'the map is still there', unsaved) });
  await s.files();
}

/** The catalog panel. */
const catalog = {
  object: (name) => `dialog[open] button.catalogo-objeto:has(.nombre:text-is("${name}"))`,
  async open(s) { await s.menu('Catalog…'); await s.page.waitForSelector('dialog[open] .catalogo-objeto'); },
  async close(s) { await s.page.click('dialog[open] button:text-is("Close")'); },
  async remove(s, name, by) {
    await s.page.click(catalog.object(name));
    await s.page.click(`dialog[open] button[aria-label="Delete ${name}"]`);
    await s.page.fill('dialog[open] .catalogo-en-uso input[role=combobox]', by);
    await s.page.click(`[role=option]:text-is("${by}")`);
    await s.page.click('dialog[open] button:text-is("Replace and delete")');
  },
  listed: (name, yes = true) => async (s) => (await s.page.locator(catalog.object(name)).count() > 0) === yes,
};

async function catalogUndo(s) {
  await s.start();
  const check = async (step, name, yes = true) => s.record.check(s.part, step, await catalog.listed(name, yes)(s), `“${name}” is ${yes ? 'not ' : ''}in the catalog`);
  const canUndo = (a) => a.catalogUndo === true || 'the catalog change cannot be undone';
  const onCanvas = async () => { await s.deselect(); await s.key('Control+z'); };

  await s.step('open the catalog', () => catalog.open(s), { expect: (a) => a.dialogs.length === 1 });
  await s.step('create a role', async () => {
    await s.page.selectOption('dialog[open] select[aria-label="Type of the new object"]', 'role');
    await s.page.fill('dialog[open] input[aria-label="Name of the new object"]', 'Porter');
    await s.page.click('dialog[open] button:text-is("Create")');
  }, { expect: both(canUndo, unsaved) });
  await check('create a role', 'Porter');
  await s.step('undo it from the panel', () => s.page.click('dialog[open] button:text-is("Undo last catalog change")'), { expect: (a) => a.catalogUndo === false || 'still enabled' });
  await check('undo it from the panel', 'Porter', false);
  await s.step('rename a role', async () => {
    await s.page.click(catalog.object('Auditor'));
    const name = s.page.locator('dialog[open]').getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Night auditor');
    await name.press('Tab');
  }, { expect: canUndo });
  await check('rename a role', 'Night auditor');
  await s.step('close the catalog', () => catalog.close(s), { expect: (a) => a.dialogs.length === 0 });
  await s.step('Ctrl+Z on the canvas after a rename', onCanvas);
  await s.step('undo last catalog change (File)', () => s.menu('Undo last catalog change'), { expect: (a) => a.catalogUndo === false || 'still enabled' });

  const replace = async (label) => {
    await s.step(`open the catalog ${label}`, () => catalog.open(s));
    await s.step(`delete with replacement ${label}`, () => catalog.remove(s, 'Auditor', 'Shift supervisor'), { expect: canUndo });
    await check(`delete with replacement ${label}`, 'Auditor', false);
    await s.step(`close the catalog ${label}`, () => catalog.close(s));
    await s.step(`Ctrl+Z on the canvas ${label}`, onCanvas);
  };
  await replace('of a role in four processes');
  await s.step('edit Check-in after the delete', async () => {
    await s.select('Task_Greet');
    await s.key('F2'); await s.key('Control+a'); await s.type('Greet after'); await s.key('Enter');
  }, { expect: has('Greet after') });
  await s.step('undo the delete (File)', () => s.menu('Undo last catalog change'), { expect: both((a) => a.catalogUndo === false || 'still enabled', has('Greet after')) });
  await s.step('open the catalog after the undo', () => catalog.open(s));
  await check('open the catalog after the undo', 'Auditor');
  await s.step('close the catalog after the undo', () => catalog.close(s));

  await replace('before editing a closed process');
  await s.step('go to Billing', () => s.tab('Billing'), { expect: has('Issue invoice') });
  await s.step('edit Billing', async () => {
    await s.select('Task_Invoice');
    await s.key('F2'); await s.key('Control+a'); await s.type('Send invoice'); await s.key('Enter');
  }, { expect: has('Send invoice') });
  await s.step('back to Check-in', () => s.tab('Check-in'), { expect: has('Greet guest') });
  await s.step('undo refused (File)', () => s.menu('Undo last catalog change'), {
    expect: (a) => [...a.live, ...a.dialogs.map((d) => d.text)].some((t) => /Billing/.test(t)) || 'no refusal that names Billing',
  });

  // An object adopted again with an id used before: the revision is in the catalog as saved.
  const adopt = async (label) => {
    await s.step(`open the catalog ${label}`, () => catalog.open(s));
    await s.step(`review the adoption ${label}`, () => s.page.click('dialog[open] button[aria-label^="Adopt rol-legacy"]'));
    await s.step(`adopt ${label}`, () => s.page.click('dialog[open] button.primario:text-is("Adopt")'));
    await check(`adopt ${label}`, 'rol-legacy');
  };
  await s.step('go to Billing to adopt', () => s.tab('Billing'), { expect: has('Send invoice') });
  await adopt('rol-legacy');
  await s.step('rename the adopted role', async () => {
    await s.page.click(catalog.object('rol-legacy'));
    const name = s.page.locator('dialog[open]').getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Consultant');
    await name.press('Tab');
  });
  // The delete rewrites the canvas outside its ⌘Z history, so a copy made before brings the
  // reference back.
  await s.step('close after renaming it', () => catalog.close(s));
  await s.step('copy the task that names it', async () => { await s.select('Task_Invoice'); await s.key('Control+c'); });
  await s.step('open the catalog to delete it', () => catalog.open(s));
  await s.step('delete the adopted role', () => catalog.remove(s, 'Consultant', 'Billing clerk'));
  await check('delete the adopted role', 'Consultant', false);
  await s.step('close after deleting it', () => catalog.close(s));
  await s.step('Ctrl+Z on the canvas after the delete', onCanvas);
  await s.step('paste the copy', async () => {
    await s.deselect();
    await s.key('Control+v');
    const box = await s.page.locator('.djs-container:visible').first().boundingBox();
    await s.page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5, { steps: 4 });
    await s.page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.5);
  }, { expect: (a, b) => a.canvas.length > b.canvas.length || 'nothing was pasted' });
  await adopt('rol-legacy again');
  await s.step('close after adopting again', () => catalog.close(s));
  await s.files();
}

async function processChange(s) {
  await s.start();
  const rename = (id, name) => async () => {
    await s.select(id);
    await s.key('F2'); await s.key('Control+a'); await s.type(name); await s.key('Enter');
  };
  const ways = [
    ['by tab', () => s.tab('Billing')],
    ['by a call', () => s.element('Call_Bill').dblclick()],
    ['from the tree', async () => {
      await s.menu('Process tree…');
      await s.page.locator('dialog[open] [data-slug="billing"] .arbol-nombre').first().click();
      await s.page.click('dialog[open] button:text-is("Open")');
    }],
    ['from a map', async () => {
      await s.map('Hotel');
      await s.element('n:node-b1ll1ng00001').dblclick();
    }],
  ];
  let n = 0;
  for (const [way, go] of ways) {
    n += 1;
    await s.step(`${way}: edit Check-in`, rename('Task_Greet', `Greet ${n}`), { expect: has(`Greet ${n}`) });
    await s.step(`${way}: open Billing`, async () => { await s.deselect(); await go(); await s.page.waitForSelector('.djs-container [data-element-id="Task_Invoice"]'); }, { expect: has('Archive papers') });
    await s.step(`${way}: edit Billing`, rename('Task_Invoice', `Invoice ${n}`), { expect: has(`Invoice ${n}`) });
    await s.step(`${way}: back to Check-in`, () => s.tab('Check-in'), { expect: has(`Greet ${n}`) });
    await s.step(`${way}: Ctrl+Z in Check-in`, async () => { await s.deselect(); await s.key('Control+z'); });
    await s.step(`${way}: Billing again`, () => s.tab('Billing'), { expect: has(`Invoice ${n}`) });
    await s.step(`${way}: Ctrl+Z in Billing`, async () => { await s.deselect(); await s.key('Control+z'); });
    await s.step(`${way}: Check-in again`, () => s.tab('Check-in'), { expect: has('Verify booking') });
  }
  await s.step('a run in progress', async () => {
    await s.page.evaluate(() => { window.__holdWorker = true; });
    await s.page.click('button.ejecutar');
  }, { busy: true, expect: (a) => a.running || 'no run in progress' });
  await s.step('change process during the run', () => s.tab('Billing'), { busy: true, expect: has('Archive papers') });
  await s.step('return after the run', () => s.tab('Check-in'), { busy: true, expect: has('Verify booking') });
  await s.page.evaluate(() => { window.__holdWorker = false; });
  const ask = (label) => () => s.page.click(`button[aria-label="${label}"]`);
  const confirm = () => s.page.click('dialog[open] button.primario');
  const tabs = (name, yes = true) => (a) => a.tabs.some((t) => t.startsWith(name)) === yes || `tab “${name}” ${yes ? 'missing' : 'still there'}`;
  await s.step('new process: asked', ask('New process'), { expect: question });
  await s.step('new process: Escape', () => s.key('Escape'), { expect: answered });
  await s.step('new process: asked again', ask('New process'), { expect: question });
  await s.step('new process: create', async () => { await s.page.fill('dialog[open] input', 'Laundry'); await confirm(); }, { expect: both(tabs('Laundry'), unsaved) });
  await s.step('save the new process', () => s.save());
  await s.step('go to Billing to rename it', () => s.tab('Billing'), { expect: has('Archive papers') });
  await s.step('rename Billing: asked', ask('Rename process Billing'), { expect: question });
  await s.step('rename Billing: accept', async () => { await s.page.fill('dialog[open] input', 'Invoicing'); await confirm(); }, { expect: both(tabs('Invoicing'), unsaved) });
  await s.step('go to Archive', () => s.tab('Archive'));
  await s.step('delete Archive: asked', ask('Delete process Archive'), { expect: question });
  await s.step('delete Archive: Cancel', () => s.page.click('dialog[open] button:text-is("Cancel")'), { expect: both(answered, tabs('Archive')) });
  await s.step('delete Archive: asked again', ask('Delete process Archive'), { expect: question });
  await s.step('delete Archive: accept', confirm, { expect: both(answered, tabs('Archive', false)) });
  // Its folder is still on disk, so the new one is given another.
  await s.step('a new Archive', async () => { await ask('New process')(); await s.page.fill('dialog[open] input', 'Archive'); await confirm(); }, { expect: tabs('Archive') });
  await s.files();
}

const saved = (a) => a.file.endsWith('Saved') || `“${a.file}” instead of Saved`;
const question = (a) => a.dialogs.length === 1 || 'no question';
const answered = (a) => a.dialogs.length === 0 || 'the dialog is still there';
const nothing = both(answered, (a) => !a.events.some((e) => e.startsWith('download')) || 'something was saved');

const picked = (yes) => (a) => a.live.some((t) => t.includes('Pick a task')) !== yes || `a task is ${yes ? 'not ' : ''}selected in Results`;

/** Runs the active scenario to the end, which leads to Results. */
async function simulate(s) { await s.key('Control+Enter'); await s.page.waitForSelector('.c5-play:not(:disabled)'); }
/** Clicks a task in the table of results. */
const resultRow = (s, name) => s.page.click(`#region-dock button.enlace:has-text("${name}")`);

/** The steps that change, save and open a project, for the jobs that need them. */
function fileSteps(s) {
  const answer = (label) => () => s.page.click(`dialog[open] button:text-is("${label}")`);
  return {
    answer,
    edit: (name) => s.step(`edit: ${name}`, async () => {
      await s.select('Task_Greet');
      await s.key('F2'); await s.key('Control+a'); await s.type(name); await s.key('Enter');
    }, { expect: both(has(name), unsaved) }),
    /** Records what the last step downloaded. */
    downloads: async (step) => {
      const files = await s.downloaded();
      s.record.check(s.part, step, files !== undefined, 'nothing was saved');
      s.record.write(s.part, `${step}: the file`, { files });
      return files;
    },
    /** A step that ends on the file chooser, which is given `file`. */
    choose: (step, action, file, options) => s.step(step, async () => {
      const chooser = s.page.waitForEvent('filechooser');
      chooser.catch(() => {});
      await action();
      await (await chooser).setFiles(join(s.fixtures, file));
    }, options),
    /** A question, asked by `action`: Cancel, Escape, and then `label`, which goes on. */
    refuse: async (step, action, { expect = answered, last } = {}) => {
      for (const no of [['Cancel', answer('Cancel')], ['Escape', () => s.key('Escape')]]) {
        await s.step(`${step}: asked`, action, { expect: question });
        await s.step(`${step}: ${no[0]}`, no[1], { expect: both(nothing, expect) });
      }
      if (last) await s.step(`${step}: asked`, action, { expect: question });
    },
  };
}

async function saveOpen(s) {
  await s.start();
  const { edit, downloads, answer, choose, refuse } = fileSteps(s);
  const run = (name) => s.step(name, () => s.key('Control+Enter'), { expect: (a) => a.mode === 'Results' || 'no run' });

  for (const view of ['RACI matrix…', 'Tables…', 'Read as text…', 'Process tree…', 'Organization chart…', 'Risk register…', 'Risk heatmap…', 'Risk–control matrix…', 'Process card…', 'Repository summary']) {
    await s.step(`File › ${view}`, () => s.menu(view), { expect: (a) => a.dialogs.length === 1 || 'nothing opened' });
    await s.step(`close ${view}`, () => s.key('Escape'), { expect: (a) => a.dialogs.length === 0 || 'still open' });
  }
  for (const what of ['Export diagram as SVG', 'Export diagram as PNG', 'Export process document (Word)', 'Export process document (HTML)']) {
    await s.step(`File › ${what}`, async () => {
      const download = s.page.waitForEvent('download');
      download.catch(() => {});
      await s.menu(what);
      await download;
    }, { expect: (a) => a.events.some((e) => e.startsWith('download')) || 'nothing was exported' });
    await downloads(`File › ${what}`);
  }
  await s.step('jump to a task from the palette', async () => { await s.key('Control+k'); await s.type('Verify booking'); await s.key('Enter'); }, { expect: (a) => a.selection.includes('Task_Verify') || 'not selected' });
  await s.step('validate paths from the palette', async () => { await s.key('Control+k'); await s.type('Validate paths'); await s.key('Enter'); }, { expect: (a) => a.dialogs.length === 0 });
  await s.step('leave path validation', async () => { await s.mode('Simulate'); await s.mode('Model'); });

  await run('run Check-in');
  await s.step('Billing', async () => { await s.mode('Model'); await s.tab('Billing'); }, { expect: has('Issue invoice') });
  await run('run Billing');
  await s.step('Check-in', async () => { await s.mode('Model'); await s.tab('Check-in'); }, { expect: has('Greet guest') });
  await s.step('save', () => s.save(), { expect: saved });
  const first = await downloads('save');
  s.record.check(s.part, 'save', Object.keys(first ?? {}).filter((f) => f.includes('/runs/')).length >= 2, 'the two runs are not in the file');

  await edit('Welcome');
  await s.step('save as', () => s.save('Control+Shift+S'), { expect: saved });
  const path = join(s.fixtures, 'saved.lila');
  await s.app.download?.saveAs(path);
  await downloads('save as');
  await choose('open the file just saved', () => s.menu('Open'), 'saved.lila');

  await s.step('open with the key from the canvas', async () => {
    await s.page.evaluate(() => [...document.querySelectorAll('.djs-container > svg')].find((e) => e.getClientRects().length > 0).focus());
    const chooser = s.page.waitForEvent('filechooser');
    chooser.catch(() => {});
    await s.key('Control+o');
    await (await chooser).setFiles(join(s.fixtures, 'saved.lila'));
  });
  await edit('Before Escape');
  await s.step('open with unsaved work, Escape: asked', () => s.menu('Open'), { expect: (a) => a.dialogs.length === 1 || 'no question' });
  await s.step('answer Escape', () => s.key('Escape'), { expect: (a) => a.dialogs.length === 0 && a.file.endsWith('Unsaved') });

  for (const [label, after] of [['Cancel', (a) => a.dialogs.length === 0], ['Discard', null], ['Save and continue', null]]) {
    await edit(`Before ${label.toLowerCase()}`);
    await s.step(`open with unsaved work, ${label}: asked`, () => s.menu('Open'), { expect: (a) => a.dialogs.length === 1 || 'no question' });
    if (after !== null) await s.step(`answer ${label}`, answer(label), { expect: after });
    else {
      await choose(`answer ${label}`, answer(label), 'hotel.lila');
      if (label === 'Save and continue') await downloads(`answer ${label}`);
    }
  }

  await choose('open a project that would lose something', () => s.menu('Open'), 'lossy.lila');
  await refuse('save it', () => s.key('Control+s'), { last: true });
  await s.step('save it: accept', () => s.save(() => s.page.click('dialog[open] .acciones .primario')), { expect: saved });
  await downloads('save it: accept');

  await choose('open the Hotel again', () => s.menu('Open'), 'hotel.lila');
  // A field that writes on leaving it, and a name on the canvas: neither is in the model when ⌘S is pressed.
  const unfinished = async (step, type, file, text) => {
    await s.step(`type ${step} and leave it unfinished`, type);
    await s.step(`save with ${step} half typed`, () => s.save(), { expect: saved });
    const files = await downloads(`save with ${step} half typed`);
    s.record.check(s.part, `save with ${step} half typed`, files?.[file]?.includes(text), 'the value is not in the file');
  };
  await unfinished('the name of a box in a panel field', async () => {
    await s.map('Hotel');
    await s.select('n:node-pl4nn1ng0001');
    await s.page.locator('aside.panel textarea:visible').first().fill('Half described');
  }, 'maps/map-h0t3lm4pr00t.json', 'Half described');
  await s.step('back to Check-in', () => s.tab('Check-in'), { expect: has('Greet guest') });
  await unfinished('a name on the canvas', async () => {
    await s.select('Task_Greet');
    await s.key('F2'); await s.key('Control+a'); await s.type('Half typed');
  }, 'processes/check-in/model.bpmn', 'Half typed');

  const reload = async () => {
    await s.page.reload();
    await s.page.waitForSelector('.djs-container [data-element-id="Task_Greet"]');
  };
  await s.step('reload with a saved session', reload, { expect: has('Half typed') });
  await edit('Not saved');
  await s.step('reload with unsaved work', reload);

  const row = (name) => async () => {
    await s.page.click('.c5-escenario-boton');
    await s.page.click(`.c5-escenario-fila:has-text("${name}")`);
  };
  await choose('open the Hotel for the scenarios', () => s.menu('Open'), 'hotel.lila');
  await s.step('Simulate', () => s.mode('Simulate'));
  await s.step('open the scenario list', () => s.page.click('.c5-escenario-boton'));
  await s.step('pick TO-BE', () => s.page.click('.c5-escenario-fila:has-text("TO-BE")'), { expect: (a) => a.scenario.includes('TO-BE') });
  await s.step('save before editing a scenario', () => s.save(), { expect: saved });
  await s.step('the arrivals step', () => s.page.click('#sim-paso-arrivals'));
  await s.step('edit a field of the scenario', async () => {
    const field = s.page.locator('#sim-cuerpo input[type="text"]:visible').last();
    await field.fill('7');
    await field.press('Tab');
  }, { expect: unsaved });
  await s.step('pick AS-IS', row('AS-IS'), { expect: (a) => a.scenario.includes('AS-IS') });
  await s.step('duplicate the scenario', async () => {
    await s.page.click('.c5-escenario-boton');
    await s.page.click('.c5-escenario-acciones button:has-text("Duplicate")');
    await s.key('Enter');
  }, { expect: unsaved });
  await s.step('scenario list after duplicating', () => s.page.click('.c5-escenario-boton'));
  await s.key('Escape');
  await s.step('run the copy', () => s.key('Control+Enter'), { expect: (a) => a.mode === 'Results' || 'no run' });
  await s.step('save the scenarios', () => s.save(), { expect: saved });
  await downloads('save the scenarios');

  await s.step('Model again', () => s.mode('Model'));
  await s.step('run AS-IS', () => s.key('Control+Enter'), { expect: (a) => a.mode === 'Results' || 'no run' });
  await s.step('close the comparison', async () => { const x = s.page.locator('button:has-text("Close comparison")'); if (await x.count() > 0) await x.first().click(); });
  await s.step('compare from the palette', async () => { await s.key('Control+k'); await s.type('Compare with TO-BE'); await s.key('Enter'); }, { expect: (a) => a.dialogs.length === 0 });

  await s.step('save the comparison run', () => s.save(), { expect: saved });
  // A gateway and its percentages, and the data a new task is given: the Hotel has no gateway.
  await choose('open the Hotel for a gateway', () => s.menu('Open'), 'hotel.lila');
  const gateway = s.page.locator('.djs-container:visible g.djs-shape[data-element-id^="Gateway_"] > .djs-hit').first();
  await s.step('append a gateway', async () => { await s.select('Task_Payment'); await s.pad('append.gateway'); }, { expect: unsaved });
  for (const n of ['one', 'two']) {
    await s.step(`append task ${n} after the gateway`, async () => {
      await s.deselect();
      await gateway.click({ force: true });
      await s.pad('append.append-task');
      await s.type(`Branch ${n}`);
      await s.key('Enter');
    }, { expect: has(`Branch ${n}`) });
  }
  await s.step('save the gateway', () => s.save(), { expect: saved });
  const grown = await downloads('save the gateway');
  s.record.check(s.part, 'save the gateway', grown?.['processes/check-in/as-is.scenario.json']?.includes('Activity_'), 'the new tasks have no data in the scenario');
  await s.step('Simulate the gateway', () => s.mode('Simulate'));
  await s.step('the routes step', () => s.page.click('#sim-paso-routes'), { expect: (a) => a.overlays.some((o) => o.includes('%')) || 'no percentages' });
  await s.step('type a percentage on the canvas', async () => {
    const field = s.page.locator('.djs-overlay input:visible').first();
    await field.fill('70');
    await field.press('Enter');
  }, { expect: unsaved });
  for (const step of ['arrivals', 'times', 'resources', 'calendars', 'run']) {
    await s.step(`the ${step} step on the canvas`, () => s.page.click(`#sim-paso-${step}`));
  }
  await s.step('run with the gateway', () => s.key('Control+Enter'), { expect: (a) => a.mode === 'Results' || 'no run' });
  for (const name of ['Heat map', 'Tokens']) {
    const click = () => s.page.click(`button.boton:text-is("${name}")`);
    await s.step(`${name} off`, click);
    await s.step(`${name} on`, click);
  }
  await s.step('the second tab of the results table', () => s.page.locator('[role=tablist]:visible [role=tab]').last().click());
  await s.step('detach the results', () => s.page.click('button.desacoplar:visible'), { expect: (a) => a.events.includes('popup') || 'no window' });
  await s.step('dock the results', () => s.page.click('button.desacoplar:visible'));
  await s.step('Simulate again', () => s.mode('Simulate'));
  await s.step('detach the scenario panel', () => s.page.click('button.desacoplar:visible'), { expect: (a) => a.events.includes('popup') || 'no window' });
  await s.step('dock the scenario panel', () => s.page.click('button.desacoplar:visible'));
  await s.step('save after the gateway', () => s.save(), { expect: saved });
  await downloads('save after the gateway');

  // What is kept in the browser, set and read again after a reload.
  const settings = async (step, action) => {
    await s.step(`settings: ${step}`, async () => { await s.key('Control+Comma'); await action(); });
    await s.step(`settings: close after ${step}`, () => s.key('Escape'), { expect: (a) => a.dialogs.length === 0 || 'still open' });
  };
  const radio = (label) => s.page.click(`dialog.ajustes [role=radio]:has-text("${label}")`);
  const general = () => s.page.click('#ajustes-tab-general');
  await s.step('Model for the preferences', () => s.mode('Model'));
  await settings('compact density', async () => { await general(); await radio('Compact'); });
  await settings('advanced', async () => { await general(); await s.page.click('dialog.ajustes .interruptor input:visible'); });
  await settings('dark theme', async () => {
    await s.page.click('#ajustes-tab-apariencia');
    await s.page.locator('#ajustes-panel-apariencia select').first().selectOption('lila-dark', { force: true });
  });
  await s.step('widen the right panel', async () => { await s.page.focus('[role=separator].divisor'); await s.key('ArrowLeft'); });
  await settings('Spanish', async () => { await general(); await radio('Español'); });
  await s.step('reload with preferences changed', reload, { expect: (a) => a.page.lang === 'es' || `language “${a.page.lang}” after the reload` });
  await s.step('settings after the reload', () => s.key('Control+Comma'));
  await s.step('back to English', async () => { await general(); await radio('English'); await s.key('Escape'); }, { expect: (a) => a.page.lang === 'en' || 'still Spanish' });

  await choose('open the Hotel to lose the kept entries', () => s.menu('Open'), 'hotel.lila');
  await s.step('save it before the reload', () => s.save(), { expect: saved });
  await s.step('reload without the kept entries', async () => { await s.page.evaluate(() => sessionStorage.setItem('__noKept', '1')); await reload(); });
  await refuse('save without them', () => s.key('Control+s'), { last: true });
  await s.step('save without them: accept', () => s.save(() => s.page.click('dialog[open] button:text-is("Save without them")')), { expect: saved });
  await downloads('save without them: accept');
  await s.page.evaluate(() => sessionStorage.removeItem('__noKept'));

  await choose('open a file that cannot be read', () => s.menu('Open'), 'unreadable.lila');
  await s.files();
}

/** Every way to leave a project, or a process, with something to lose, and each answer. */
async function leaving(s) {
  await s.start();
  const { edit, downloads, answer, choose, refuse } = fileSteps(s);
  const fresh = (a) => a.project !== 'Hotel' || 'the Hotel is still open';
  const closeTab = () => s.page.click('.pestana button.cerrar[aria-label^="Close "]');
  // The installed app is given a file by the system.
  const launched = () => s.page.evaluate((text) => window.__launch({ files: [{ kind: 'file', name: 'launched.lila', getFile: async () => new File([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], 'launched.lila', { lastModified: 0 }) }] }), readFileSync(join(s.fixtures, 'hotel.lila')).toString('base64'));
  const hotel = (why) => choose(`open the Hotel for ${why}`, () => s.menu('Open'), 'hotel.lila', { expect: both(has('Greet guest'), saved) });

  await edit('Before New');
  await refuse('New with unsaved work', () => s.menu('New'), { expect: has('Before New'), last: true });
  await s.step('New with unsaved work: Discard', answer('Discard'), { expect: both(fresh, saved) });
  const confirm = () => s.page.click('dialog[open] button.primario');
  await s.step('a second process in the new project', async () => { await s.page.click('button[aria-label="New process"]'); await s.page.fill('dialog[open] input', 'Second'); await confirm(); }, { expect: unsaved });
  await s.step('without it again, as saved', async () => { await s.page.click('button[aria-label="Delete process Second"]'); await confirm(); }, { expect: both(answered, saved) });
  await hotel('Import');
  await edit('Before Import');
  await refuse('Import with unsaved work', () => s.menu('Import BPMN…'), { expect: has('Before Import'), last: true });
  await choose('Import with unsaved work: Discard', answer('Discard'), 'import.bpmn', { expect: has('Notify partner') });
  await s.step('a call to a process that is not there', async () => { await s.element('Call_Partner').dblclick(); }, { expect: (a) => a.status.includes('Process_Missing') || 'no notice' });
  await s.key('Escape');
  await s.step('save the imported diagram', () => s.save(), { expect: saved });
  await downloads('save the imported diagram');

  // The ✕ of the tab of a project with one process.
  const named = () => s.step('name a task of the imported diagram', async () => { await s.select('Task_Close'); await s.key('F2'); await s.key('Control+a'); await s.type('Changed'); await s.key('Enter'); }, { expect: both(has('Changed'), unsaved) });
  await named();
  await refuse('close with unsaved work', closeTab, { expect: has('Changed'), last: true });
  await s.step('close with unsaved work: Save and continue', () => s.save(answer('Save and continue')), { expect: both((a) => !a.canvas.some((l) => l.includes('Changed')) || 'still open', saved) });
  await downloads('close with unsaved work: Save and continue');

  await hotel('a launched file');
  await edit('Before a launch');
  await refuse('a launched file with unsaved work', launched, { expect: has('Before a launch'), last: true });
  await s.step('a launched file with unsaved work: Discard', answer('Discard'), { expect: both(has('Greet guest'), saved) });

  // A chooser that is open keeps the files busy; closed without a file, everything is as it was.
  await edit('Before the chooser');
  await s.step('open, Discard and leave the chooser open', async () => { await s.menu('Open'); await answer('Discard')(); }, { expect: (a) => a.events.includes('file chooser') || 'no chooser' });
  await s.step('save while the chooser is open', () => s.key('Control+s'), { expect: (a) => a.status.includes('still running') || 'no notice' });
  await s.step('close the chooser without a file', () => s.app.chooser.element().dispatchEvent('cancel'), { expect: both(has('Before the chooser'), unsaved, (a) => !a.status.includes('still running') || 'the notice is still there') });

  // A diagram that would lose something, by every door that writes it.
  const lossy = (why) => choose(`open the lossy project for ${why}`, async () => {
    await s.menu('Open');
    const discard = s.page.locator('dialog[open] button:text-is("Discard")');
    if (await discard.count() > 0) await discard.click();
  }, 'lossy.lila', { expect: both(has('Greet guest'), saved) });
  const accept = () => s.page.click('dialog[open] .acciones .primario');
  await lossy('Export .bpmn');
  await refuse('Export .bpmn with loss', () => s.menu('Export .bpmn'), { last: true });
  await s.step('Export .bpmn with loss: accept', () => s.save(accept));
  await downloads('Export .bpmn with loss: accept');
  await refuse('switch process by its tab with loss', () => s.tab('Billing'), { expect: has('Greet guest') });
  await refuse('switch process by a call with loss', async () => { await s.deselect(); await s.element('Call_Bill').dblclick(); }, { expect: has('Greet guest') });
  await refuse('new process with loss', async () => { await s.page.click('button[aria-label="New process"]'); await s.page.click('dialog[open] button.primario'); await s.page.waitForSelector('dialog.confirmar-perdida[open]'); }, { expect: has('Greet guest') });
  await s.step('the map before a switch with loss', () => s.map('Hotel'), { expect: has('Guest stay') });
  await refuse('switch process from a map with loss', () => s.element('n:node-b1ll1ng00001').dblclick(), { expect: has('Guest stay') });
  await s.step('back to the lossy process', () => s.tab('Check-in'), { expect: has('Greet guest') });
  await edit('Before a refused save');
  await s.step('Save and continue with loss: asked', async () => { await s.menu('New'); await answer('Save and continue')(); await s.page.waitForSelector('dialog.confirmar-perdida[open]'); });
  await s.step('Save and continue with loss: Cancel', () => s.page.click('dialog.confirmar-perdida[open] button:text-is("Cancel")'), { expect: (a) => a.dialogs.length === 1 || 'the first question is gone' });
  await s.step('Save and continue with loss: Cancel both', answer('Cancel'), { expect: both(has('Before a refused save'), unsaved) });
  await s.step('switch process with loss: accept', async () => { await s.tab('Billing'); await accept(); }, { expect: has('Issue invoice') });
  await s.step('the process after its loss', () => s.tab('Check-in'), { expect: has('Before a refused save') });

  // The first catalog object, and the first map, of a project of version 1.
  const blank = () => s.step('New for the version 3 question', async () => {
    await s.menu('New');
    const discard = s.page.locator('dialog[open] button:text-is("Discard")');
    if (await discard.count() > 0) await discard.click();
  }, { expect: both(fresh, saved) });
  await blank();
  await s.step('open the empty catalog', () => s.menu('Catalog…'), { expect: question });
  const role = async () => {
    await s.page.selectOption('dialog.catalogo select[aria-label="Type of the new object"]', 'role');
    await s.page.fill('dialog.catalogo input[aria-label="Name of the new object"]', 'Porter');
    await s.page.click('dialog.catalogo button:text-is("Create")');
    await s.page.waitForSelector('dialog.confirmar-mejora[open]');
  };
  const upgrade = (label) => () => s.page.click(`dialog.confirmar-mejora[open] button${label}`);
  const untouched = both((a) => a.dialogs.every((d) => !/version/i.test(d.title)) || 'the question is still there', saved);
  await s.step('first object: asked', role, { expect: (a) => a.dialogs.length === 2 || 'no question' });
  await s.step('first object: Cancel', upgrade(':text-is("Cancel")'), { expect: untouched });
  await s.step('first object: asked again', role);
  await s.step('first object: accept', upgrade('.primario'), { expect: both(unsaved, (a) => a.catalogUndo === true || 'nothing to undo') });
  await s.step('close the first catalog', () => catalog.close(s), { expect: answered });
  await blank();
  const map = async () => {
    await s.button('Maps');
    await s.page.click('[role=menuitem]:text-is("New map…")');
    await s.page.locator('dialog[open] input').fill('First');
    await accept();
    await s.page.waitForSelector('dialog.confirmar-mejora[open]');
  };
  await s.step('first map: asked', map, { expect: question });
  await s.step('first map: Escape', () => s.key('Escape'), { expect: both(answered, saved) });
  await s.step('first map: asked again', map, { expect: question });
  await s.step('first map: accept', upgrade('.primario'), { expect: both(unsaved, answered) });
  await s.files();
}

/** What opening another project leaves behind: nothing of the one before. */
async function opening(s) {
  await s.start();
  const { edit, choose } = fileSteps(s);
  const clean = both(has('Greet guest'), saved, answered, (a) => a.mode === 'Model' || 'not in Model', (a) => a.crumb === '' || 'the way back is still there');
  const open = (why, file = 'hotel.lila', options = {}) => choose(`open after ${why}`, async () => {
    await s.menu('Open');
    const discard = s.page.locator('dialog[open] button:text-is("Discard")');
    if (await discard.count() > 0) await discard.click();
  }, file, { expect: clean, ...options });
  await s.step('create a role', async () => {
    await catalog.open(s);
    await s.page.selectOption('dialog[open] select[aria-label="Type of the new object"]', 'role');
    await s.page.fill('dialog[open] input[aria-label="Name of the new object"]', 'Porter');
    await s.button('Create');
    await catalog.close(s);
  }, { expect: (a) => a.catalogUndo === true || 'nothing to undo' });
  await open('a catalog change', 'hotel.lila', { expect: both(clean, (a) => a.catalogUndo === false || 'the change of the project before can be undone') });
  await s.step('to Billing by a call', () => s.element('Call_Bill').dblclick(), { expect: both(has('Issue invoice'), (a) => a.crumb !== '' || 'no way back') });
  await open('a call, on its second process');
  await s.step('the map, and a box of it', async () => { await s.map('Hotel'); await s.select('n:node-pl4nn1ng0001'); }, { expect: has('Guest stay') });
  await open('a map');
  await s.step('pick TO-BE and a task', async () => { await s.mode('Simulate'); await s.page.click('.c5-escenario-boton'); await s.page.click('.c5-escenario-fila:has-text("TO-BE")'); await s.select('Task_Verify'); });
  await open('another scenario');
  await s.step('a run, and a row of its table', async () => { await simulate(s); await resultRow(s, 'Verify booking'); }, { expect: picked(true) });
  await open('a row of the results');
  await s.step('run after opening', () => simulate(s), { expect: picked(false) });
  await s.step('a run and a comparison', async () => { await simulate(s); await resultRow(s, 'Verify booking'); await s.command('Compare with TO-BE'); await s.page.waitForSelector('.c5-deltas'); }, { expect: (a) => a.layout.includes('comparando') || 'not comparing' });
  await open('a comparison');
  await s.step('Results after opening', () => s.mode('Results'), { expect: (a) => a.live.some((t) => t.includes('not simulated')) || 'the run of the project before' });
  await s.step('a run in progress', async () => { await s.hold(true); await s.page.click('button.ejecutar'); }, { busy: true, expect: (a) => a.running || 'no run in progress' });
  await open('a run in progress', 'hotel.lila', { expect: both(clean, (a) => !a.running || 'the run goes on') });
  await s.hold(false);
  await open('nothing', 'problems.lila', { expect: (a) => a.status.includes('map-br0k3n000001') || 'no notice of the entry' });
  await open('a project with problems', 'hotel.lila', { expect: both(clean, (a) => !a.status.includes('map-br0k3n000001') || 'the notice is still there') });
  await edit('Before New');
  await s.step('New', async () => { await s.menu('New'); await s.button('Discard'); }, { expect: (a) => a.project !== 'Hotel' });
  // Nodes this session has not seen, without scenario data: opening them is not an edit.
  await open('New', 'lossy.lila');
  await s.step('its second process', async () => { await s.tab('Billing'); await s.page.click('dialog[open] .acciones .primario'); }, { expect: both(has('Issue invoice'), saved) });
  await s.files();
}

/** What a cancelled or failed open, save, import or export leaves, with the file pickers of Chrome; and the keys while something is open. */
async function webFiles(s) {
  await s.start();
  await s.page.exposeFunction('__event', (event) => { s.app.events.push(event); });
  await s.page.evaluate(filePickers);
  const { edit, answer, choose } = fileSteps(s);
  const set = (values) => s.page.evaluate((v) => { Object.assign(window.__disk, v); }, values);
  const put = (name, file) => s.page.evaluate(([n, text]) => window.__disk.put(n, Uint8Array.from(atob(text), (c) => c.charCodeAt(0))), [name, readFileSync(join(s.fixtures, file)).toString('base64')]);
  const launch = (name) => () => s.page.evaluate((n) => window.__launch({ files: [window.__disk.handle(n)] }), name);
  /** Records what `name` holds now. */
  const disk = async (step, name) => {
    const text = await s.page.evaluate(async (n) => {
      const bytes = new Uint8Array(await new Blob([window.__disk.files[n]]).arrayBuffer());
      let out = '';
      for (const b of bytes) out += String.fromCharCode(b);
      return btoa(out);
    }, name);
    const files = unzipEntries(Buffer.from(text, 'base64'));
    s.record.write(s.part, `${step}: ${name}`, { files });
    return files;
  };
  const events = (...expected) => (a) => JSON.stringify(a.events) === JSON.stringify(expected) || `${JSON.stringify(a.events)} instead of ${JSON.stringify(expected)}`;
  const says = (text) => (a) => a.status.includes(text) || `the status bar says “${a.status}”`;
  const save = () => s.key('Control+s');
  const saveAs = () => s.key('Control+Shift+S');

  // Save: closed, failed, written, and to which file.
  await edit('First');
  await s.step('close the save picker', save, { expect: both(events('a file picker, closed'), unsaved, has('First')) });
  await s.step('close the picker of Save and continue', async () => { await s.menu('New'); await answer('Save and continue')(); }, { expect: both(events('a file picker, closed'), unsaved, has('First'), question) });
  await s.step('back from Save and continue', answer('Cancel'), { expect: both(answered, unsaved) });
  await set({ save: 'one.lila', full: true });
  await s.step('a save that fails', save, { expect: both(events('a file picker: one.lila'), unsaved, says('The disk is full.')) });
  await s.step('Save and continue that fails', async () => { await s.menu('New'); await answer('Save and continue')(); }, { expect: both(events('a file picker: one.lila'), unsaved, has('First'), question) });
  await s.step('back from the one that fails', answer('Cancel'), { expect: both(answered, unsaved) });
  await set({ full: false });
  await s.step('save to a new file', save, { expect: both(events('a file picker: one.lila', 'wrote one.lila'), saved, (a) => !a.status.includes('The disk is full.') || 'the notice is still there') });
  await edit('Second');
  await s.step('save again', save, { expect: both(events('wrote one.lila'), saved) });
  await edit('Third');
  await set({ save: null });
  await s.step('close the picker of Save as', saveAs, { expect: both(events('a file picker, closed'), unsaved) });
  await set({ save: 'two.lila' });
  await s.step('save as another file', saveAs, { expect: both(events('a file picker: two.lila', 'wrote two.lila'), saved) });
  await edit('Fourth');
  await s.step('save after save as', save, { expect: both(events('wrote two.lila'), saved) });
  await disk('save after save as', 'one.lila');
  await disk('save after save as', 'two.lila');
  await edit('Fifth');
  await s.page.evaluate(() => { window.__disk.times['two.lila'] += 1; });
  await s.step('save over a file changed outside', save, { expect: both(events(), unsaved, says('two.lila')) });

  // Open: closed, failed in two ways, with unsaved work and without it. Save goes on to the file it had.
  await put('mine.lila', 'hotel.lila');
  await put('broken.lila', 'broken.lila');
  await put('unreadable.lila', 'unreadable.lila');
  await s.step('close the open picker', async () => { await s.menu('Open'); await answer('Discard')(); }, { expect: both(events('a file picker, closed'), unsaved, has('Fifth')) });
  await set({ open: 'mine.lila' });
  await s.step('open from the picker', async () => { await s.menu('Open'); await answer('Discard')(); }, { expect: both(events('a file picker: mine.lila'), saved, has('Greet guest')) });
  for (const name of ['broken.lila', 'unreadable.lila']) {
    await edit(`Before ${name}`);
    await set({ open: name });
    const kept = both(unsaved, has(`Before ${name}`), (a, b) => a.status !== b.status || 'no notice');
    await s.step(`open ${name}`, async () => { await s.menu('Open'); await answer('Discard')(); }, { expect: both(events(`a file picker: ${name}`), kept) });
    await s.step(`save after ${name}`, save, { expect: both(events('wrote mine.lila'), saved) });
    await s.step(`launch ${name}`, launch(name), { expect: (a, b) => a.status !== b.status || 'no notice' });
    await edit(`After ${name}`);
    await s.step(`save after launching ${name}`, save, { expect: both(events('wrote mine.lila'), saved) });
  }
  await disk('save after two that fail', 'mine.lila');
  await edit('Before a launch');
  await s.step('launch a file behind a question', async () => { await s.menu('New'); await launch('one.lila')(); }, { expect: both(question, has('Before a launch')) });
  await s.step('back from the question', answer('Cancel'), { expect: both(answered, unsaved, has('Before a launch')) });

  // Import: closed, failed, and a save that has no file yet.
  const importing = async () => { await s.menu('Import BPMN…'); await answer('Discard')(); };
  await s.step('leave the import chooser open', importing, { expect: events('file chooser') });
  await s.step('keys while it is open', async () => { await s.key('Control+o'); await s.key('Control+s'); }, { expect: events() });
  await s.step('close the import chooser', () => s.app.chooser.element().dispatchEvent('cancel'), { expect: both(events(), unsaved, has('Before a launch')) });
  await choose('import a file that is not BPMN', importing, 'unreadable.lila', { expect: both(unsaved, has('Before a launch'), says('Could not open the diagram')) });
  await s.step('save after a failed import', save, { expect: both(events('wrote mine.lila'), saved, (a) => !a.status.includes('Could not open') || 'the notice is still there') });
  await choose('import with nothing to lose', () => s.menu('Import BPMN…'), 'import.bpmn', { expect: both(has('Notify partner'), saved) });
  await set({ save: 'imported.lila' });
  await s.step('save what was imported', save, { expect: both(events('a file picker: imported.lila', 'wrote imported.lila'), saved) });
  await set({ save: null });
  await s.step('New, and close its picker', () => s.menu('New'), { expect: both(events('a file picker, closed'), saved, has('Notify partner')) });
  await set({ open: 'mine.lila' });
  await s.step('open the Hotel again', () => s.menu('Open'), { expect: both(events('a file picker: mine.lila'), saved, has('Before a launch')) });

  // An export that fails says so and lets the next one through.
  const exports = ['Export .bpmn', 'Export diagram as SVG', 'Export diagram as PNG', 'Export process document (Word)', 'Export process document (HTML)'];
  await s.page.evaluate(() => { window.__url = URL.createObjectURL; URL.createObjectURL = () => { throw new Error(window.__noRoom); }; });
  for (const what of exports) {
    await s.step(`${what}, which fails`, async () => { await s.page.evaluate((text) => { window.__noRoom = text; }, `No room for ${what}`); await s.menu(what); }, { expect: both(events(), says(`No room for ${what}`)) });
  }
  await s.page.evaluate(() => { URL.createObjectURL = window.__url; });
  await s.step('export after the failures', () => s.save(() => s.menu('Export process document (HTML)')), { expect: (a) => !a.status.includes('No room') || 'the notice is still there' });

  // Keys while something is open do nothing behind it.
  const behind = (a, b) => ['mode', 'file', 'dialogs', 'canvas', 'selection', 'layout', 'running', 'prints'].find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) ?? true;
  const still = both(events(), (a, b) => behind(a, b) === true || `“${behind(a, b)}” changed`);
  await edit('Behind a dialog');
  await s.step('the catalog over a selected task', async () => { await s.select('Task_Greet'); await s.menu('Catalog…'); }, { expect: question });
  for (const key of ['Control+Enter', 'Control+s', 'Control+Shift+S', 'Control+o', 'Control+k', 'Control+p', 'Control+z', 'Control+0', 'Control+Comma', 'Control+Shift+B']) {
    await s.step(`${key} behind the catalog`, () => s.key(key), { expect: still });
  }
  // These are typing in a field: they are pressed on a button.
  await s.page.focus('dialog[open] button:text-is("Close")');
  for (const key of ['Alt+2', 'Alt+Shift+l', 'F2', 'Delete']) await s.step(`${key} behind the catalog`, () => s.key(key), { expect: still });
  await s.step('close the catalog', () => s.key('Escape'), { expect: both(answered, unsaved) });
  await s.step('the question of New', () => s.menu('New'), { expect: question });
  for (const key of ['Control+Enter', 'Control+s', 'Control+o', 'Control+z']) await s.step(`${key} behind the question`, () => s.key(key), { expect: still });
  await s.step('close the question', () => s.key('Escape'), { expect: both(answered, unsaved) });
  await s.step('the command palette', () => s.key('Control+k'), { expect: question });
  await s.step('Control+s behind the palette', save, { expect: still });
  await s.step('close the palette', () => s.key('Escape'), { expect: both(answered, unsaved) });
  // Escape is the menu's first, then the run's.
  await s.step('a run, and the File menu', async () => { await s.hold(true); await s.page.click('button.ejecutar'); await s.page.click('details.menu-archivo > summary'); }, { busy: true, expect: (a) => (a.running && a.menus.length === 1) || 'no run behind the menu' });
  await s.step('Escape closes the menu', () => s.key('Escape'), { busy: true, expect: (a) => (a.running && a.menus.length === 0) || 'the run stopped' });
  await s.step('Escape stops the run', () => s.key('Escape'), { expect: (a) => !a.running || 'the run goes on' });
  await s.hold(false);
  // The detached window passes on only some keys.
  await s.step('detach the scenario panel', async () => {
    await s.mode('Simulate');
    const popup = s.page.waitForEvent('popup');
    await s.page.click('button.desacoplar:visible');
    s.app.panel = await popup;
    await s.app.panel.waitForSelector('button');
  });
  await s.step('Control+o in its window', () => s.app.panel.keyboard.press('Control+o'), { expect: still });
  await s.step('Control+s in its window', () => s.app.panel.keyboard.press('Control+s'), { expect: both(events('wrote mine.lila'), saved) });
  await s.step('dock it', () => s.page.click('button.desacoplar:visible'));
  await disk('the end', 'mine.lila');

  // A project with no file to write back to, where only the catalog, or only a map, changes (#1386).
  const noFile = async (why) => {
    await s.page.evaluate(() => { window.__openPicker = window.showOpenFilePicker; delete window.showOpenFilePicker; });
    await choose(`open the Hotel with no file for ${why}`, async () => {
      await s.menu('Open');
      const discard = s.page.locator('dialog[open] button:text-is("Discard")');
      if (await discard.count() > 0) await discard.click();
    }, 'hotel.lila', { expect: both(has('Greet guest'), saved) });
    await s.page.evaluate(() => { window.showOpenFilePicker = window.__openPicker; });
  };
  const closed = async (what) => {
    await s.step(`close the save picker after ${what}`, save, { expect: both(events('a file picker, closed'), unsaved) });
    await s.step(`New after ${what}`, () => s.menu('New'), { expect: both(events(), question) });
    await s.step(`back from New after ${what}`, answer('Cancel'), { expect: both(answered, unsaved) });
  };
  await set({ save: null });
  await noFile('the catalog');
  await s.step('create a role and nothing else', async () => {
    await catalog.open(s);
    await s.page.selectOption('dialog[open] select[aria-label="Type of the new object"]', 'role');
    await s.page.fill('dialog[open] input[aria-label="Name of the new object"]', 'Porter');
    await s.button('Create');
    await catalog.close(s);
  }, { expect: both(answered, unsaved) });
  await closed('a change to the catalog');
  await noFile('a map');
  // Its name, not a box: a box only gets its new revision in the file, and would stay Unsaved by that alone.
  await s.step('rename a map and nothing else', async () => {
    await s.map('Hotel');
    await s.page.click('button[aria-label^="Rename map"]');
    await s.page.fill('dialog[open] input', 'Seaside');
    await s.page.click('dialog[open] button.primario');
  }, { expect: both(answered, unsaved) });
  await closed('a change to a map');

  // A launched file waits for the chooser that is open, and then opens.
  await noFile('a launch');
  await s.step('launch a file while the import chooser is open', async () => { await s.menu('Import BPMN…'); await launch('one.lila')(); }, { expect: both(events('file chooser'), has('Greet guest')) });
  await s.step('the launched file once the chooser is closed', () => s.app.chooser.element().dispatchEvent('cancel'), { expect: both(events(), has('Second'), saved) });

  // One export at a time: the first is held while its picture is made.
  await s.page.evaluate(() => {
    const { toBlob } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.toBlob = function held(...args) {
      window.__release = () => { HTMLCanvasElement.prototype.toBlob = toBlob; toBlob.apply(this, args); };
    };
  });
  await s.step('an export that is still running', async () => { await s.menu('Export process document (Word)'); await s.page.waitForFunction(() => window.__release !== undefined); }, { expect: events() });
  await s.step('a second export meanwhile', () => s.menu('Export process document (HTML)'), { expect: both(events(), says('still running')) });
  await s.step('the first export ends', () => s.save(() => s.page.evaluate(() => window.__release())), { expect: both(events('download Check-in.docx'), (a) => !a.status.includes('still running') || 'the notice is still there') });

  // A cell of the tables still being typed is in no file, so it holds a save and an export (#1043). The
  // File menu is behind the tables: its entries are clicked from the page, as the desktop's menu runs them.
  const behindTables = (label) => s.page.locator('details.menu-archivo').getByRole('button', { name: label, exact: true, includeHidden: true }).evaluate((el) => el.click());
  const typeCell = async (name, text) => {
    await s.page.locator(`dialog[open] [role=grid] :text-is("${name}")`).first().dblclick();
    await s.key('Control+a');
    await (text === '' ? s.key('Delete') : s.type(text));
  };
  const roles = async (name, text) => {
    await s.menu('Tables…');
    await s.page.locator('dialog[open] [role=tab]', { hasText: 'Roles' }).first().click();
    await typeCell(name, text);
  };
  const told = 'is not saved: press Enter';
  const typing = (text) => both(events(), question, unsaved, (a) => (a.focus.includes('.tabla-editor') && a.focus.includes(`value="${text}"`)) || `the focus is on ${a.focus}`);
  const held = (text) => both(typing(text), (a) => a.dialogs[0].text.includes(told) || 'the table does not say why');
  const asked = both(events(), (a) => a.dialogs.length === 2 || `${a.dialogs.length} dialogs open`);
  await s.step('open the Hotel for its tables', launch('mine.lila'), { expect: both(events(), has('Behind a dialog'), saved) });
  await s.step('type in a cell of the tables', () => roles('Receptionist', 'Night desk'), { expect: typing('Night desk') });
  await s.step('Control+s with the cell open', save, { expect: typing('Night desk') });
  await s.step('Save with the cell open', () => behindTables('Save'), { expect: held('Night desk') });
  for (const label of ['Export .bpmn', 'Export diagram as SVG', 'Export process document (Word)']) {
    // Typed again, so that the table has to say why again.
    await s.step(`${label} with the cell open`, async () => { await s.key('Escape'); await typeCell('Receptionist', 'Night desk'); await behindTables(label); }, { expect: held('Night desk') });
  }
  await s.step('launch a file with the cell open', async () => { await s.key('Escape'); await typeCell('Receptionist', 'Night desk'); await launch('one.lila')(); }, { expect: asked });
  await s.step('back to the cell', answer('Cancel'), { expect: both(events(), question, unsaved, (a) => !a.dialogs[0].text.includes(told) || 'the table says why with nothing held') });
  await s.step('Save and continue with the cell open', async () => { await launch('one.lila')(); await answer('Save and continue')(); }, { expect: held('Night desk') });
  await s.step('finish the cell', () => s.key('Enter'), { expect: both(events(), question, unsaved, (a) => a.dialogs[0].text.includes('Night desk') || 'the table does not have it') });
  await s.step('a name the table does not accept', async () => { await typeCell('Night desk', ''); await s.key('Enter'); }, { expect: both(typing(''), (a) => a.dialogs[0].text.includes('cannot be empty') || 'the table does not say why') });
  await s.step('Save with the name not accepted', () => behindTables('Save'), { expect: held('') });
  await s.step('leave the cell and the tables', async () => { await s.key('Escape'); await s.key('Escape'); }, { expect: both(events(), answered, unsaved) });
  await s.step('save the finished cell', save, { expect: both(events('wrote mine.lila'), saved) });
  await disk('save the finished cell', 'mine.lila');
  await s.step('launch a file with another cell open', async () => { await roles('Night desk', 'Never saved'); await launch('one.lila')(); }, { expect: asked });
  await s.step('discard the cell for that file', answer('Discard'), { expect: both(events(), answered, has('Second'), saved) });

  // A name still being typed on the canvas goes into the file that Save writes over: no Enter, and no download.
  await s.step('Save over the file while a name is typed', async () => {
    await s.select('Task_Greet');
    await s.key('F2'); await s.key('Control+a'); await s.type('Typed and saved');
    await save();
  }, { expect: both(events('wrote one.lila'), saved, has('Typed and saved')) });
  const typed = await disk('Save over the file while a name is typed', 'one.lila');
  s.record.check(s.part, 'Save over the file while a name is typed', JSON.stringify(typed).includes('Typed and saved'), 'the new name is not in the file');
}

/** Moving between processes and maps: the way back, the outline, what a map does not let one do. */
async function navigation(s) {
  await s.start();
  const { downloads } = fileSteps(s);
  const crumb = (name) => (a) => a.crumb === (name === '' ? '' : `Back to ${name}`) || `the way back is “${a.crumb}”`;
  const back = () => s.page.click('.volver-origen');
  const box = (id) => () => s.element(`n:node-${id}`).dblclick();
  const go = (name, action, on, way, options) => s.step(name, action, { expect: both(has(on), crumb(way)), ...options });
  await go('a call', () => s.element('Call_Bill').dblclick(), 'Issue invoice', 'Check-in');
  await go('a call from the call', () => s.element('Call_Archive').dblclick(), 'File documents', 'Billing');
  await go('back', back, 'Issue invoice', 'Check-in');
  await go('back to the start', back, 'Greet guest', '');
  await go('the map', () => s.map('Hotel'), 'Guest stay', '');
  await go('a map from the map', box('b4ck0ff1c301'), 'Invoices and filing', 'Hotel');
  const item = (name) => () => s.page.locator('.mapa-indice-item', { hasText: name }).first().click();
  await go('a process from the outline of its map', item('Billing'), 'Issue invoice', 'Back office');
  await go('back to its map', back, 'Invoices and filing', 'Hotel');
  await go('back to the first map', back, 'Guest stay', '');
  await go('the process behind the map', box('ch3ck1n00001'), 'Greet guest', 'Hotel');
  await go('a tab forgets the way back', () => s.tab('Billing'), 'Issue invoice', '');
  await go('File › Open the map', () => s.menu('Open the map'), 'Guest stay', '');
  await s.step('File › Open map…', () => s.menu('Open map…'));
  await s.step('close the list of maps', () => s.key('Escape'));
  await go('the map again', () => s.map('Hotel'), 'Guest stay', '');
  for (const key of ['Control+0', 'Control+Enter']) await s.step(`${key} on a map`, () => s.key(key), { expect: both(has('Guest stay'), (a) => a.status.includes('Not available for a map') || 'no notice') });
  await s.step('File › Export diagram as SVG on a map', async () => { await s.save(() => s.menu('Export diagram as SVG')); });
  await downloads('File › Export diagram as SVG on a map');
  await s.step('print a map', () => s.key('Control+p'), { expect: (a) => a.prints.length > 0 || 'nothing was printed' });
  await s.step('describe the map', async () => { const text = s.page.locator('aside.panel textarea:visible').first(); await text.fill('All of it.'); await text.press('Tab'); }, { expect: unsaved });
  // A name still being typed on the map is kept when a tab takes the map away.
  await s.step('type the name of a box', async () => { await s.select('n:node-pl4nn1ng0001'); await s.key('F2'); await s.key('Control+a'); await s.type('Half planned'); });
  await go('leave the map while typing', () => s.tab('Billing'), 'Issue invoice', '');
  await go('the box after leaving', () => s.map('Hotel'), 'Half planned', '');
  await s.step('on the map, from the tree', async () => { await s.menu('Process tree…'); await s.page.locator('dialog[open] .arbol-mapas button, dialog[open] button:has-text("Hotel")').first().click(); });
  // Settled before the run: one asked for while the diagram is still being read waits, and shows an empty Results first.
  await s.tab('Check-in');
  await settle(s.page);

  // What belongs to the process on the canvas does not follow to another.
  await s.step('a run and a comparison', async () => { await simulate(s); await resultRow(s, 'Verify booking'); await s.command('Compare with TO-BE'); await s.page.waitForSelector('.c5-deltas'); }, { expect: (a) => a.layout.includes('comparando') || 'not comparing' });
  await s.step('another process while comparing', () => s.tab('Archive'), { expect: both(has('File documents'), (a) => !a.layout.includes('comparando') || 'still comparing') });
  await s.step('TO-BE of Archive, and its task', async () => { await s.mode('Simulate'); await s.page.click('.c5-escenario-boton'); await s.page.click('.c5-escenario-fila:has-text("TO-BE")'); await s.select('Task_File'); });
  await s.step('another process with another scenario', () => s.tab('Check-in'), { expect: (a) => a.scenario.includes('AS-IS') || a.scenario });
  await s.step('run after coming back', () => simulate(s), { expect: picked(false) });
  // The task has no scenario data until the diagram is read again, 150 ms after the change: leaving at once
  // must not lose it (#973). On a busy machine that reading came first, so the step was not about leaving
  // any more, and the error the app shows for a moment on the way out was not said. The reading is held until
  // the tab is clicked. That error stays in `said`: clearing it would hide what the app says, and the lost race.
  let late = 0;
  await s.step('append a task and leave at once', async () => {
    await s.mode('Model');
    await s.select('Task_Payment');
    await s.page.evaluate(() => {
      const { setTimeout } = window;
      let count = 0;
      window.setTimeout = (run, ms, ...rest) => { if (ms === 150) count += 1; return setTimeout(run, ms === 150 ? 60_000 : ms, ...rest); };
      window.__letRead = () => { window.setTimeout = setTimeout; return count; };
    });
    await s.pad('append.append-task');
    await s.key('Escape');
    late = await s.page.evaluate(() => window.__letRead());
    await s.tab('Billing');
  }, { expect: has('Issue invoice') });
  s.record.check(s.part, 'append a task and leave at once', late > 0, 'no reading of the diagram was held: its delay is not 150 ms any more');
  const files = await s.files();
  s.record.check(s.part, 'append a task and leave at once', files['processes/check-in/as-is.scenario.json'].includes('Activity_'), 'the new task has no data in the scenario');
}

/** The catalog by its other doors, and the views that lead from one to another. */
async function catalogDoors(s) {
  await s.start();
  const { downloads } = fileSteps(s);
  const shown = (title) => (a) => a.dialogs.at(-1)?.title.includes(title) || `“${a.dialogs.at(-1)?.title}” is on top`;
  const depth = (n) => (a) => a.dialogs.length === n || `${a.dialogs.length} dialogs`;
  const undoable = (yes) => (a) => a.catalogUndo === yes || `Undo last catalog change is ${a.catalogUndo}`;
  await s.step('create a role from a task', async () => {
    await s.select('Task_Greet');
    await s.page.click('.pestana:has-text("Documentation")');
    const field = s.page.locator('aside.panel [role=combobox]:visible').first();
    await field.fill('Concierge');
    await s.page.locator('aside.panel [role=option]:visible').last().click();
  }, { expect: both(undoable(true), unsaved) });
  await s.step('undo the role made from a task', () => s.menu('Undo last catalog change'), { expect: undoable(false) });
  await s.step('where a role is used', async () => { await catalog.open(s); await s.page.click(catalog.object('Billing clerk')); });
  await s.step('go to a use in another process', () => s.page.locator('dialog[open] .catalogo-uso', { hasText: 'Task_Invoice' }).first().click(), { expect: both(answered, has('Issue invoice'), (a) => a.selection.includes('Task_Invoice') || 'not selected') });
  await s.step('go to a use from the RACI matrix', async () => { await s.menu('RACI matrix…'); await s.page.locator('dialog[open] .catalogo-uso', { hasText: 'Issue invoice' }).first().click(); }, { expect: answered });
  await s.step('RACI matrix as CSV', async () => { await s.menu('RACI matrix…'); await s.save(() => s.page.click('dialog[open] button:has-text("CSV")')); await s.key('Escape'); });
  await downloads('RACI matrix as CSV');
  await s.step('a risk of the register', async () => { await s.menu('Risk register…'); await s.page.locator('dialog[open] .catalogo-uso', { hasText: 'Overbooking' }).first().click(); }, { expect: shown('atalog') });
  await s.step('close the catalog on the risk', () => catalog.close(s), { expect: answered });

  // A card, the catalog over it, and back.
  await s.step('the card of a role from the palette', () => s.command('Receptionist'), { expect: depth(1) });
  await s.step('the catalog over the card', () => s.page.click('dialog.ficha-de-objeto button:has-text("Edit")'), { expect: shown('atalog') });
  await s.step('close the catalog over the card', () => s.key('Escape'), { expect: depth(1) });
  await s.step('close the card', () => s.key('Escape'), { expect: answered });
  await s.step('an element from the summary', async () => { await s.menu('Repository summary'); await s.page.locator('dialog[open] summary').first().click(); await s.page.locator('dialog[open] .catalogo-uso').first().click(); }, { expect: both(answered, has('Greet guest')) });
  await s.step('a card over the summary', async () => {
    await s.menu('Repository summary');
    for (const list of await s.page.locator('dialog[open] summary').all()) await list.click();
    await s.page.locator('dialog[open] .catalogo-uso', { hasText: 'Card tokenisation' }).first().click();
  }, { expect: shown('Object card') });
  await s.step('close it over the summary', () => s.key('Escape'), { expect: shown('summary') });
  await s.step('the card again', () => s.page.locator('dialog[open] .catalogo-uso', { hasText: 'Card tokenisation' }).first().click(), { expect: shown('Object card') });
  await s.step('go to a use from the card, with nothing left open', () => s.page.locator('dialog.ficha-de-objeto .catalogo-uso', { hasText: 'Take payment' }).first().click(), { expect: both(answered, (a) => a.selection.includes('Task_Payment') || 'not selected') });
  await s.step('a cell of the catalog table', async () => {
    await s.menu('Tables…');
    await s.page.locator('dialog[open] [role=tab]', { hasText: 'Roles' }).first().click();
    await s.page.locator('dialog[open] [role=grid] :text-is("Receptionist")').first().dblclick();
    await s.key('Control+a'); await s.type('Front desk'); await s.key('Enter');
  }, { expect: undoable(true) });
  await s.step('close the table', async () => { await s.key('Escape'); await s.key('Escape'); }, { expect: answered });
  await s.step('run from the card of the process', async () => { await s.key('Control+Enter'); await s.page.waitForSelector('.c5-play'); await s.mode('Model'); await s.menu('Process card…'); await s.page.click('dialog[open] .ficha-escenario .catalogo-uso'); }, { expect: both(answered, (a) => a.mode === 'Results' || 'not in Results') });
  await s.files();
}

/** Runs: the replay and the numbers of each scenario, a comparison stopped and tried again, and runs that fail. */
async function results(s) {
  await s.start();
  const { answer } = fileSteps(s);
  const pick = (name) => async () => { await s.page.click('.c5-escenario-boton'); await s.page.click(`.c5-escenario-fila:has-text("${name}")`); };
  const inResults = (a) => a.mode === 'Results' || 'not in Results';
  /** The end of the replay on screen, which is the last instant of its run. */
  const end = async () => {
    await s.page.fill('.c5-deslizador', '1000');
    s.app.events.push(`the replay ends at ${await s.page.textContent('.c5-reloj')}`);
  };
  await s.step('run AS-IS', () => simulate(s), { expect: inResults });
  await s.step('its replay to the end', end);
  await s.step('fewer arrivals in TO-BE', async () => {
    await s.mode('Simulate'); await pick('TO-BE')();
    await s.page.click('#sim-paso-arrivals');
    const field = s.page.locator('#sim-cuerpo input[type="text"]:visible').last();
    await field.fill('3'); await field.press('Tab');
  }, { expect: unsaved });
  await s.step('run TO-BE', () => simulate(s), { expect: inResults });
  await s.step('its replay to the end', end);
  await s.step('AS-IS again, without a run', pick('AS-IS'), { expect: (a) => a.scenario.includes('AS-IS') || a.scenario });
  await s.step('its replay to the end', end);
  await s.step('TO-BE again', pick('TO-BE'), { expect: (a) => a.scenario.includes('TO-BE') || a.scenario });
  await s.step('a row of the results table', () => resultRow(s, 'Verify booking'), { expect: (a) => a.selection.includes('Task_Verify') || 'not selected' });

  await s.step('compare from its menu', async () => { await s.page.click('.c5-comparar-con button'); await s.page.click('.c5-comparar-lista .c5-escenario-fila'); }, { expect: (a) => a.compared !== '' || 'not comparing' });
  await s.step('swap the sides', () => s.page.click('button[aria-label="Swap sides"]'));
  await s.step('close the comparison', () => s.page.click('button:has-text("Close comparison")'), { expect: (a) => !a.layout.includes('comparando') || 'still comparing' });
  await s.step('AS-IS before an edit', pick('AS-IS'));
  await s.step('an edit leaves no result', async () => { await s.mode('Model'); await s.select('Task_Greet'); await s.key('Shift+ArrowDown'); await s.mode('Results'); }, { expect: (a) => a.live.some((t) => t.includes('not simulated')) || 'the old result' });
  await s.step('compare with nothing run, held', async () => { await s.hold(true); await s.command('Compare with TO-BE'); await s.page.waitForSelector('.c5-tarjeta button:text-is("Cancel")'); }, { busy: true });
  await s.step('stop it', () => s.page.click('.c5-tarjeta button:text-is("Cancel")'), { expect: (a) => a.live.some((t) => t.includes('Retry')) || 'no way to try again' });
  await s.hold(false);
  await s.step('try it again', async () => { await s.button('Retry'); await s.page.waitForSelector('.c5-deltas'); });
  await s.step('close it', () => s.page.click('button:has-text("Close comparison")'));

  // A shape that goes leaves its scenario entry: the run is held back until that goes too.
  await s.step('delete a task with data', async () => { await s.mode('Model'); await s.select('Task_Verify'); await s.key('Delete'); }, { expect: unsaved });
  await s.step('run with an entry of nothing', () => s.key('Control+Enter'), { expect: (a) => a.mode === 'Simulate' || 'not taken to the problem' });
  await s.step('remove the entry', () => s.button('Remove orphan entries'));
  await s.step('run without it', () => simulate(s), { expect: inResults });
  await s.step('append a task', async () => { await s.mode('Model'); await s.select('Task_Payment'); await s.pad('append.append-task'); await s.key('Escape'); }, { expect: unsaved });
  await s.step('undo the task, and its data with it', async () => { await s.deselect(); await s.key('Control+z'); });
  await s.step('undo the delete', async () => { await s.mode('Model'); await s.deselect(); await s.key('Control+z'); }, { expect: has('Verify booking') });
  await s.files();
  await s.step('New, which cannot run', async () => { await s.menu('New'); const no = answer('Discard'); if (await s.page.locator('dialog[open]').count() > 0) await no(); });
  await s.step('run it', () => s.key('Control+Enter'), { expect: (a) => a.live.some((t) => t.includes('E-')) || 'no error' });
  await s.step('its error in Results', () => s.mode('Results'));
  await s.step('try again', () => s.button('Retry'));
}

/** The window itself: what follows the system, the dividers, the menus and the buttons on the canvas. */
async function shell(s) {
  await s.start();
  const click = (label) => () => s.page.click(`button[aria-label="${label}"]:visible`);
  const divider = (name, key) => async () => { await s.page.focus(`[role=separator].${name}`); await s.key(key); };
  const at = (path, was) => (a, b) => JSON.stringify(a[path]) !== JSON.stringify(b[path]) || was;
  const layout = at('layout', 'the layout did not change');
  const page = at('page', 'nothing changed');
  await s.step('narrow the left column', divider('divisor-izquierdo', 'ArrowLeft'), { expect: page });
  await s.step('drag the right divider', async () => {
    const box = await s.page.locator('.divisor').boundingBox();
    await s.page.mouse.move(box.x + box.width / 2, 400); await s.page.mouse.down();
    await s.page.mouse.move(box.x - 60, 400, { steps: 4 }); await s.page.mouse.up();
  }, { expect: page });
  await s.step('hide the right panel with its divider', divider('divisor', 'Enter'), { expect: layout });
  await s.step('show it with its divider', divider('divisor', 'Enter'), { expect: layout });
  await s.step('compact palette', () => s.page.locator('#region-izquierda button').first().click());
  await s.step('taller results table', async () => { await s.key('Control+Enter'); await s.page.waitForSelector('.c5-play'); await divider('divisor-dock', 'ArrowUp')(); });
  await s.step('hide the status bar, which has a notice', async () => { await s.mode('Model'); await s.key('Control+Shift+B'); }, { expect: (a) => !a.layout.includes('sin-estado') || 'the notice is hidden' });
  await s.step('another process takes the notice away', () => s.tab('Billing'), { expect: (a) => a.layout.includes('sin-estado') || 'still there' });
  await s.step('a notice brings the bar back', async () => { await s.map('Hotel'); await s.key('Control+0'); }, { expect: (a) => !a.layout.includes('sin-estado') || 'the notice is hidden' });
  await s.tab('Check-in');
  await s.step('File', () => s.page.click('details.menu-archivo > summary'));
  await s.step('File, and a click outside', () => s.page.mouse.click(1000, 300), { expect: (a) => a.menus.length === 0 || 'still open' });
  await s.step('File, and Escape', async () => { await s.page.click('details.menu-archivo > summary'); await s.key('Escape'); }, { expect: (a) => a.menus.length === 0 || 'still open' });
  await s.step('View, in a narrow window', async () => { await s.page.setViewportSize({ width: 900, height: 700 }); await s.page.click('details.menu-vista > summary'); });
  await s.step('hide the tabs from View', () => s.page.click('details.menu-vista button[data-region="diagramas"]'), { expect: layout });
  await s.step('a wide window again', async () => { await s.page.setViewportSize({ width: 1440, height: 900 }); await s.key('Control+Shift+D'); });
  for (const label of ['Zoom in', 'Zoom out', 'Fit to screen']) await s.step(label, click(label));
  await s.step('align with its button', async () => { await s.select('Task_Greet', 'Task_Verify'); await s.key('Shift+ArrowDown'); await s.select('Task_Greet', 'Task_Payment'); await s.page.locator('.alinear-grupo button:not(:disabled)').first().click(); });
  await s.step('validate paths with its button', () => s.button('Validate paths'));
  await s.step('a mode ends it', async () => { await s.mode('Simulate'); await s.mode('Model'); });
  await s.step('a new task from the palette', async () => { await s.page.locator('#region-izquierda button[data-action*="task"], #region-izquierda button:has-text("Task")').first().click(); await s.page.mouse.click(700, 650); await s.key('Escape'); }, { expect: unsaved });
  await s.step('about', async () => {
    const popup = s.page.waitForEvent('popup');
    await s.menu('About Lila Modeler');
    s.app.about = await popup;
    await s.app.about.waitForSelector('button');
  }, { expect: (a) => a.events.includes('popup') || 'no window' });
  await s.step('close about', async () => {
    const closed = s.app.about.waitForEvent('close');
    await s.app.about.keyboard.press('Escape').catch(() => {}); // It may be gone before the key is up.
    await closed;
  });

  const system = (colorScheme) => () => s.page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
  await s.step('the system goes dark', system('dark'), { expect: both(question, page) });
  await s.step('keep it', () => s.button('Keep'), { expect: answered });
  await s.step('the system goes light', system('light'), { expect: both(answered, page) });
  await s.step('a theme of one\'s own', async () => { await s.key('Control+Comma'); await s.page.click('#ajustes-tab-apariencia'); await s.button('Duplicate'); await s.key('Escape'); }, { expect: answered });
  await s.step('do not follow the system', async () => { await s.key('Control+Comma'); await s.page.click('#ajustes-tab-apariencia'); await s.page.click('#ajustes-panel-apariencia .interruptor input'); await s.key('Escape'); });
  await s.step('the system goes dark, not followed', system('dark'));
  await s.step('save before the reload', () => s.save(), { expect: saved });
  await s.step('reload the window as it was left', async () => { await s.page.reload(); await s.page.waitForSelector('.djs-container [data-element-id="Task_Greet"]'); });
  await s.files();
}

/**
 * The key pressed for each entry of `atajos.ts`, written down here and not read from the app: a key
 * that changes there shows as an effect that is gone. An entry missing from this table fails the run.
 */
export const KEYS = {
  nuevo: 'Control+n', abrir: 'Control+o', guardar: 'Control+s', guardarComo: 'Control+Shift+S', imprimir: 'Control+p', ajustes: 'Control+Comma',
  paleta: 'Control+k', 'modo:modelar': 'Control+Digit1', 'modo:simular': 'Control+Digit2', 'modo:resultados': 'Control+Digit3',
  ejecutar: 'Control+Enter', cancelar: 'Escape',
  'paso:arrivals': 'Alt+Digit1', 'paso:times': 'Alt+Digit2', 'paso:routes': 'Alt+Digit3', 'paso:resources': 'Alt+Digit4', 'paso:calendars': 'Alt+Digit5', 'paso:run': 'Alt+Digit6',
  reproducir: 'Space', zoomMas: 'Control+Equal', zoomMenos: 'Control+Minus', ajustarVista: 'Control+0', renombrar: 'F2',
  deshacer: 'Control+z', rehacer: 'Control+y', borrar: 'Delete', seleccionarTodo: 'Control+a', copiar: 'Control+c', pegar: 'Control+v',
  lazo: 'l', mano: 'h', conectar: 'c', editarEtiqueta: 'e', reemplazar: 'r',
  alinearIzquierda: 'Alt+Shift+L', alinearCentro: 'Alt+Shift+C', alinearDerecha: 'Alt+Shift+R', alinearArriba: 'Alt+Shift+T',
  alinearMedio: 'Alt+Shift+M', alinearAbajo: 'Alt+Shift+B', distribuirHorizontal: 'Alt+Shift+H', distribuirVertical: 'Alt+Shift+V',
  izquierda: 'Control+Shift+L', derecha: 'Control+Shift+P', diagramas: 'Control+Shift+D', estado: 'Control+Shift+B', dock: 'Control+j',
  irModos: 'F6', irPanel: 'Shift+F6',
};

/** The entries of the app under test; a production build has no sources, so this checkout's then. */
async function appShortcuts(page) {
  try {
    return await page.evaluate(async () => (await import('/src/atajos.ts')).ATAJOS.map((a) => a.id));
  } catch {
    const { tsImport } = await import('tsx/esm/api');
    const { ATAJOS } = await tsImport(pathToFileURL(join(ROOT, 'apps/web/src/atajos.ts')).href, import.meta.url);
    return ATAJOS.map((a) => a.id);
  }
}

/** Every entry, in one mode, with the focus on the canvas or in a text field. */
async function shortcutGroup(s, mode, where) {
  const { page } = s;
  const name = `${mode}, ${where}`;
  let baseline;
  // In the page: a Playwright click waits some 100 ms for the button to be still, hundreds of times.
  const press = (selector) => page.locator(selector).first().evaluate((el) => el.click());
  const diagram = async () => (await s.state()).canvas.join('\n');
  const setUp = async () => {
    if (await page.locator('dialog[open]').count() > 0) await s.key('Escape');
    const chooser = page.waitForEvent('filechooser');
    chooser.catch(() => {});
    await s.mode('Model');
    await s.menu('Open');
    const discard = page.locator('dialog[open] button:text-is("Discard")');
    if (await discard.count() > 0) await discard.click();
    await (await chooser).setFiles(join(s.fixtures, 'hotel.lila'));
    await page.waitForSelector('.djs-container [data-element-id="Task_Greet"]');
    await settle(page, { quiet: 250 });
    // Out of line, so that aligning and distributing have something to do.
    await s.select('Task_Verify'); for (let i = 0; i < 10; i += 1) await s.key('Shift+ArrowDown');
    await s.select('Task_Payment'); for (let i = 0; i < 22; i += 1) await s.key('Shift+ArrowDown');
    for (let i = 0; i < 3; i += 1) await s.key('Shift+ArrowRight');
    await s.deselect();
    await s.key('Control+Enter');
    await page.waitForSelector('.modos .modo.activo:text-is("Results")');
    await s.mode(mode);
    await settle(page, { quiet: 250 });
    baseline = await diagram();
  };
  /** What each entry needs so that it has something to act on. */
  const prepare = async (id) => {
    await page.evaluate(() => { window.__holdWorker = false; });
    // A run that was held never ends by itself.
    if (await page.locator('button.cancelar').count() > 0) await press('button.cancelar');
    for (let i = 0; i < 3 && await page.locator('dialog[open]').count() > 0; i += 1) await s.key('Escape');
    let now = await s.state();
    if (now.popups.length > 0 || now.cursor.length > 0 || now.dragging > 0) await s.key('Escape');
    if (await page.locator('.c5-play:text-is("Pause")').count() > 0) await press('.c5-play');
    if (now.project !== 'Hotel' || !now.file.startsWith('Check-in')) await setUp();
    if ((await s.state()).mode !== mode) await s.mode(mode);
    await page.evaluate(() => { for (const b of document.querySelectorAll('button[data-region][aria-pressed="false"]')) b.click(); });
    for (let i = 0; i < 4 && await diagram() !== baseline; i += 1) await press('button[aria-label="Undo"]');
    if (await diagram() !== baseline) await setUp();
    await press('button[aria-label="Fit to screen"]');
    const several = id.startsWith('alinear') || id.startsWith('distribuir');
    if (several) await s.select('Task_Greet', 'Task_Verify', 'Task_Payment');
    else if (id !== 'pegar') await s.select('Task_Verify');
    if (id === 'ajustarVista') await press('button[aria-label="Zoom in"]');
    if (id === 'deshacer' || id === 'rehacer') await s.key('Shift+ArrowUp');
    if (id === 'rehacer') await press('button[aria-label="Undo"]');
    if (id.startsWith('paso:') && mode === 'Simulate') await press(`#sim-paso-${id === 'paso:arrivals' ? 'times' : 'arrivals'}`);
    if (id === 'cancelar') {
      await page.evaluate(() => { window.__holdWorker = true; });
      await press('button.ejecutar');
      await page.waitForSelector('button.cancelar');
    }
    if (mode === 'Results' && await page.locator('.c5-play').count() === 0) {
      await s.key('Control+Enter');
      await page.waitForSelector('.c5-play');
      baseline = await diagram();
    }
    // The canvas again: the buttons above took the focus.
    if (where === 'canvas') await page.evaluate(() => [...document.querySelectorAll('.djs-container > svg')].find((e) => e.getClientRects().length > 0)?.focus());
    else if (mode === 'Results') await page.locator('.c5-velocidad select').focus();
    else {
      // The panel has no field for several elements: the shape filter, or the last Simulate step.
      let field = page.locator('aside.panel input:visible');
      if (await field.count() === 0 && mode === 'Model') field = page.locator('input[placeholder="Filter shapes"]');
      else if (await field.count() === 0) await press('#sim-paso-run');
      await field.first().focus();
    }
  };

  await s.step(`${name}: open`, setUp);
  const known = await appShortcuts(page);
  const unknown = known.filter((id) => !Object.hasOwn(KEYS, id));
  if (unknown.length > 0) throw new Error(`atajos.ts has entries this script does not know: ${unknown.join(', ')}`);
  for (const [id, key] of Object.entries(KEYS)) {
    await prepare(id);
    const before = await settle(page, { busy: id === 'cancelar', quiet: 160 });
    const focused = where === 'canvas' ? before.focus.startsWith('svg') : /^(input|select|textarea)/.test(before.focus);
    s.record.check(s.part, `${name}: ${key} (${id})`, focused, `the focus is on ${before.focus}`);
    const after = await s.step(`${name}: ${key} (${id})`, () => s.key(key), { busy: id === 'cancelar', quiet: 240 });
    const effect = ({ events, errors, ...state }) => JSON.stringify(state);
    if (effect(before) !== effect(after) || after.events.length > 0) s.effects.push(id);
    // A chooser left open keeps the app busy.
    if (s.app.chooser !== null) { await s.app.chooser.element().dispatchEvent('cancel'); s.app.chooser = null; }
    s.app.download = null;
  }
}

/** Entries with nothing to see on the web: the modes are the desktop's, and copying shows when pasting. */
const UNSEEN = ['modo:modelar', 'modo:simular', 'modo:resultados', 'copiar'];

/** One job per mode and focus, each in its own window; a job answers which entries had an effect. */
const shortcuts = ['Model', 'Simulate', 'Results'].flatMap((mode) => ['canvas', 'field'].map((where) => async (s) => {
  s.effects = [];
  await shortcutGroup(s, mode, where);
  // What had an effect is part of the record, to read it at a glance.
  s.record.write(s.part, `${mode}, ${where}: entries with an effect`, { effects: s.effects });
  await s.files(`${mode}, ${where}: files as saved`);
  return s.effects;
}));
const unseen = (effects, record) => {
  const seen = new Set([...UNSEEN, ...effects.flat()]);
  for (const id of Object.keys(KEYS).filter((k) => !seen.has(k))) record.check('shortcuts', id, false, 'it had no effect in any mode: the script does not see it');
};

/** Each part is a list of jobs, each on a new profile; the record keeps their order, whoever ends first. */
export const PARTS = {
  shortcuts,
  'diagram-undo': [diagramUndo],
  'map-undo': [mapUndo],
  'catalog-undo': [catalogUndo, catalogDoors],
  'process-change': [processChange, navigation],
  'save-open': [saveOpen, leaving, opening, webFiles, results, shell],
};

// --- the script ------------------------------------------------------------------------------------

/** Serves the web app of a checkout (this one), as `npm run dev` does. */
export async function serve(port, root = ROOT) {
  // The web workspace's own vite, not the one hoisted to the root.
  const { resolve: find } = createRequire(join(root, 'apps/web/package.json'));
  const { createServer } = await import(pathToFileURL(find('vite')).href);
  const server = await createServer({ root: join(root, 'apps/web'), server: { port, strictPort: true, host: '127.0.0.1' }, logLevel: 'error' });
  // A server left open after a port that is taken keeps the process alive: it would never exit.
  try { await server.listen(); } catch (e) { await server.close(); throw e; }
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

export async function record({ url, out, parts, windows = 2, log = console.log }) {
  const fixtures = mkdtempSync(join(tmpdir(), 'classic-record-'));
  const browser = await launchBrowser();
  const lines = new Record(out);
  const jobs = parts.flatMap((part) => PARTS[part].map((run, i) => ({ part, run, record: new Record(join(fixtures, `${part}-${i}.jsonl`)) })));
  const started = Date.now();
  let next = 0;
  const window_ = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const app = await newApp(browser, `${url.replace(/\/$/, '')}/?editor`);
      const folder = mkdtempSync(join(fixtures, 'job-'));
      await writeFixtures(folder);
      job.result = await job.run(new Session(job.record, job.part, app, folder));
      await app.context.close();
      log(`${job.part}: done at ${Math.round((Date.now() - started) / 1000)} s`);
    }
  };
  try {
    await Promise.all(Array.from({ length: windows }, window_));
    if (parts.includes('shortcuts')) unseen(jobs.filter((j) => j.part === 'shortcuts').map((j) => j.result), lines);
  } finally {
    // Also after a failure: what was recorded says where it stopped.
    for (const job of jobs) lines.append(job.record);
    await browser.close();
    rmSync(fixtures, { recursive: true, force: true });
  }
  return lines;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' }, port: { type: 'string', default: '5915' }, windows: { type: 'string', default: '2' }, out: { type: 'string', default: 'classic-record.jsonl' },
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
    lines = await record({ url: values.url ?? server.url, out: resolve(values.out), parts: values.part ?? Object.keys(PARTS), windows: Number(values.windows) });
  } finally { await server?.close(); }
  console.log(`${lines.count} steps in ${Math.round((Date.now() - started) / 1000)} s → ${values.out}`);
  for (const unmet of lines.unmet) console.error(`Not met: ${unmet}`);
  return lines.unmet.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main();
}
