/**
 * Records what Classic does with files on the desktop (#1088): the built Electron app, its native
 * dialogs answered by the script, and after each step what the window says, what was asked, the
 * menu's recents and every file written. Same record and `--compare` as `classic-record.mjs`.
 *
 *   npm run build && npm run build -w @lila-modeler/web && npm run build -w @lila-modeler/desktop
 *   PLAYWRIGHT_CORE=<playwright-core>/index.mjs xvfb-run -a node tools/classic-record-desktop.mjs --out base.jsonl
 *   node tools/classic-record-desktop.mjs --compare base.jsonl head.jsonl
 *
 * `--part <name>` (repeatable) runs one part. `--recovery-from <other checkout, built>` makes that
 * checkout's app write the recovery copies and this one restore them. Every file and profile is new,
 * under one temporary folder. The script exits with 1 when a step did not do what it says.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

import { writeFixtures } from './classic-fixture.mjs';
import { Session } from './classic-record.mjs';
import { compareFiles, EPOCH, pageSetup, Record, textOrHash, unzipEntries } from './classic-shared.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ELECTRON = createRequire(join(ROOT, 'package.json'))('electron');

// --- what runs inside the app ----------------------------------------------------------------------

/**
 * Loaded in the main process before the app (`-r`): every native dialog is noted and answered from a
 * queue, and every IPC call is counted, so that a step ends when the app has nothing left to do.
 */
const HOOK = `
const { app, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const g = globalThis.__classic = { asked: [], answers: JSON.parse(process.env.CLASSIC_ANSWERS || '[]'), opened: [], busy: 0, copies: 0, dirty: false };
const ask = (kind, a, b) => {
  const o = b ?? a;
  const entry = { kind };
  // \`defaultId\` and \`cancelId\` are what Enter and Esc answer.
  for (const k of ['title', 'message', 'detail', 'buttons', 'defaultId', 'cancelId', 'defaultPath', 'properties', 'filters', 'type']) if (o[k] !== undefined) entry[k] = o[k];
  g.asked.push(entry);
  // A notice with nothing to choose takes no answer.
  if (kind === 'message' && !(o.buttons?.length > 1)) return { o };
  const answer = g.answers.shift();
  entry.answered = answer === undefined ? 'NOTHING WAS PREPARED' : answer;
  return { o, answer };
};
dialog.showMessageBox = async (a, b) => {
  const { o, answer } = ask('message', a, b);
  const i = o.buttons?.indexOf(answer) ?? -1;
  return { response: i >= 0 ? i : (o.cancelId ?? 0), checkboxChecked: false };
};
dialog.showOpenDialog = async (a, b) => {
  const { answer } = ask('open', a, b);
  return answer ? { canceled: false, filePaths: [answer] } : { canceled: true, filePaths: [] };
};
dialog.showSaveDialog = async (a, b) => {
  const { answer } = ask('save', a, b);
  return answer ? { canceled: false, filePath: answer } : { canceled: true, filePath: '' };
};
dialog.showErrorBox = (title, message) => { g.asked.push({ kind: 'error box', title, message }); };
shell.openExternal = async (url) => { g.opened.push(url); };
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, fn) => handle(channel, async (...args) => {
  g.busy += 1;
  try { return await fn(...args); } finally { g.busy -= 1; if (channel === 'lila:writeRecovery') g.copies += 1; }
});
const on = ipcMain.on.bind(ipcMain);
ipcMain.on = (channel, fn) => on(channel, channel === 'lila:setDirty' ? (e, v) => { g.dirty = v; fn(e, v); } : fn);
app.on('web-contents-created', (_e, wc) => wc.on('dom-ready', () => {
  if (wc.getURL().startsWith('lila://')) void wc.executeJavaScript(process.env.CLASSIC_PAGE).catch((e) => console.error('classic page setup', e));
}));
`;

/**
 * The autosave timer (5 s, `AUTOGUARDADO_MS`) is held until the script fires it, so the copy is
 * written at the same point of every run. `__realTimers` lets the timer run by itself.
 */
function holdAutosave() {
  const real = window.setTimeout.bind(window);
  const clear = window.clearTimeout.bind(window);
  const held = new Map();
  let id = 0;
  window.setTimeout = (fn, ms, ...args) => {
    if (ms !== 5000 || window.__realTimers) return real(fn, ms, ...args);
    held.set(id -= 1, () => fn(...args));
    return id;
  };
  window.clearTimeout = (handle) => (handle < 0 ? void held.delete(handle) : clear(handle));
  window.__autosave = () => {
    const due = [...held.values()];
    held.clear();
    for (const fn of due) fn();
    return due.length;
  };
}

// --- one app and its folders -----------------------------------------------------------------------

/** A temporary folder of its own: `files/` for the person's, `data/` for the profile. */
class Desk {
  constructor(record, part, root) {
    this.record = record;
    this.part = part;
    this.root = join(root, part);
    this.files = join(this.root, 'files');
    this.data = join(this.root, 'data');
    mkdirSync(this.files, { recursive: true });
    mkdirSync(this.data);
    this.hook = join(root, 'hook.cjs');
    this.names = new Map();
    this.ids = new Map();
    this.disk = new Map();
    this.menuSeen = '';
  }

  path(...p) { return join(this.files, ...p); }

