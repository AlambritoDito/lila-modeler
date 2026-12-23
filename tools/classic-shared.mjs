/**
 * What the scripts that record Classic share (#1087; #1088 and #1089 import it): the browser, a
 * seeded clock and `crypto` in the page, the state of the window after a step, waiting until it
 * settles, the saved archive unzipped, the record and the comparison of two records.
 *
 * `playwright-core` is not a dependency of this repository: `PLAYWRIGHT_CORE` points at an installed
 * copy and `CHROME` at a headless Chrome.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { unzipSync } from 'fflate';

/** The instant `new Date()` gives in the page. */
export const EPOCH = Date.parse('2026-09-14T12:00:00Z');

export async function launchBrowser(args = []) {
  const core = process.env.PLAYWRIGHT_CORE;
  const { chromium } = core === undefined ? await import('playwright-core') : await import(pathToFileURL(core).href);
  return chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--no-sandbox', ...args] });
}

/**
 * Runs in the page before the app: stable ids and dates, no file pickers (so files go through
 * `<input type=file>` and saving downloads), a counter of prints, and `window.__holdWorker`, which
 * keeps a simulation run in progress for as long as it is true. Self-contained: it is serialised.
 * `__seed(n)` restarts the random sequence; the scripts call it before every step, so an id does not
 * depend on how many random numbers were taken before.
 */
