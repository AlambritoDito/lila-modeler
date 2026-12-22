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

  /** Saves (by `how`, a key or an action) and waits for the download. */
  async save(how = 'Control+s') {
    const download = this.page.waitForEvent('download');
    await (typeof how === 'string' ? this.key(how) : how());
    await download;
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
  await s.step('undo the delete (File)', () => s.menu('Undo last catalog change'), { expect: (a) => a.catalogUndo === false || 'still enabled' });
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
  await s.files();
}

async function saveOpen(s) {
  await s.start();
  const saved = (a) => a.file.endsWith('Saved') || `“${a.file}” instead of Saved`;
  const edit = (name) => s.step(`edit: ${name}`, async () => {
    await s.select('Task_Greet');
    await s.key('F2'); await s.key('Control+a'); await s.type(name); await s.key('Enter');
  }, { expect: both(has(name), unsaved) });
  const downloads = async (step, state) => {
    const files = await s.downloaded();
    s.record.check(s.part, step, files !== undefined, 'nothing was saved');
    s.record.write(s.part, `${step}: the file`, { files });
    return files;
  };
  const answer = (label) => () => s.page.click(`dialog[open] button:text-is("${label}")`);
  /** A step that ends on the file chooser: `file` is given to it in the next one. */
  const choose = (step, action, file) => s.step(step, async () => {
    const chooser = s.page.waitForEvent('filechooser');
    chooser.catch(() => {});
    await action();
    await (await chooser).setFiles(join(s.fixtures, file));
  });
  const run = (name) => s.step(name, () => s.key('Control+Enter'), { expect: (a) => a.mode === 'Results' || 'no run' });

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
  await s.step('save it: asked', () => s.key('Control+s'), { expect: (a) => a.dialogs.length === 1 || 'no question' });
  await s.step('save it: Cancel', answer('Cancel'), { expect: (a) => a.dialogs.length === 0 && !a.events.some((e) => e.startsWith('download')) });
  await s.step('save it: asked again', () => s.key('Control+s'), { expect: (a) => a.dialogs.length === 1 || 'no question' });
  await s.step('save it: accept', () => s.save(() => s.page.click('dialog[open] .acciones .primario')), { expect: saved });
  await downloads('save it: accept');

  await choose('open the Hotel again', () => s.menu('Open'), 'hotel.lila');
  await s.step('type a name and leave it unfinished', async () => {
    await s.select('Task_Greet');
    await s.page.locator('aside.panel input:visible').first().fill('Half typed');
  });
  await s.step('save with the value half typed', () => s.save(), { expect: saved });
  const half = await downloads('save with the value half typed');
  s.record.check(s.part, 'save with the value half typed', half?.['processes/check-in/model.bpmn']?.includes('Half typed'), 'the value is not in the file');

  const reload = async () => {
    await s.page.reload();
    await s.page.waitForSelector('.djs-container [data-element-id="Task_Greet"]');
  };
  await s.step('reload with a saved session', reload, { expect: has('Half typed') });
  await edit('Not saved');
  await s.step('reload with unsaved work', reload);

  await choose('open a file that cannot be read', () => s.menu('Open'), 'unreadable.lila');
  await s.files();
}

export const PARTS = {
  'diagram-undo': diagramUndo,
  'map-undo': mapUndo,
  'catalog-undo': catalogUndo,
  'process-change': processChange,
  'save-open': saveOpen,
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