  /** Starts the app of `checkout` on this profile and returns the session that drives it. */
  async launch({ args = [], answers = [], checkout = ROOT } = {}) {
    const core = process.env.PLAYWRIGHT_CORE;
    const { _electron } = core === undefined ? await import('playwright-core') : await import(pathToFileURL(core).href);
    this.checkout = checkout;
    this.env = {
      ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('LILA_'))),
      TZ: 'UTC', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', LANGUAGE: 'en_US',
      CLASSIC_ANSWERS: JSON.stringify(answers),
      CLASSIC_PAGE: `(${pageSetup})(${EPOCH}); (${holdAutosave})(); true`,
    };
    const electron = await _electron.launch({ executablePath: ELECTRON, args: this.argv(args), env: this.env, locale: 'en-US' });
    const process_ = electron.process();
    const page = await electron.firstWindow();
    page.setDefaultTimeout(60_000);
    const app = { electron, page, process: process_, events: [], errors: [], chooser: null, download: null, gone: new Promise((done) => process_.once('exit', done)) };
    page.on('pageerror', (e) => app.errors.push(e.message));
    page.on('filechooser', () => app.events.push('file chooser'));
    page.on('download', (d) => app.events.push(`download ${d.suggestedFilename()}`));
    page.on('popup', () => app.events.push('popup'));
    await page.waitForFunction(() => window.__autosave !== undefined && document.querySelector('.djs-container') !== null, undefined, { timeout: 120_000 });
    this.app = app;
    const s = new Session(this.record, this.part, app, this.files);
    s.names = this.names;
    s.desk = this;
    s.more = () => this.more();
    this.session = s;
    return s;
  }

  argv(args) { return ['-r', this.hook, join(this.checkout, 'apps/desktop'), '--no-sandbox', `--user-data-dir=${this.data}`, ...args]; }

  /** A second launch while the app runs, as a double click in the system does. */
  async again(...args) {
    const child = spawn(ELECTRON, this.argv(args), { env: this.env, stdio: 'ignore' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    await new Promise((done) => child.once('exit', done));
    clearTimeout(timer);
  }

  main(fn, arg) { return this.app.electron.evaluate(fn, arg); }

  /** Every file of the person's, and at the top of the profile what the app keeps or an export could leave. */
  scan() {
    const found = new Map();
    const walk = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) { walk(path); continue; }
        add(path, relative(this.root, path));
      }
    };
    const add = (path, name) => {
      try {
        const info = statSync(path);
        const bytes = readFileSync(path);
        // The window's place is saved whenever the system moves it: only the rest of `estado.json` counts.
        const mark = name === 'data/estado.json'
          ? JSON.stringify(Desk.content(name, bytes))
          : `${info.ino} ${info.mtimeMs} ${createHash('sha256').update(bytes).digest('hex')}`;
        found.set(name, { bytes, mark });
      } catch (e) { if (e.code !== 'ENOENT') throw e; }
    };
    walk(this.files);
    for (const name of readdirSync(this.data)) if (/^(recovery|estado)|\.(svg|png|pdf|docx|html|csv|xlsx|lila|bpmn)$/i.test(name)) add(join(this.data, name), `data/${name}`);
    return found;
  }

  static content(name, bytes) {
    if (name.startsWith('data/estado.json')) {
      // Where the window was is not about files.
      const { window: _, ...state } = JSON.parse(strFromU8(bytes));
      return state;
    }
    if (name === 'data/recovery-source.json') {
      const { files, project, ...rest } = JSON.parse(strFromU8(bytes));
      return { ...rest, project: /^[0-9a-f]{64}$/.test(project) ? 'a hash' : project, files: files?.map(([file]) => file).sort() };
    }
    if (bytes.length > 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) return unzipEntries(bytes);
    const head = Buffer.from(bytes.subarray(0, 8)).toString('latin1');
    // A printed PDF holds the moment it was made: its pages and their size are what is compared.
    if (head.startsWith('%PDF')) {
      const text = Buffer.from(bytes).toString('latin1');
      return { pdf: true, pages: text.match(/\/Type\s*\/Page\b/g)?.length, box: text.match(/\/MediaBox\s*\[[^\]]*\]/)?.[0] };
    }
    return textOrHash(bytes);
  }

  /** Waits until the app is idle: no call in flight, the autosave written, the files still. */
  async quiet() {
    const until = Date.now() + 30_000;
    const copies = await this.main(() => globalThis.__classic.copies);
    // A broken autosave never calls main: give up on it and let the step show what is missing.
    const fired = await this.app.page.evaluate(() => window.__autosave());
    let previous = '';
    let since = Date.now();
    for (;;) {
      const now = await this.main(() => { const g = globalThis.__classic; return { busy: g.busy, copies: g.copies, dirty: g.dirty }; });
      const files = [...this.scan()].map(([n, f]) => `${n} ${f.mark}`).join('\n');
      const copied = now.copies >= copies + fired || Date.now() > until - 27_000;
      const cleared = now.dirty || !existsSync(join(this.data, 'recovery.lila')) || Date.now() > until - 27_000;
      if (files !== previous || now.busy > 0 || !copied || !cleared) since = Date.now();
      else if (Date.now() - since >= 400) return now;
      previous = files;
      if (Date.now() > until) throw new Error('the app did not become idle');
      await new Promise((done) => setTimeout(done, 50));
    }
  }

  /** What the desktop adds to the state of the window. */
  async more() {
    const { dirty } = await this.quiet();
    // Where the focus is after a save depends on how long the save took (the window is inert
    // meanwhile): it is not compared there, and it is let go so the next step starts the same.
    const focus = this.saving ? { focus: 'not compared after a save' } : {};
    if (this.saving) await this.app.page.evaluate(() => document.activeElement?.blur?.());
    const main = await this.main(({ BrowserWindow, Menu }) => {
      const items = (menu, path) => menu.items.flatMap((i) => (i.type === 'separator' ? [] : [
        `${path}${i.label}${i.enabled ? '' : ' (off)'}${i.sublabel ? ` [${i.sublabel}]` : ''}`,
        ...(i.submenu && !['Edit', 'Window'].includes(i.label) ? items(i.submenu, `${path}${i.label} › `) : []),
      ]));
      const win = BrowserWindow.getAllWindows()[0];
      return { menu: items(Menu.getApplicationMenu(), ''), title: win.getTitle(), asked: globalThis.__classic.asked, opened: globalThis.__classic.opened, windows: BrowserWindow.getAllWindows().length };
    });
    const welcome = await this.app.page.evaluate(() => {
      const el = document.querySelector('.bienvenida');
      if (el === null) return null;
      return {
        recents: [...el.querySelectorAll('.bienvenida-recientes button')].map((b) => `${b.querySelector('strong').textContent} [${b.querySelector('small').textContent}]`),
        examples: el.querySelectorAll('.bienvenida-ejemplos button').length,
      };
    });
    const found = this.scan();
    const written = {};
    for (const [name, file] of found) {
      if (this.disk.get(name)?.mark !== file.mark) written[name] = Desk.content(name, file.bytes);
    }
    const removed = [...this.disk.keys()].filter((name) => !found.has(name)).sort();
    this.found = found;
    const menu = JSON.stringify(main.menu);
    this.menuNow = menu;
    if (menu === this.menuSeen) delete main.menu;
    return { ...main, ...focus, ...this.noted, dirty, welcome, written, removed, tree: [...found.keys()].sort() };
  }

  /** Every step starts with nothing asked and compares the disk with how the last one left it. */
  async begin(answers) {
    await this.main((_e, list) => { const g = globalThis.__classic; g.asked.length = 0; g.opened.length = 0; g.answers = list; }, answers);
  }

  /** Paths and ids made by the main process, which the page's seed does not reach, as stable names. */
  stable(value) {
    const text = JSON.stringify(value)
      .split(this.root).join('<work>')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
        if (!this.ids.has(id)) this.ids.set(id, `<id ${this.ids.size + 1}>`);
        return this.ids.get(id);
      })
      .replace(/\b20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, (t) => (t.startsWith('2026-09-14T12') ? '<now>' : '<time>'))
      .replace(/\b[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d\d\s?[AP]M|\b\d{1,2} [a-z]{3}\.? \d{4}, \d{1,2}:\d\d(\s?[ap]\.\s?m\.)?/g, '<when>');
    return JSON.parse(text);
  }

  /** Kills the process, as a crash or a power cut would. */
  async kill() {
    this.app.process.kill('SIGKILL');
    await this.app.gone;
  }

  async close() {
    if (this.app === undefined || this.app.process.exitCode !== null || this.app.process.signalCode !== null) return;
    await this.kill();
  }
}

/**
 * One step: the dialogs it may raise are answered from `answers`, in order, and `expect` says what it
 * is for. An answer that no dialog took, or a dialog that found none, is not met.
 */
async function step(s, name, action, { answers = [], expect, busy } = {}) {
  const desk = s.desk;
  desk.noted = {};
  // What the script itself wrote since the last step is not the app's.
  desk.disk = desk.scan();
  desk.saving = answers.includes('Save') || name.includes('Save and continue');
  await desk.begin(answers);
  const check = (after, before) => {
    if (after.asked.some((a) => a.answered === 'NOTHING WAS PREPARED')) return 'a dialog the step does not expect';
    const taken = after.asked.filter((a) => 'answered' in a).length;
    if (taken !== answers.length) return `${taken} dialogs answered, ${answers.length} expected`;
    return expect?.(after, before);
  };
  const after = await s.step(name, action, { expect: check, busy });
  desk.disk = desk.found;
  desk.menuSeen = desk.menuNow;
  return after;
}

// --- what a step does and expects ------------------------------------------------------------------