export function pageSetup(epoch) {
  let state = 1;
  const next = () => { // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  window.__seed = (n) => { state = n | 0; };
  // Set by the script before a reload: the byte store of the kept entries does not open (#819).
  if (window.sessionStorage?.getItem('__noKept')) indexedDB.open = () => { throw new Error('blocked by the record'); };
  window.__said = [];
  const heard = new WeakMap();
  new MutationObserver(() => {
    for (const el of document.querySelectorAll('[role=status], [role=alert], [role=log], [aria-live]')) {
      const now = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (now === (heard.get(el) ?? '')) continue;
      heard.set(el, now);
      if (now !== '') window.__said.push(now);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
  Math.random = next;
  const fill = (view) => {
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(next() * 256);
    return view;
  };
  crypto.getRandomValues = fill;
  crypto.randomUUID = () => {
    const b = fill(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
  // `new Date()` is fixed; `Date.now()` advances, because debounces measure time with it.
  const Real = Date;
  const start = performance.now();
  const now = () => epoch + Math.round(performance.now() - start);
  window.Date = new Proxy(Real, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length === 0 ? [epoch] : args, newTarget),
    apply: () => new Real(epoch).toString(),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  });
  delete window.showOpenFilePicker;
  delete window.showSaveFilePicker;
  // The queue through which the system hands a file to the installed app: `__launch({ files })` does.
  Object.defineProperty(window, 'launchQueue', { value: { setConsumer: (consumer) => { window.__launch = consumer; } } });
  // Printing goes through an `about:blank` frame written in place, where this script does not run.
  window.__prints = [];
  window.print = () => { window.__prints.push('the window'); };
  const frame = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
    configurable: true,
    get() {
      const inner = frame.get.call(this);
      if (inner !== null) inner.print = () => { window.__prints.push(inner.document.title); };
      return inner;
    },
  });
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function postMessage(...args) {
    if (!window.__holdWorker) post.apply(this, args);
  };
}

/**
 * Runs in the page when a script asks for it: a stand-in for the file pickers of Chrome and Edge,
 * over files in memory. `__disk.save` and `__disk.open` are the names the next pickers answer, or
 * `null` when they are closed without choosing; `__disk.full` makes a write fail. Each question and
 * each write is told to `__event`, which the script provides.
 */
export function filePickers() {
  const disk = { files: {}, times: {}, save: null, open: null, full: false };
  const chosen = async (name) => {
    window.__event(name === null ? 'a file picker, closed' : `a file picker: ${name}`);
    if (name === null) throw new DOMException('closed', 'AbortError');
    return disk.handle(name);
  };
  disk.put = (name, bytes) => { disk.files[name] = bytes; disk.times[name] = (disk.times[name] ?? 0) + 1; };
  disk.handle = (name) => ({
    kind: 'file', name,
    getFile: async () => new File([disk.files[name] ?? ''], name, { lastModified: disk.times[name] ?? 0 }),
    queryPermission: async () => 'granted',
    createWritable: async () => {
      let bytes;
      return {
        write: async (data) => { if (disk.full) throw new Error('The disk is full.'); bytes = data; },
        close: async () => { disk.put(name, bytes); window.__event(`wrote ${name}`); },
        abort: async () => {},
      };
    },
  });
  window.__disk = disk;
  window.showSaveFilePicker = () => chosen(disk.save);
  window.showOpenFilePicker = async () => [await chosen(disk.open)];
}

/** A new profile with the app loaded; `events` collects what the page asked the browser for. */
export async function newApp(browser, url, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce', acceptDownloads: true, ...options });
  await context.addInitScript(pageSetup, EPOCH);
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  const app = { context, page, events: [], errors: [], chooser: null, download: null };
  page.on('pageerror', (e) => app.errors.push(e.message));
  page.on('filechooser', (chooser) => { app.chooser = chooser; app.events.push('file chooser'); });
  page.on('download', (download) => { app.download = download; app.events.push(`download ${download.suggestedFilename()}`); });
  page.on('popup', () => app.events.push('popup'));
  page.on('dialog', (dialog) => { app.events.push(`browser dialog ${dialog.type()}`); void dialog.accept(); });
  await page.goto(url);
  await page.waitForSelector('.djs-container', { timeout: 120_000 });
  return app;
}

/** The window as a person finds it after a step. Runs in the page; self-contained. */
export function readState() {
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const shown = (el) => el !== null && el.getClientRects().length > 0;
  const name = (el) => {
    const by = el.getAttribute('aria-labelledby');
    const label = el.getAttribute('aria-label')
      ?? (by && text(document.getElementById(by)))
      ?? '';
    return (label || text(el.closest('label') ?? el.labels?.[0]) || el.getAttribute('title') || el.getAttribute('placeholder') || text(el)).slice(0, 60);
  };
  const describe = (el) => {
    if (el === null || el === document.body) return 'body';
    const parts = [el.tagName.toLowerCase()];
    const role = el.getAttribute('role');
    if (role) parts.push(`role=${role}`);
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/)[0] : '';
    if (cls) parts.push(`.${cls}`);
    const element = el.closest('[data-element-id]')?.getAttribute('data-element-id');
    if (element) parts.push(`of ${element}`);
    if (el.tagName !== 'svg') parts.push(JSON.stringify(name(el)));
    if (el.matches('input, textarea, select')) parts.push(`value=${JSON.stringify(el.value)}`);
    if (el.closest('dialog')) parts.push('in dialog');
    return parts.join(' ');
  };
  const stage = [...document.querySelectorAll('.djs-container')].find(shown) ?? null;
  const elements = stage === null ? [] : [...stage.querySelectorAll('svg > g.viewport g.djs-element[data-element-id]')];
  const canvas = elements.map((g) => {
    const visual = g.querySelector(':scope > .djs-visual');
    const first = visual?.firstElementChild;
    const at = g.getAttribute('transform')?.match(/matrix\([^)]*?([-\d.e]+)[ ,]+([-\d.e]+)\)/);
    const where = at ? `${at[1]},${at[2]}` : (first?.getAttribute('d') ?? first?.getAttribute('points') ?? '');
    const size = first?.tagName === 'rect' ? `${first.getAttribute('width')}x${first.getAttribute('height')}` : '';
    const colour = first ? `${first.style.fill || first.getAttribute('fill')}/${first.style.stroke || first.getAttribute('stroke')}` : '';
    return `${g.getAttribute('data-element-id')} ${where} ${size} ${colour} ${text(visual)}`;
  });
  const button = (label) => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === label);
  const enabled = (b) => (b === undefined ? 'absent' : !b.disabled);
  const zoom = stage?.querySelector('svg > g.viewport')?.getAttribute('transform') ?? '';
  // What the app draws over the diagram (heat map, percentages, step labels, badges). Of the replay only
  // that its counters and highlights are there: what they say follows the clock.
  const overlays = stage === null ? [] : [...stage.querySelectorAll('.djs-overlay')].filter(shown).map((o) => {
    const said = o.querySelector('.lila-replay-contador') ? 'replay counter'
      : `${text(o)} ${[...o.querySelectorAll('input')].map((i) => i.value).join()}`;
    return `${o.closest('[data-container-id]')?.getAttribute('data-container-id')} ${said.trim()}`.trim();
  }).sort();
  const plain = ['djs-element', 'djs-shape', 'djs-connection', 'selected', 'hover'];
  const markers = elements.map((g) => [g.getAttribute('data-element-id'),
    [...g.classList].filter((c) => !plain.includes(c) && !c.startsWith('lila-replay-')).join(' ')])
    .filter(([, classes]) => classes !== '').map(([id, classes]) => `${id} ${classes}`);
  const root = document.documentElement;
  const app = document.querySelector('.app');
  return {
    overlays,
    markers,
    layout: `${app?.className} ${app?.dataset.densidad} ${app?.dataset.esquema}`,
    crumb: text(document.querySelector('.volver-origen')),
    status: text(document.querySelector('footer.estado')),
    run: text(document.querySelector('.boton.ejecutar')),
    panel: text(document.querySelector('aside.panel')).slice(0, 600),
    table: text(document.querySelector('#region-dock')).slice(0, 600),
    page: {
      lang: root.lang,
      background: getComputedStyle(document.body).backgroundColor,
      density: root.style.getPropertyValue('--density'),
      columns: [...document.querySelectorAll('[role=separator]')].map((e) => e.getAttribute('aria-valuenow')),
    },
    mode: text(document.querySelector('.modos .modo.activo')),
    file: text(document.querySelector('.barra .archivo')),
    project: text(document.querySelector('.barra .proyecto')),
    selection: [...new Set(elements.filter((g) => g.classList.contains('selected')).map((g) => g.getAttribute('data-element-id')))].sort(),
    focus: describe(document.activeElement),
    undo: enabled(button('Undo')),
    redo: enabled(button('Redo')),
    catalogUndo: enabled([...document.querySelectorAll('.menu-archivo button')].find((b) => text(b) === 'Undo last catalog change')),
    live: [...document.querySelectorAll('[role=status], [role=alert], [role=log], [aria-live]')]
      .map((el) => text(el)).filter(Boolean),
    dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => ({
      title: text(d.querySelector('h2')),
      text: [...d.querySelectorAll('p, li, [role=option], h3, th, td')].map(text).join(' | ').slice(0, 600),
      chosen: [...d.querySelectorAll('input:checked, [aria-checked=true]')].map(name),
      buttons: [...d.querySelectorAll('.acciones button')].map((b) => `${text(b)}${b.disabled ? ' (disabled)' : ''}`),
    })),
    tabs: [...document.querySelectorAll('.pestana-proceso, .pestana.activa, [role=tab][aria-selected=true]')]
      .map((el) => `${text(el)}${el.matches('.activa, .activo, [aria-selected=true], [aria-current]') || el.closest('.activa') ? ' *' : ''}`),
    regions: [...new Set([...document.querySelectorAll('button[data-region]')].map((b) => `${b.getAttribute('data-region')}=${b.getAttribute('aria-pressed')}`))],
    menus: [...document.querySelectorAll('details[open] > summary')].map(text).filter((t) => t === 'File' || t === 'View'),
    popups: [...document.querySelectorAll('.djs-popup, .djs-direct-editing-content')]
      .map((el) => `${el.className.split(/\s+/)[0]} ${text(el).slice(0, 120)}`),
    cursor: [...(stage?.classList ?? [])].concat([...document.body.classList]).filter((c) => c.startsWith('djs-cursor')),
    dragging: stage?.querySelectorAll('.djs-dragger, .djs-drag-active, .djs-lasso-overlay, .djs-crosshair').length ?? 0,
    view: zoom.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 100) / 100)),
    canvas,
    prints: [...window.__prints],
    playing: text(document.querySelector('.c5-play')),
    steps: [...document.querySelectorAll('.paso[aria-selected=true], .paso.activo')].map(text),
    running: document.querySelector('.boton.cancelar') !== null,
    compared: text(document.querySelector('[class*="comparar"]')).slice(0, 600),
    scenario: text(document.querySelector('.c5-escenario-boton')),
    scenarioRows: [...document.querySelectorAll('.c5-escenario-fila')].map(text),
    bar: text(document.querySelector('.c5-subbarra')),
    fields: [...document.querySelectorAll('aside.panel input, aside.panel select, aside.panel textarea')].filter(shown).map((el) => `${name(el)}=${el.value}`),
  };
}

