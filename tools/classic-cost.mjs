/**
 * What Classic costs on two commits (#1089): ten catalog changes that rewrite the 200 processes of
 * the synthetic repository (`npm run synthetic -- --size l`), on the production build of each.
 *
 *   npm ci && npm run build                     # in both checkouts
 *   export PLAYWRIGHT_CORE=<playwright-core>/index.mjs CHROME=<headless chrome>
 *   node tools/classic-cost.mjs --base <checkout> --head <checkout> [--out cost.json]
 *
 * Each round measures the base, the head and the base again, one at a time, each in a new window, in
 * a rotating order. The two bases are the same commit: what separates them is noise.
 *
 * - Time (median of one change) and heap after a collection: within 5 % of the base. If the two
 *   bases are 5 % apart or more, the machine says nothing: no verdict.
 * - Counts (React commits and components rendered, JavaScript files and bytes): the head may not
 *   pass the highest the base reached; bytes, by 1 %.
 *
 * `--rounds` (3, and no fewer). Exit 0: the head costs no more. 1: it costs more. 2: the run did not finish.
 * 3: too noisy for a verdict on time or memory, and no count is worse.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { tsImport } from 'tsx/esm/api';

import { launchBrowser, newApp } from './classic-shared.mjs';

const COST = 'role-c05t00000000';
const SPARE = 'role-5pare0000000';
const CYCLES = 5;
const LIMIT = 0.05;

// --- the verdict -----------------------------------------------------------------------------------

export const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 === 1 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** The figures judged by 5 %, and the counts with the share over the base's highest that is allowed. */
const NOISY = ['changeMs', 'heapBytes'];
const COUNTS = { loadFiles: 0, loadBytes: 0.01, loadCommits: 0, loadRenders: 0, changeCommits: 0, changeRenders: 0, buildFiles: 0, buildBytes: 0.01 };

/** One line per figure and the exit code. Each side is `{ figure: [one value per sample] }`. */
export function verdict(base, again, head) {
  const lines = [];
  let worse = false;
  let noisy = false;
  const percent = (x) => `${(x * 100).toFixed(1)} %`;
  for (const figure of NOISY) {
    const [a, b, h] = [median(base[figure]), median(again[figure]), median(head[figure])];
    const noise = Math.abs(a - b) / Math.min(a, b);
    const change = h / median([...base[figure], ...again[figure]]) - 1;
    const said = noise >= LIMIT ? 'no verdict, the machine is noisier than 5 %' : change > LIMIT ? 'WORSE' : 'within 5 %';
    noisy ||= noise >= LIMIT;
    worse ||= said === 'WORSE';
    lines.push(`${figure}: base ${Math.round(a)} and ${Math.round(b)} (${percent(noise)} apart), head ${Math.round(h)} (${change >= 0 ? '+' : ''}${percent(change)}): ${said}`);
  }
  for (const [figure, over] of Object.entries(COUNTS)) {
    const seen = [...base[figure], ...again[figure]];
    const [low, high, h] = [Math.min(...seen), Math.max(...seen), median(head[figure])];
    const said = h > high * (1 + over) ? 'WORSE' : h < low * (1 - over) ? 'less than the base' : 'as the base';
    worse ||= said === 'WORSE';
    lines.push(`${figure}: base ${low === high ? low : `${low} to ${high}`}, head ${h}: ${said}`);
  }
  return { lines, code: worse ? 1 : noisy ? 3 : 0 };
}

// --- the measurement -------------------------------------------------------------------------------

/** The synthetic repository of 200 processes, with one role in all of them and a second one to take its place. */
export async function writeRepository(path) {
  const { syntheticOrgLila } = await tsImport('../packages/engine/bench/synthetic-org-lila.ts', import.meta.url);
  const files = unzipSync(await syntheticOrgLila('l'));
  for (const [id, name] of [[COST, 'Cost role'], [SPARE, 'Spare role']]) {
    files[`catalog/role/${id}.json`] = strToU8(`${JSON.stringify({ type: 'role', id, name, revision: 1 }, null, 2)}\n`);
  }
  const models = Object.keys(files).filter((f) => f.endsWith('/model.bpmn'));
  for (const model of models) {
    const xml = strFromU8(files[model]);
    if (!xml.includes('<bpmn:extensionElements>')) throw new Error(`${model} has no place for the role`);
    files[model] = strToU8(xml.replace('<bpmn:extensionElements>', `<bpmn:extensionElements><lila:responsibility type="I" roleRef="${COST}" />`));
  }
  if (models.length !== 200) throw new Error(`${models.length} processes instead of 200`);
  writeFileSync(path, zipSync(files, { mtime: new Date(1980, 0, 2, 12) }));
}