/** Clicks an item of the native menu, by its labels. */
const menu = (s, ...labels) => () => (s.desk.saving ||= labels.at(-1).startsWith('Save'), s.desk.main(({ Menu }, path) => {
  let items = Menu.getApplicationMenu().items;
  let item;
  for (const label of path) {
    item = items.find((i) => i.label === label);
    if (item === undefined) throw new Error(`no menu item ${path.join(' › ')}`);
    items = item.submenu?.items;
  }
  if (!item.enabled) throw new Error(`the menu item ${path.join(' › ')} is off`);
  item.click();
}, labels));
const file = (s, label) => menu(s, 'File', label);
const save = (s) => file(s, 'Save project');
const saveAs = (s) => file(s, 'Save as…');
const saveFolder = (s) => file(s, 'Save as folder…');
const recent = (s, name) => menu(s, 'File', 'Open recent', name);
const welcome = (s, text) => () => s.page.click(`.bienvenida button:has(strong:text-is("${text}"))`);
const button = (s, text) => () => s.page.click(`dialog[open] button:text-is("${text}")`);

const all = (...checks) => (a, b) => checks.map((c) => c(a, b)).find((r) => r !== true && r !== undefined) ?? true;
const unsaved = (a) => a.file.endsWith('Unsaved') || `“${a.file}” instead of Unsaved`;
const saved = (a) => a.file.endsWith('· Saved') || `“${a.file}” instead of Saved`;
const has = (text) => (a) => a.canvas.some((l) => l.includes(text)) || `“${text}” is not on the canvas`;
const asked = (text) => (a) => a.asked.some((q) => JSON.stringify(q).includes(text)) || `nothing asked “${text}”`;
const notAsked = (a) => a.asked.length === 0 || 'a dialog';
const question = (a) => a.dialogs.length === 1 || 'no question';
const answered = (a) => a.dialogs.length === 0 || 'the dialog is still there';
const said = (text) => (a) => [...a.live, a.status].some((t) => t.includes(text)) || `“${text}” is not said`;
const welcomed = (a) => a.welcome !== null || 'no welcome screen';
const open = (a) => a.welcome === null || 'still on the welcome screen';
const project = (name) => (a) => a.project === name || `project “${a.project}” instead of “${name}”`;
/** The files of the person's (not the profile's) that the step wrote. */
const person = (a) => Object.keys(a.written).filter((f) => f.startsWith('files/')).sort();
const nothing = (a) => person(a).length === 0 || `wrote ${person(a)}`;
const wrote = (...names) => (a) => names.every((n) => `files/${n}` in a.written) || `wrote ${person(a)} instead of ${names}`;
const wroteOnly = (...names) => (a) => JSON.stringify(person(a)) === JSON.stringify(names.map((n) => `files/${n}`).sort()) || `wrote ${person(a)} instead of ${names}`;
/** `text` is in the entry `entry` of the file `name` as written by this step, or in the file itself. */
const holds = (name, entry, text) => (a) => {
  const written = a.written[name.startsWith('data/') ? name : `files/${name}`];
  const where = entry === null ? written : written?.[entry];
  return JSON.stringify(where ?? '').includes(text) || `“${text}” is not in ${name}${entry ? ` › ${entry}` : ''}`;
};
const copied = (entry, text) => holds('data/recovery.lila', entry, text);
const noCopy = (a) => !a.tree.includes('data/recovery.lila') || 'a recovery copy is left';
const hasCopy = (a) => a.tree.includes('data/recovery.lila') || 'no recovery copy';

const CHECKIN = 'processes/check-in/model.bpmn';
const MAP = 'maps/map-h0t3lm4pr00t.json';

async function ready(s, name = 'Task_Greet') {
  await s.page.waitForSelector(`.djs-container [data-element-id="${name}"]`);
}

/** Renames `Task_Greet` on the canvas. */
const rename = (s, name, id = 'Task_Greet') => step(s, `edit: ${name}`, async () => {
  await s.select(id);
  await s.key('F2'); await s.key('Control+a'); await s.type(name); await s.key('Enter');
}, { expect: all(has(name), unsaved) });

/** The catalog and nothing else: a new role. */
const addRole = (s, name) => step(s, `a new role, ${name}: the catalog only`, async () => {
  await file(s, 'Catalog…')();
  await s.page.selectOption('dialog[open] select[aria-label="Type of the new object"]', 'role');
  await s.page.fill('dialog[open] input[aria-label="Name of the new object"]', name);
  await button(s, 'Create')();
  await button(s, 'Close')();
}, { expect: all(unsaved, answered) });

/** The scenario and nothing else: a duplicate of it. */
const scenarioChange = (s) => step(s, 'a new scenario: the scenario only', async () => {
  await s.mode('Simulate');
  await s.page.click('.c5-escenario-boton');
  await s.page.click('.c5-escenario-acciones button:has-text("Duplicate")');
  await s.key('Enter');
}, { expect: unsaved });

/** A map and nothing else: a box moves. */
const moveMapBox = async (s) => {
  await step(s, 'the map', () => s.map('Hotel'), { expect: has('Guest stay') });
  await step(s, 'move a box: the map only', async () => { await s.select('n:node-pl4nn1ng0001'); await s.key('Shift+ArrowRight'); }, { expect: unsaved });
  await step(s, 'back to Check-in', () => s.tab('Check-in'), { expect: all(has('Task_Greet'), unsaved) });
};

/** A name typed in the panel and not left: it is not in the model yet. */
const halfType = (s, text) => step(s, `type “${text}” and leave it unfinished`, async () => {
  await s.select('Task_Greet');
  await s.page.locator('aside.panel input[placeholder="No name"]:visible').fill(text);
});

/** Another program writes the `.lila` or the folder's model: `change` edits the model's text. */
const outside = (path, change) => {
  if (statSync(path).isDirectory()) {
    const model = join(path, CHECKIN);
    writeFileSync(model, change(readFileSync(model, 'utf8')));
    return;
  }
  const files = unzipSync(readFileSync(path));
  files[CHECKIN] = strToU8(change(strFromU8(files[CHECKIN])));
  writeFileSync(`${path}.other`, zipSync(files));
  renameSync(`${path}.other`, path);
};
const retitle = (from, to) => (xml) => xml.replace(`name="${from}"`, `name="${to}"`);

/** A `.lila` unzipped into a project folder. */
function unzipTo(lila, folder) {
  for (const [name, bytes] of Object.entries(unzipSync(readFileSync(lila)))) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), bytes);
  }
}

// --- the parts -------------------------------------------------------------------------------------