/** Waits until the window has been the same for `quiet` ms, and returns it. */
export async function settle(page, { busy = false, quiet = 400 } = {}) {
  const until = Date.now() + 120_000;
  let previous = '';
  let since = Date.now();
  for (;;) {
    const state = await page.evaluate(readState);
    const now = JSON.stringify(state);
    // A run that ends is waited for, unless the step is about one in progress.
    if (now !== previous || (state.running && !busy)) since = Date.now();
    else if (Date.now() - since >= quiet) return state;
    previous = now;
    if (Date.now() > until) throw new Error(`the window did not settle: ${now.slice(0, 400)}`);
    await page.waitForTimeout(40);
  }
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The text of `bytes`, or their hash and size when they are not UTF-8 text. */
export function textOrHash(bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.includes('\0')) return text;
  } catch { /* not text */ }
  return { sha256: sha(bytes), bytes: bytes.length };
}

/** Every entry of a zip, in name order, each as `textOrHash` gives it. */
export function unzipEntries(bytes) {
  const files = unzipSync(bytes);
  return Object.fromEntries(Object.keys(files).sort().map((entry) => [entry, textOrHash(files[entry])]));
}

/** A stable 32-bit number for a step's name. */
export const seedOf = (name) => createHash('sha256').update(name).digest().readInt32LE(0);