/** The production build of a checkout, in its `apps/web/dist`, served; with the number and size of its scripts. */
async function built(checkout, port) {
  const { resolve: find } = createRequire(join(checkout, 'apps/web/package.json'));
  const vite = await import(pathToFileURL(find('vite')).href);
  const root = join(checkout, 'apps/web');
  // Built in a child process: two builds left in this one take the whole past 2 GiB.
  const code = `const v = await import(${JSON.stringify(pathToFileURL(find('vite')).href)}); const r = await v.build({ root: ${JSON.stringify(root)}, logLevel: 'error' });`
    + `const s = [r].flat().flatMap((x) => x.output).filter((o) => o.fileName.endsWith('.js'));`
    + `process.stdout.write('\\n@@' + JSON.stringify({ files: s.length, bytes: s.reduce((n, o) => n + Buffer.byteLength(o.type === 'chunk' ? o.code : o.source), 0) }));`;
  const made = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n@@')[1]);
  const server = await vite.preview({ root, logLevel: 'error', preview: { port, strictPort: true, host: '127.0.0.1' } });
  return { url: `http://127.0.0.1:${port}/`, close: () => server.close(), buildFiles: made.files, buildBytes: made.bytes };
}

/**
 * Runs in the page before the app: the hook React tells its commits to. A component rendered in a
 * commit carries the `PerformedWork` flag (1); a subtree left as it was is not walked.
 */
function countRenders() {
  const seen = (window.__cost = { commits: 0, renders: 0, last: 0 });
  const walk = (fiber) => {
    for (let f = fiber; f !== null; f = f.sibling) {
      const before = f.alternate;
      if (typeof f.type !== 'string' && f.type !== null && f.flags & 1) seen.renders += 1;
      if (before === null || before.child !== f.child) walk(f.child);
    }
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), checkDCE() {}, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    inject() { return 1; },
    onCommitFiberRoot(_id, root) { seen.commits += 1; walk(root.current); seen.last = performance.now(); },
  };
  const touched = () => { seen.last = performance.now(); };
  document.addEventListener('DOMContentLoaded', () => new MutationObserver(touched).observe(document, { subtree: true, childList: true, characterData: true, attributes: true }));
  new PerformanceObserver((list) => { for (const e of list.getEntries()) seen.last = Math.max(seen.last, e.startTime + e.duration); }).observe({ type: 'longtask' });
}

const QUIET = 1000;
const still = (page) => page.waitForFunction((ms) => performance.now() - window.__cost.last > ms, QUIET, { timeout: 120_000, polling: 50 });