/** The welcome screen: its three actions, closed and answered, the gallery and the recents. */
async function welcomeScreen(desk) {
  let s = await desk.launch();
  await step(s, 'a first launch', async () => {}, { expect: all(welcomed, notAsked) });
  await step(s, 'welcome: Open project (.lila), closed', welcome(s, 'Open project (.lila)…'), { answers: [null], expect: all(welcomed, asked('openFile'), nothing) });
  await step(s, 'welcome: Open project folder, closed', welcome(s, 'Open project folder'), { answers: [null], expect: all(welcomed, asked('openDirectory'), nothing) });
  await step(s, 'welcome: New process, closed', welcome(s, 'New process'), { answers: [null], expect: all(welcomed, nothing) });
  mkdirSync(desk.path('occupied'));
  writeFileSync(desk.path('occupied', 'model.bpmn'), readFileSync(desk.path('import.bpmn')));
  await step(s, 'welcome: New process in an occupied folder', welcome(s, 'New process'), { answers: [desk.path('occupied')], expect: all(welcomed, nothing) });
  mkdirSync(desk.path('new-folder'));
  await step(s, 'welcome: New process', welcome(s, 'New process'), { answers: [desk.path('new-folder')], expect: all(open, saved, wrote('new-folder/model.bpmn')) });
  await desk.kill();

  // A project folder given by its `model.bpmn`, as a double click does.
  s = await desk.launch({ args: [desk.path('new-folder', 'model.bpmn')] });
  // A new process is an empty canvas: the project's name says that it opened.
  await step(s, 'launched with the model of a project folder', async () => {}, { expect: all(open, project('My project'), saved, notAsked, nothing) });
  await step(s, 'save it in place', save(s), { expect: all(wrote('new-folder/model.bpmn'), saved, notAsked) });
  await desk.kill();

  s = await desk.launch();
  await step(s, 'launch again: the recent is listed', async () => {}, { expect: all(welcomed, (a) => a.welcome.recents.length === 1 || 'no recent') });
  await step(s, 'welcome: the recent', () => s.page.click('.bienvenida-recientes button'), { expect: all(open, saved, notAsked) });
  await desk.kill();

  s = await desk.launch();
  await step(s, 'welcome: an example from the gallery', welcome(s, 'Restaurant order'), { expect: all(open, saved, nothing, notAsked) });
  await step(s, 'save the example, closed', save(s), { answers: [null], expect: all(asked('save'), nothing) });
  await step(s, 'save the example', save(s), { answers: [desk.path('example.lila')], expect: all(wroteOnly('example.lila'), saved) });
  await desk.kill();

  s = await desk.launch();
  rmSync(desk.path('new-folder'), { recursive: true });
  await step(s, 'welcome: a recent that is gone', () => s.page.click('.bienvenida-recientes button:has(small:text("new-folder"))'), { expect: all(said('removed from recents'), welcomed, (a) => a.menu?.some((l) => l.includes('new-folder')) === false || 'still in the menu') });
}

/** A `.lila`: given by argument; save, "Save as", folder; each closed, failed and answered. */
async function lilaFile(desk) {
  const hotel = desk.path('hotel.lila');
  mkdirSync(desk.path('occupied'));
  writeFileSync(desk.path('occupied', 'model.bpmn'), readFileSync(desk.path('import.bpmn')));
  const s = await desk.launch({ args: [hotel] });
  await ready(s);
  await step(s, 'launched with a .lila', async () => {}, { expect: all(project('Hotel'), saved, open, notAsked, nothing) });
  await rename(s, 'First');
  await step(s, 'the keys of the menu, in the window: nothing is saved twice', async () => { await s.key('Control+s'); await s.key('Control+Shift+S'); }, { expect: all(notAsked, nothing, unsaved) });
  await step(s, 'Save project', save(s), { expect: all(wroteOnly('hotel.lila'), holds('hotel.lila', CHECKIN, 'First'), saved, noCopy, notAsked) });
  await halfType(s, 'Half described');
  await step(s, 'save with a value half typed', save(s), { expect: all(holds('hotel.lila', CHECKIN, 'Half described'), saved) });
  await addRole(s, 'Porter');
  await step(s, 'Save as, closed, after a catalog change', saveAs(s), { answers: [null], expect: all(asked('save'), nothing, unsaved, hasCopy) });
  await step(s, 'Save the catalog change', save(s), { expect: all(wroteOnly('hotel.lila'), holds('hotel.lila', null, 'Porter'), saved) });
  await moveMapBox(s);
  await step(s, 'Save as, closed, after a map change', saveAs(s), { answers: [null], expect: all(nothing, unsaved, hasCopy) });
  await step(s, 'Save the map change', save(s), { expect: all(wroteOnly('hotel.lila'), saved) });
  await rename(s, 'Second');
  await step(s, 'Save as a new .lila', saveAs(s), { answers: [desk.path('other')], expect: all(wroteOnly('other.lila'), holds('other.lila', CHECKIN, 'Second'), holds('other.lila', MAP, 'n0t3l4b3l001'), saved) });
  await rename(s, 'Third');
  await step(s, 'Save writes the new file', save(s), { expect: all(wroteOnly('other.lila'), saved) });
  await rename(s, 'Fourth');
  await step(s, 'Save as folder, closed', saveFolder(s), { answers: [null], expect: all(asked('openDirectory'), nothing, unsaved) });
  await step(s, 'Save as folder, into an occupied one', saveFolder(s), { answers: [desk.path('occupied')], expect: all(nothing, unsaved, (a) => a.status.includes('occupied') || a.live.length > 0 || 'no notice') });
  await step(s, 'Save after the failed Save as: the open file', save(s), { expect: all(wroteOnly('other.lila'), holds('other.lila', CHECKIN, 'Fourth'), saved, notAsked) });
  mkdirSync(desk.path('folder'));
  await step(s, 'Save as folder', saveFolder(s), { answers: [desk.path('folder')], expect: all(wrote(`folder/${CHECKIN}`, `folder/${MAP}`, 'folder/processes/billing/model.bpmn'), holds(`folder/${CHECKIN}`, null, 'Fourth'), saved) });
  await rename(s, 'Fifth');
  await step(s, 'Save writes the folder', save(s), { expect: all(wrote(`folder/${CHECKIN}`), holds(`folder/${CHECKIN}`, null, 'Fifth'), saved) });
  await step(s, 'Billing', () => s.tab('Billing'), { expect: has('Issue invoice') });
  await step(s, 'delete a process', async () => { await s.page.click('button[aria-label="Delete process Billing"]'); await s.page.click('dialog[open] button.primario'); }, { expect: all(unsaved, answered) });
  // The writer keeps the folder of a deleted process and removes the file of a deleted map or object.
  await step(s, 'Save after deleting a process', save(s), { expect: all(saved, wrote('folder/lila-project.json'), (a) => !JSON.stringify(a.written['files/folder/lila-project.json']).includes('billing') || 'still listed') });
  await step(s, 'the second map', () => s.map('Back office'), {});
  await step(s, 'delete the map', async () => { await s.page.click('button[aria-label^="Delete map"]'); await s.page.click('dialog[open] button.primario'); }, { expect: all(unsaved, answered) });
  await step(s, 'Save: the folder loses the map', save(s), { expect: all(saved, (a) => a.removed.some((f) => f.startsWith('files/folder/maps/')) || 'the file of the map is still there') });

  await step(s, 'delete the unused role', async () => {
    await file(s, 'Catalog…')();
    await s.page.click('dialog[open] button.catalogo-objeto:has(.nombre:text-is("Porter"))');
    await s.page.click('dialog[open] button[aria-label="Delete Porter"]');
    await button(s, 'Close')();
  }, { expect: all(unsaved, answered) });
  await step(s, 'Save: the folder loses the role', save(s), { expect: all(saved, (a) => a.removed.some((f) => f.startsWith('files/folder/catalog/role/')) || 'the file of the role is still there') });

  // A file that cannot be written.
  await step(s, 'open the .lila again (in-window File menu)', () => s.menu('Open project file (.lila)…'), { answers: [desk.path('other.lila')], expect: all(has('Fourth'), saved) });
  chmodSync(desk.path('other.lila'), 0o444);
  await rename(s, 'Refused');
  await step(s, 'save a read-only file', save(s), { expect: all(nothing, unsaved, hasCopy, said('E-SOLO-LECTURA')) });
  await step(s, 'New with a file that cannot be written: asked', file(s, 'New project'), { expect: question });
  await step(s, 'Save and continue, and the save fails: nothing is left', button(s, 'Save and continue'), { expect: all(question, has('Refused'), unsaved, nothing, notAsked, hasCopy) });
  await step(s, 'and Cancel', button(s, 'Cancel'), { expect: all(answered, has('Refused'), unsaved) });
  chmodSync(desk.path('other.lila'), 0o644);
  await step(s, 'save it once it can be written', save(s), { expect: all(wroteOnly('other.lila'), saved) });

  // Changed outside, with nothing unsaved and with work to lose.
  await step(s, 'changed outside: it reloads', async () => outside(desk.path('other.lila'), retitle('Refused', 'Outside one')), { expect: all(has('Outside one'), saved) });
  await rename(s, 'Mine');
  await step(s, 'changed outside with unsaved work: told', async () => outside(desk.path('other.lila'), retitle('Outside one', 'Outside two')), { expect: all(said('changed outside'), has('Mine'), unsaved, notAsked) });
  await step(s, 'Keep mine', () => s.page.click('footer .cambio-externo button:text-is("Keep mine")'), { expect: all(has('Mine'), unsaved) });
  await step(s, 'save over it: refused', save(s), { expect: all(nothing, unsaved, said('E-CAMBIO-EXTERNO')) });
  await step(s, 'Reload from the error', () => s.page.click('footer .error button:text-is("Reload")'), { expect: all(has('Outside two'), saved) });
  await rename(s, 'Mine again');
  await step(s, 'changed outside again', async () => outside(desk.path('other.lila'), retitle('Outside two', 'Outside three')), { expect: all(said('changed outside'), has('Mine again')) });
  await step(s, 'Reload from the notice', () => s.page.click('footer .cambio-externo button:text-is("Reload")'), { expect: all(has('Outside three'), saved, notAsked, (a) => a.focus.startsWith('svg') || `the focus is on ${a.focus}`) });
}