/**
 * The record: one JSON line per step, written as it happens. `unmet` collects the steps that did not
 * do what they say; the script fails with them, so an empty effect is never taken for behaviour.
 */
export class Record {
  constructor(path) {
    this.path = path;
    this.count = 0;
    this.unmet = [];
    writeFileSync(path, '');
  }

  write(part, step, data) {
    this.count += 1;
    appendFileSync(this.path, `${JSON.stringify({ part, step, ...data })}\n`);
  }

  /** Takes over the lines and the unmet steps of `other`. */
  append(other) {
    appendFileSync(this.path, readFileSync(other.path));
    this.count += other.count;
    this.unmet.push(...other.unmet);
  }

  check(part, step, ok, what) {
    if (!ok) this.unmet.push(`${part} › ${step}: ${what}`);
  }
}

/** The paths at which `a` and `b` differ, at most `limit`. */
export function differences(a, b, path = '', limit = 8, found = []) {
  if (found.length >= limit || Object.is(a, b)) return found;
  const nested = (v) => v !== null && typeof v === 'object';
  if (nested(a) && nested(b) && Array.isArray(a) === Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[key], b[key], path === '' ? key : `${path}.${key}`, limit, found);
    return found;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    let at = 0;
    while (at < a.length && a[at] === b[at]) at += 1;
    if (at === a.length && at === b.length) return found;
    const cut = (s) => JSON.stringify(s.slice(Math.max(0, at - 60), at + 100));
    found.push({ path, a: cut(a), b: cut(b) });
    return found;
  }
  found.push({ path, a: JSON.stringify(a)?.slice(0, 200), b: JSON.stringify(b)?.slice(0, 200) });
  return found;
}

/** The first step at which two records differ, or `null` when they are equal. */
export function firstDifference(a, b) {
  const lines = (text) => text.split('\n').filter((l) => l !== '');
  const left = lines(a);
  const right = lines(b);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if (left[i] === right[i]) continue;
    const parse = (l) => { try { return l === undefined ? undefined : JSON.parse(l); } catch { return { part: '?', step: 'a line that is cut' }; } };
    const x = parse(left[i]);
    const y = parse(right[i]);
    const where = x ?? y;
    const found = x === undefined || y === undefined
      ? [{ path: '', a: x === undefined ? 'the record ends here' : x.step, b: y === undefined ? 'the record ends here' : y.step }]
      : differences(x, y);
    if (found.length === 0) continue; // the same values written in another order
    return { line: i + 1, part: where.part, step: where.step, differences: found };
  }
  return null;
}

/** `--compare a b`: prints the first difference and returns the exit code. */
export function compareFiles(a, b, log = console.log) {
  const [left, right] = [readFileSync(a, 'utf8'), readFileSync(b, 'utf8')];
  // Two empty records, or two cut at the same place, say nothing about the app.
  const broken = [left, right].findIndex((text) => text === '' || !text.endsWith('\n'));
  if (broken >= 0) { log(`The record ${[a, b][broken]} is empty or cut short.`); return 1; }
  const found = firstDifference(left, right);
  if (found === null) { log('The records are equal.'); return 0; }
  log(`First difference at line ${found.line}: part “${found.part}”, step “${found.step}”.`);
  for (const d of found.differences) log(`  ${d.path || '(line)'}\n    a: ${d.a}\n    b: ${d.b}`);
  return 1;
}