/** One window: what the first load takes, then the ten changes and the memory they leave. */
async function sample(browser, url, repository) {
  const context = { loadFiles: 0, loadBytes: 0 };
  // Loaded once by `newApp` and then again, so that the hook and the count of scripts see the whole load.
  const app = await newApp(browser, `${url}?editor`);
  const { page } = app;
  try {
    await app.context.addInitScript(countRenders);
    const bodies = [];
    page.on('response', (r) => { if (r.url().split('?')[0].endsWith('.js')) bodies.push(r.body()); });
    await page.reload();
    await page.waitForSelector('.djs-container', { timeout: 120_000 });
    await still(page);
    for (const body of await Promise.all(bodies)) { context.loadFiles += 1; context.loadBytes += body.length; }
    const load = await page.evaluate(() => ({ ...window.__cost }));
    const chooser = page.waitForEvent('filechooser');
    await page.click('details.menu-archivo > summary');
    await page.click('details.menu-archivo button:text-is("Open")');
    await (await chooser).setFiles(repository);
    await page.waitForSelector('.pestana-proceso >> nth=1', { timeout: 300_000 });
    await still(page);
    await page.click('details.menu-archivo > summary');
    await page.click('details.menu-archivo button:text-is("Catalog…")');
    const entry = (name) => page.locator(`dialog[open] button.catalogo-objeto:has(.nombre:text-is("${name}"))`);
    await entry('Cost role').click();
    await still(page);
    const changeMs = [];
    let changeCommits = 0;
    let changeRenders = 0;
    /** `press` is the button that does the change; `done` is what shows that 200 processes were rewritten. */
    const change = async (press, done) => {
      await still(page);
      const before = await page.evaluate(() => ({ ...window.__cost }));
      const start = await press.evaluate((b) => { const at = performance.now(); b.click(); return at; });
      await done.waitFor({ timeout: 300_000 });
      await still(page);
      const after = await page.evaluate(() => ({ ...window.__cost }));
      changeMs.push(after.last - start);
      changeCommits += after.commits - before.commits;
      changeRenders += after.renders - before.renders;
    };
    for (let i = 0; i < CYCLES; i += 1) {
      await entry('Cost role').click();
      await page.click('dialog[open] button[aria-label="Delete Cost role"]');
      await page.fill('dialog[open] .catalogo-en-uso input[role=combobox]', 'Spare role');
      await page.click('[role=option]:has-text("Spare role")');
      await change(page.locator('dialog[open] button:text-is("Replace and delete")'), entry('Spare role').filter({ hasText: '200 uses' }));
      await change(page.locator('dialog[open] button:text-is("Undo last catalog change")'), entry('Cost role').filter({ hasText: '200 uses' }));
    }
    const cdp = await app.context.newCDPSession(page);
    for (let i = 0; i < 3; i += 1) await cdp.send('HeapProfiler.collectGarbage');
    const heapBytes = (await cdp.send('Runtime.getHeapUsage')).usedSize;
    if (app.errors.length > 0) throw new Error(`the page threw: ${app.errors.join('; ')}`);
    return { ...context, loadCommits: load.commits, loadRenders: load.renders, changeMs, changeCommits, changeRenders, heapBytes };
  } finally { await app.context.close(); }
}

export async function measure({ base, head, rounds = 3, port = 5915, log = console.log }) {
  const folder = mkdtempSync(join(tmpdir(), 'classic-cost-'));
  const servers = [];
  let browser;
  try {
    const repository = join(folder, 'synthetic.lila');
    await writeRepository(repository);
    servers.push(await built(base, port));
    // The same checkout twice is built once: its second build would empty what the first serves.
    servers.push(head === base ? servers[0] : await built(head, port + 1));
    browser = await launchBrowser();
    const slots = [['base', servers[0]], ['head', servers[1]], ['again', servers[0]]];
    const samples = { base: {}, head: {}, again: {} };
    for (let r = 0; r < rounds; r += 1) {
      for (let i = 0; i < 3; i += 1) {
        const [name, server] = slots[(r + i) % 3];
        const started = Date.now();
        const found = { ...await sample(browser, server.url, repository), buildFiles: server.buildFiles, buildBytes: server.buildBytes };
        for (const [figure, value] of Object.entries(found)) (samples[name][figure] ??= []).push(...[value].flat());
        log(`round ${r + 1} ${name}: ${Math.round(median(found.changeMs))} ms a change, ${Math.round((Date.now() - started) / 1000)} s`);
      }
    }
    return samples;
  } finally {
    await browser?.close();
    for (const s of new Set(servers)) await s.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({ options: { base: { type: 'string' }, head: { type: 'string' }, rounds: { type: 'string', default: '3' }, port: { type: 'string', default: '5915' }, out: { type: 'string', default: 'classic-cost.json' } } });
  if (values.base === undefined || values.head === undefined) throw new Error('usage: --base <checkout> --head <checkout>');
  const rounds = Number(values.rounds);
  // With one or two, two bases that agree say nothing about how much the head moves.
  if (!Number.isInteger(rounds) || rounds < 3) throw new Error('--rounds is a whole number, 3 or more');
  const samples = await measure({ base: resolve(values.base), head: resolve(values.head), rounds, port: Number(values.port) });
  const { lines, code } = verdict(samples.base, samples.again, samples.head);
  writeFileSync(resolve(values.out), `${JSON.stringify({ samples, lines, code }, null, 2)}\n`);
  for (const line of lines) console.log(line);
  console.log(['The head costs no more than the base.', 'The head costs more than the base.', '', 'Too noisy for a verdict on time or memory; no count is worse.'][code]);
  return code;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = await main().catch((e) => { console.error(e); return 2; });
}