/** Every door to another project: each with its dialog closed, its question and its failures. */
async function doors(desk) {
  const hotel = desk.path('hotel.lila');
  unzipTo(hotel, desk.path('folder'));
  const s = await desk.launch();
  await step(s, 'welcome: Open project folder', welcome(s, 'Open project folder'), { answers: [desk.path('folder')], expect: all(open, project('Hotel'), saved) });
  await ready(s);
  await rename(s, 'In folder');
  await step(s, 'Save writes the folder in place', save(s), { expect: all(wrote(`folder/${CHECKIN}`), holds(`folder/${CHECKIN}`, null, 'In folder'), saved) });
  await step(s, 'folder changed outside: it reloads', async () => outside(desk.path('folder'), retitle('In folder', 'Folder outside')), { expect: all(has('Folder outside'), saved) });

  await rename(s, 'Mine in folder');
  await step(s, 'folder changed outside with unsaved work: told', async () => outside(desk.path('folder'), retitle('Folder outside', 'Folder other')), { expect: all(said('changed outside'), has('Mine in folder'), unsaved, notAsked) });
  await step(s, 'folder: Keep mine', () => s.page.click('footer .cambio-externo button:text-is("Keep mine")'), { expect: all(has('Mine in folder'), unsaved) });
  await step(s, 'folder: save over the other model, refused', save(s), { expect: all(nothing, unsaved, said('E-CAMBIO-EXTERNO')) });
  await step(s, 'folder: Reload from the error', () => s.page.click('footer .error button:text-is("Reload")'), { expect: all(has('Folder other'), saved) });

  await rename(s, 'Mine again');
  await step(s, 'a scenario file of the folder changed outside', async () => {
    const scenario = desk.path('folder', 'processes', 'check-in', 'as-is.scenario.json');
    writeFileSync(scenario, readFileSync(scenario, 'utf8').replace('"seed": 42', '"seed": 4242'));
  }, { expect: all(has('Mine again'), unsaved) });
  await step(s, 'folder: save over the other scenario, refused', save(s), { expect: all(nothing, unsaved, said('E-CAMBIO-EXTERNO')) });
  await step(s, 'folder: Reload after the scenario', () => s.page.click('footer button:text-is("Reload") >> nth=0'), { expect: saved });

  await rename(s, 'Kept');
  const doorsOf = [
    ['New project', file(s, 'New project')],
    ['Open project…', file(s, 'Open project…')],
    ['Open project file', file(s, 'Open project file (.lila)…')],
    ['Import BPMN…', file(s, 'Import BPMN…')],
    ['Open recent', recent(s, 'Hotel')],
    ['the in-window New', () => s.menu('New project')],
    ['the in-window Open', () => s.menu('Open project…')],
    ['the in-window Import', () => s.menu('Import BPMN…')],
    ['the in-window Open recent', async () => {
      await s.page.click('details.menu-archivo > summary');
      await s.page.click('details.menu-archivo-reciente > summary');
      await s.page.click('details.menu-archivo-reciente button[title]');
    }],
    ['a second launch with a file', () => desk.again(hotel)],
  ];
  for (const [name, action] of doorsOf) {
    await step(s, `${name} with unsaved work: asked`, action, { expect: all(question, notAsked, nothing) });
    await step(s, `${name}: Cancel`, button(s, 'Cancel'), { expect: all(answered, has('Kept'), unsaved, notAsked, nothing) });
  }
  // Discard, and then the system's dialog closed: the work is still there.
  for (const [name, action] of [['New project', file(s, 'New project')], ['Open project…', file(s, 'Open project…')], ['Import BPMN…', file(s, 'Import BPMN…')]]) {
    await step(s, `${name}: asked`, action, { expect: question });
    await step(s, `${name}: Discard, then the dialog closed`, button(s, 'Discard'), { answers: [null], expect: all(answered, has('Kept'), unsaved, nothing) });
  }
  await step(s, 'Open: asked again', file(s, 'Open project…'), { expect: question });
  await step(s, 'Open: Save and continue, the open closed', button(s, 'Save and continue'), { answers: [null], expect: all(holds(`folder/${CHECKIN}`, null, 'Kept'), saved, has('Kept')) });

  // Files that do not open leave the one on screen, which Save still writes.
  for (const bad of ['unreadable.lila', 'broken.lila']) {
    await step(s, `open ${bad}`, file(s, 'Open project file (.lila)…'), { answers: [desk.path(bad)], expect: all(project('Hotel'), has('Kept'), (a) => a.status !== '' && nothing(a)) });
    await rename(s, `After ${bad}`);
    await step(s, `save after ${bad}`, save(s), { expect: all(wrote(`folder/${CHECKIN}`), (a) => person(a).every((f) => f.startsWith('files/folder/')) || `wrote ${person(a)}`, saved) });
    await step(s, `back to the name after ${bad}`, async () => { await s.key('Control+z'); await save(s)(); }, { expect: saved });
    await rename(s, 'Kept');
    await step(s, `save Kept after ${bad}`, save(s), { expect: saved });
  }
  await step(s, 'open lossy.lila', file(s, 'Open project file (.lila)…'), { answers: [desk.path('lossy.lila')], expect: all(has('Greet guest'), saved) });
  await step(s, 'save it: would lose something', save(s), { expect: all(question, nothing) });
  await step(s, 'save it: Cancel', button(s, 'Cancel'), { expect: all(answered, nothing) });
  await step(s, 'save it: asked', save(s), { expect: question });
  await step(s, 'save it: accept', () => s.page.click('dialog[open] .acciones .primario'), { expect: all(wroteOnly('lossy.lila'), saved) });
  await step(s, 'open problems.lila', file(s, 'Open project file (.lila)…'), { answers: [desk.path('problems.lila')], expect: all(saved, said('map-br0k3n')) });
  await step(s, 'Open project… with the folder', file(s, 'Open project…'), { answers: [desk.path('folder')], expect: all(has('Kept'), saved) });
  await step(s, 'Open recent: the lila', recent(s, 'Hotel'), { expect: saved });

  // The second launch with nothing to lose.
  await step(s, 'a second launch with the .lila', () => desk.again(hotel), { expect: all(has('Greet guest'), saved) });
  await step(s, 'a second launch with no file', () => desk.again(), { expect: all(has('Greet guest'), saved) });
}

/** A loose `.bpmn`, and what Import BPMN… brings in: `.bpmn` loose, `.xml` as a project with no file. */
async function looseDiagrams(desk) {
  const loose = desk.path('loose', 'sales.bpmn');
  mkdirSync(desk.path('loose'));
  writeFileSync(loose, readFileSync(desk.path('import.bpmn')));
  writeFileSync(desk.path('loose', 'model.bpmn'), 'Somebody else’s file.\n');
  writeFileSync(desk.path('foreign.xml'), readFileSync(desk.path('import.bpmn')));
  writeFileSync(desk.path('not.bpmn'), 'This is not BPMN.\n');
  const s = await desk.launch({ args: [loose] });
  await ready(s, 'Task_Close');
  await step(s, 'launched with a loose .bpmn', async () => {}, { expect: all(saved, open, notAsked, nothing) });
  await rename(s, 'Loose one', 'Task_Close');
  await step(s, 'save a loose diagram: that file only', save(s), { expect: all(wroteOnly('loose/sales.bpmn'), holds('loose/sales.bpmn', null, 'Loose one'), saved, notAsked) });
  await step(s, 'loose file changed outside: it reloads', async () => writeFileSync(loose, retitle('Loose one', 'Loose outside')(readFileSync(loose, 'utf8'))), { expect: all(has('Loose outside'), saved) });
  await rename(s, 'Loose mine', 'Task_Close');
  const elsewhere = (from, to) => async () => writeFileSync(loose, retitle(from, to)(readFileSync(loose, 'utf8')));
  await step(s, 'loose file changed outside with unsaved work: told', elsewhere('Loose outside', 'Loose other'), { expect: all(said('changed outside'), has('Loose mine'), unsaved, notAsked) });
  await step(s, 'loose: Reload', () => s.page.click('footer .cambio-externo button:text-is("Reload")'), { expect: all(has('Loose other'), saved) });
  await step(s, 'loose file changed back', elsewhere('Loose other', 'Loose outside'), { expect: all(has('Loose outside'), saved) });
  await scenarioChange(s);
  await step(s, 'save: the scenario is not written and it stays Unsaved', save(s), { expect: all(wroteOnly('loose/sales.bpmn'), unsaved) });
  await step(s, 'Save as, closed', saveAs(s), { answers: [null], expect: all(nothing, unsaved) });
  await step(s, 'Save as a .lila', saveAs(s), { answers: [desk.path('sales.lila')], expect: all(wroteOnly('sales.lila'), saved) });

  await step(s, 'Import BPMN…, closed', file(s, 'Import BPMN…'), { answers: [null], expect: all(saved, nothing) });
  await step(s, 'Import a .bpmn', file(s, 'Import BPMN…'), { answers: [desk.path('import.bpmn')], expect: all(saved, nothing) });
  await rename(s, 'Imported', 'Task_Close');
  await step(s, 'save the imported .bpmn: in place', save(s), { expect: all(wroteOnly('import.bpmn'), saved) });
  await step(s, 'Import a file that is not BPMN', file(s, 'Import BPMN…'), { answers: [desk.path('not.bpmn')], expect: all(has('Imported'), saved, nothing, (a) => a.status !== '') });
  await step(s, 'Import an .xml', file(s, 'Import BPMN…'), { answers: [desk.path('foreign.xml')], expect: all(nothing, (a) => a.project === 'foreign' || a.project) });
  await rename(s, 'From XML', 'Task_Close');
  await step(s, 'New with a project never saved: asked', file(s, 'New project'), { expect: question });
  await step(s, 'Save and continue, the save dialog closed: nothing is left', button(s, 'Save and continue'), { answers: [null], expect: all(question, has('From XML'), unsaved, nothing, hasCopy) });
  await step(s, 'and Cancel', button(s, 'Cancel'), { expect: all(answered, has('From XML'), unsaved) });
  await step(s, 'save it, closed', save(s), { answers: [null], expect: all(asked('foreign.lila'), nothing, unsaved, hasCopy) });
  mkdirSync(desk.path('xml-folder'));
  await step(s, 'save it as a folder', saveFolder(s), { answers: [desk.path('xml-folder')], expect: all(wrote('xml-folder/model.bpmn'), saved, noCopy) });

  await step(s, 'a second launch with the loose .bpmn', () => desk.again(loose), { expect: all(has('Loose outside'), saved) });
  await step(s, 'a second process on the loose diagram', async () => {
    await s.page.click('button[aria-label="New process"]');
    await s.page.fill('dialog[open] input', 'Second');
    await s.page.click('dialog[open] button.primario');
  }, { expect: unsaved });
  await step(s, 'save two processes: asks where, closed', save(s), { answers: [null], expect: all(asked('save'), nothing, unsaved) });
}

/** The autosave copy, the process killed, and the next launch with each answer. */
async function recovery(desk, { writer }) {
  const hotel = desk.path('hotel.lila');
  let s = await desk.launch({ checkout: writer, args: [hotel] });
    await ready(s);
  await rename(s, 'Lost');
  await rename(s, 'Lost last');
  await addRole(s, 'Porter');
  await moveMapBox(s);
  await step(s, 'the copy holds everything', async () => {}, { expect: all(hasCopy, unsaved, nothing) });
  await desk.kill();

  // Start-up dialogs are answered from the environment: they come before the script can reach the app.
  s = await desk.launch({ answers: ['Restore'] });
  await ready(s);
  await startup(s, 'relaunch: restore the copy', ['Restore'], all(asked('Restore'), has('Lost last'), unsaved, hasCopy, nothing, open));
  await step(s, 'save the restored project, closed', save(s), { answers: [null], expect: all(asked('hotel.lila'), nothing, unsaved, hasCopy) });
  await step(s, 'save the restored project over its source', save(s), { answers: [hotel], expect: all(wroteOnly('hotel.lila'), holds('hotel.lila', CHECKIN, 'Lost last'), holds('hotel.lila', null, 'Porter'), saved, noCopy) });
  await desk.kill();

  s = await desk.launch({ checkout: writer, args: [hotel] });
  await ready(s);
  await rename(s, 'Thrown away');
  await desk.kill();
  s = await desk.launch({ answers: ['Discard'] });
  await startup(s, 'relaunch: discard the copy', ['Discard'], all(asked('Restore'), welcomed, noCopy, nothing));
  await desk.kill();

  // A source that is gone: told, and the work opens anyway.
  writeFileSync(desk.path('gone.lila'), readFileSync(hotel));
  s = await desk.launch({ checkout: writer, args: [desk.path('gone.lila')] });
  await ready(s);
  await rename(s, 'Orphan');
  await desk.kill();
  rmSync(desk.path('gone.lila'));
  s = await desk.launch({ answers: ['Restore'] });
  await ready(s);
  await startup(s, 'relaunch: the source is gone', ['Restore'], all(asked('gone.lila'), has('Orphan'), unsaved, hasCopy, nothing));
  await desk.kill();

  // A second crash before saving: the copy is still offered. Then a file given on the same launch.
  s = await desk.launch({ answers: ['Restore'], args: [hotel] });
  await ready(s);
  await startup(s, 'relaunch with a file: the copy wins', ['Restore'], all(has('Orphan'), unsaved, hasCopy, nothing));
  await step(s, 'discard it by opening the file', file(s, 'Open project file (.lila)…'), { expect: question });
  await step(s, 'discard it: Discard', button(s, 'Discard'), { answers: [hotel], expect: all(has('Lost last'), saved, noCopy) });

  // The timer by itself under steady editing: a copy is there before the editing stops.
  await s.page.evaluate(() => { window.__realTimers = true; });
  await step(s, 'edit every 2 s for 12 s with the real timer', async () => {
    const start = Date.now();
    for (let i = 1; i <= 6; i += 1) {
      await s.select('Task_Greet'); await s.key('F2'); await s.key('Control+a'); await s.type(`Steady ${i}`); await s.key('Enter');
      if (i < 6) await new Promise((done) => setTimeout(done, start + i * 2000 - Date.now()));
    }
    // Kept in the record, so that a timer re-armed on every change also differs by `--compare`.
    desk.noted = { copiedWhileEditing: existsSync(join(desk.data, 'recovery.lila')) };
    // Which change the copy held then depends on the clock: the record takes it once it holds the last.
    const last = () => {
      try { return strFromU8(unzipSync(readFileSync(join(desk.data, 'recovery.lila')))[CHECKIN]).includes('Steady 6'); } catch { return false; }
    };
    const until = Date.now() + 20_000;
    while (!last() && Date.now() < until) await new Promise((done) => setTimeout(done, 200));
  }, { expect: all((a) => a.copiedWhileEditing || 'no copy while the editing went on', hasCopy, copied(CHECKIN, 'Steady 6')) });
  await desk.kill();

  writeFileSync(join(desk.data, 'recovery.lila'), 'This is not a project.\n');
  s = await desk.launch({ answers: ['Restore'] });
  await startup(s, 'a copy that cannot be read', ['Restore'], all(welcomed, noCopy, nothing));
}

/** The first record of a launch that raised dialogs: they were answered from the environment. */
async function startup(s, name, answers, expect) {
  const desk = s.desk;
  const after = await s.step(name, async () => {}, { expect: (a) => {
    const taken = a.asked.filter((q) => 'answered' in q);
    if (taken.length !== answers.length) return `${taken.length} dialogs answered`;
    return expect(a);
  } });
  desk.disk = desk.found;
  desk.menuSeen = desk.menuNow;
  return after;
}

/** Closing and quitting, with each answer. */
async function closing(desk) {
  const hotel = desk.path('hotel.lila');
  const win = () => desk.main(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  const quit = () => desk.main(({ app }) => { setImmediate(() => app.quit()); });
  /** A close that ends the app: what was asked is read from a file the app writes on the way out. */
  const gone = async (s, name, action, answers, expect) => {
    await desk.begin(answers);
    const log = join(desk.root, 'asked.json');
    rmSync(log, { force: true });
    await desk.main(({ app }, path) => {
      app.once('quit', () => process.mainModule.require('fs').writeFileSync(path, JSON.stringify(globalThis.__classic.asked)));
    }, log);
    await action().catch(() => {});
    const ended = await Promise.race([desk.app.gone.then(() => true), new Promise((done) => setTimeout(() => done(false), 20_000))]);
    const found = desk.scan();
    const written = {};
    for (const [n, f] of found) if (desk.disk.get(n)?.mark !== f.mark) written[n] = Desk.content(n, f.bytes);
    const state = { closed: ended, asked: existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : [], written, removed: [...desk.disk.keys()].filter((n) => !found.has(n)).sort(), tree: [...found.keys()].sort() };
    desk.disk = found;
    desk.record.write(desk.part, name, { state });
    const taken = state.asked.filter((q) => 'answered' in q).length;
    const ok = !ended ? 'the app did not quit' : taken !== answers.length ? `${taken} dialogs answered, ${answers.length} expected` : expect(state);
    desk.record.check(desk.part, name, ok === true, ok);
    if (!ended) await desk.kill();
  };
  const launch = async (args = [hotel]) => { const s = await desk.launch({ args }); await ready(s, args[0].endsWith('.bpmn') ? 'Task_Close' : 'Task_Greet'); await step(s, 'launched', async () => {}, { expect: saved }); return s; };

  let s = await launch();
  await gone(s, 'close with nothing unsaved', win, [], all(nothing, noCopy));
  s = await launch();
  await gone(s, 'quit with nothing unsaved', quit, [], all(nothing, noCopy));

  s = await launch();
  await rename(s, 'Closing');
  await step(s, 'close with unsaved work: Cancel', win, { answers: ['Cancel'], expect: all(asked('Discard'), has('Closing'), unsaved, hasCopy, nothing) });
  await step(s, 'quit with unsaved work: Cancel', quit, { answers: ['Cancel'], expect: all(asked('Discard'), unsaved, hasCopy, nothing) });
  chmodSync(hotel, 0o444);
  await step(s, 'close: Save that fails', win, { answers: ['Save'], expect: all(asked('error'), unsaved, hasCopy, nothing) });
  chmodSync(hotel, 0o644);
  await gone(s, 'close with unsaved work: Discard', win, ['Discard'], all(nothing, noCopy));

  s = await launch();
  await rename(s, 'Saved on close');
  await gone(s, 'close with unsaved work: Save', win, ['Save'], all(holds('hotel.lila', CHECKIN, 'Saved on close'), noCopy));
  s = await launch();
  await rename(s, 'Saved on quit');
  await gone(s, 'quit with unsaved work: Save', quit, ['Save'], all(holds('hotel.lila', CHECKIN, 'Saved on quit'), noCopy));
  s = await launch();
  await rename(s, 'Quit and discard');
  await gone(s, 'quit with unsaved work: Discard', quit, ['Discard'], all(nothing, noCopy));
  s = await launch();
  await addRole(s, 'Closer');
  await gone(s, 'close after a catalog change only: Save', win, ['Save'], all(holds('hotel.lila', null, 'Closer'), noCopy));
  s = await launch();
  await moveMapBox(s);
  await gone(s, 'close after a map change only: Save', win, ['Save'], all(wrote('hotel.lila'), noCopy));
  s = await launch();
  await halfType(s, 'Half at close');
  await gone(s, 'close with a value half typed: Save', win, ['Save'], all(holds('hotel.lila', CHECKIN, 'Half at close'), noCopy));
  s = await launch();

  // Never saved: the save on closing asks where.
  writeFileSync(desk.path('foreign.xml'), readFileSync(desk.path('import.bpmn')));
  await step(s, 'a diagram with no file: import an .xml', file(s, 'Import BPMN…'), { answers: [desk.path('foreign.xml')], expect: (a) => a.project === 'foreign' || a.project });
  await rename(s, 'No file yet', 'Task_Close');
  await step(s, 'close: Save, then the save dialog closed', win, { answers: ['Save', null], expect: all(unsaved, hasCopy, nothing) });
  await gone(s, 'close: Save, then a new file', win, ['Save', desk.path('new.lila')], all(wrote('new.lila'), noCopy));

  // A loose diagram with a scenario change: only the diagram can be saved, so it stays open.
  writeFileSync(desk.path('loose.bpmn'), readFileSync(desk.path('import.bpmn')));
  s = await launch([desk.path('loose.bpmn')]);
  await scenarioChange(s);
  await step(s, 'close: Save writes the diagram only and stays', win, { answers: ['Save'], expect: all(wroteOnly('loose.bpmn'), unsaved, hasCopy, (a) => a.asked.length === 2 || 'no notice') });
  await gone(s, 'close: Discard', win, ['Discard'], noCopy);

  // Lossy: the save on closing raises the window's own question.
  s = await desk.launch({ args: [desk.path('lossy.lila')] });
  await ready(s);
  await step(s, 'launched with the lossy project', async () => {}, { expect: saved });
  await rename(s, 'Lossy close');
  await step(s, 'close: Save that would lose something', win, { answers: ['Save'], expect: all(question, nothing) });
  await step(s, 'close: that save cancelled', button(s, 'Cancel'), { expect: all(answered, unsaved, hasCopy, nothing) });
}

/** Every export of the native menu, closed, failed and written; printing and the other items. */
async function exporting(desk) {
  const s = await desk.launch({ args: [desk.path('hotel.lila')] });
  await ready(s);
  await step(s, 'launched', async () => {}, { expect: saved });
  mkdirSync(desk.path('out'));
  mkdirSync(desk.path('out', 'a-folder'));
  const kinds = [['Export diagram as SVG…', 'svg'], ['Export diagram as PNG…', 'png'], ['Export diagram as PDF…', 'pdf'], ['Export process document (Word)…', 'docx'], ['Export process document (HTML)…', 'html']];
  for (const [label, kind] of kinds) {
    await step(s, `${label} closed`, file(s, label), { answers: [null], expect: all(asked('save'), nothing, saved) });
    await step(s, `${label} fails`, file(s, label), { answers: [desk.path('out', 'a-folder')], expect: all(nothing, saved, (a) => a.live.length > 0 || 'no notice') });
    await step(s, label, file(s, label), { answers: [desk.path('out', `export.${kind}`)], expect: all(wroteOnly(`out/export.${kind}`), saved) });
  }
  await step(s, 'Print…', file(s, 'Print…'), { expect: all((a) => a.prints.length === 1 || 'nothing printed', nothing, notAsked) });
  for (const [kind, label] of [['csv', 'Export CSV'], ['xlsx', 'Export XLSX']]) {
    await step(s, `RACI: ${label}`, async () => { await file(s, 'RACI matrix…')(); await button(s, label)(); }, { answers: [desk.path('out', `raci.${kind}`)], expect: wroteOnly(`out/raci.${kind}`) });
    await step(s, `RACI: close after ${label}`, () => s.key('Escape'), { expect: answered });
  }
  await step(s, 'the map', () => s.map('Hotel'), { expect: has('Guest stay') });
  await step(s, 'export the map as SVG', file(s, 'Export diagram as SVG…'), { answers: [desk.path('out', 'map.svg')], expect: wroteOnly('out/map.svg') });
  await step(s, 'back to Check-in', () => s.tab('Check-in'), { expect: has('Greet guest') });

  for (const view of ['RACI matrix…', 'Tables…', 'Read as text…', 'Process tree…', 'Organization chart…', 'Risk register…', 'Risk heatmap…', 'Risk–control matrix…', 'Process card…', 'Repository summary']) {
    await step(s, `menu: ${view}`, file(s, view), { expect: (a) => a.dialogs.length === 1 || 'nothing opened' });
    await step(s, `close ${view}`, () => s.key('Escape'), { expect: answered });
  }
  await step(s, 'menu: Open map…', file(s, 'Open map…'), {});
  await step(s, 'close the list of maps', () => s.key('Escape'), {});
  await step(s, 'menu: Open the map', file(s, 'Open the map'), { expect: has('Guest stay') });
  await step(s, 'Check-in again', () => s.tab('Check-in'), { expect: has('Greet guest') });
  await addRole(s, 'Menu role');
  await step(s, 'menu: Undo last catalog change', file(s, 'Undo last catalog change'), {});
  await step(s, 'menu: Command palette', menu(s, 'View', 'Command palette'), { expect: question });
  await step(s, 'close the palette', () => s.key('Escape'), { expect: answered });
  await step(s, 'menu: Simulate', menu(s, 'View', 'Simulate'), { expect: (a) => a.mode === 'Simulate' || a.mode });
  await step(s, 'menu: Run simulation', menu(s, 'Simulation', 'Run simulation'), { expect: (a) => a.mode === 'Results' || a.mode });
  await step(s, 'menu: Model', menu(s, 'View', 'Model'), { expect: (a) => a.mode === 'Model' || a.mode });
  await step(s, 'menu: Documentation', menu(s, 'Help', 'Documentation'), { expect: (a) => a.opened.length === 1 || 'no page' });
  await step(s, 'menu: Report a problem…', menu(s, 'Help', 'Report a problem…'), {});
  await step(s, 'close the report', () => s.key('Escape'), {});
  await step(s, 'save before leaving', save(s), { expect: saved });
  await step(s, 'menu: Preferences…', file(s, 'Preferences…'), { expect: question });
  await step(s, 'Spanish', () => s.page.click('dialog.ajustes [role=radio]:has-text("Español")'), { expect: (a) => a.menu?.some((l) => l.startsWith('Archivo')) || 'the menu is still in English' });
  await step(s, 'close the preferences', () => s.key('Escape'), { expect: answered });
  await desk.kill();
  const again = await desk.launch();
  await step(again, 'the next launch keeps the language', async () => {}, { expect: all(welcomed, (a) => a.page.lang === 'es' || a.page.lang) });
}

export const PARTS = { welcome: welcomeScreen, lila: lilaFile, doors, loose: looseDiagrams, recovery, closing, exports: exporting };

// --- the script ------------------------------------------------------------------------------------

async function record({ out, parts, writer }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'classic-desktop-')));
  writeFileSync(join(root, 'hook.cjs'), HOOK);
  const lines = new Record(out);
  const started = Date.now();
  for (const part of parts) {
    const own = new Record(join(root, `${part}.jsonl`));
    const desk = new Desk(own, part, root);
    // Each line is written with the temporary folder and the main process's ids made stable.
    const write = own.write.bind(own);
    own.write = (p, name, data) => write(p, name, desk.stable(data));
    await writeFixtures(desk.files);
    desk.disk = desk.scan();
    try {
      await PARTS[part](desk, { writer });
    } catch (e) {
      lines.check(part, 'the part', false, desk.stable(e.message.split('\n')[0]));
    } finally {
      await desk.close();
      lines.append(own);
      console.log(`${part}: ${own.count} steps, at ${Math.round((Date.now() - started) / 1000)} s`);
    }
  }
  // Processes of a killed app may still be writing into its profile: that is not a failed run.
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch (e) { console.warn(`left ${root} behind: ${e.code}`); }
  return lines;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: 'string', default: 'classic-record-desktop.jsonl' }, part: { type: 'string', multiple: true }, compare: { type: 'boolean' }, 'recovery-from': { type: 'string' } },
  });
  if (values.compare) {
    if (positionals.length !== 2) throw new Error('usage: --compare a.jsonl b.jsonl');
    return compareFiles(positionals[0], positionals[1]);
  }
  const unknown = (values.part ?? []).filter((p) => !Object.hasOwn(PARTS, p));
  if (unknown.length > 0) throw new Error(`unknown part ${unknown}; the parts are ${Object.keys(PARTS).join(', ')}`);
  const writer = values['recovery-from'] === undefined ? ROOT : resolve(values['recovery-from']);
  if (!existsSync(join(writer, 'apps/desktop/dist/web/index.html')) || !existsSync(join(ROOT, 'apps/desktop/dist/main.js'))) {
    throw new Error('build the desktop app first (see the head of this file)');
  }
  const started = Date.now();
  const lines = await record({ out: resolve(values.out), parts: values.part ?? Object.keys(PARTS), writer });
  console.log(`${lines.count} steps in ${Math.round((Date.now() - started) / 1000)} s → ${values.out}`);
  for (const unmet of lines.unmet) console.error(`Not met: ${unmet}`);
  return lines.unmet.length > 0 ? 1 : 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
