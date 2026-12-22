// Proves the history of 4.8 (part 4) on bpmn-js and on the 200 synthetic processes, before it is built:
//   npm run synthetic -- --size l --out <dir>, then unzip the .lila into <folder>
//   PLAYWRIGHT_CORE=… CHROME=… node --expose-gc docs/design/workspace/tools/check-history.mjs <folder>
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = `${process.argv[2]}/processes/`;
const texts = new Map(readdirSync(root).map((s) => [s, readFileSync(`${root}${s}/model.bpmn`, 'utf8')]));
const MB = 2 ** 20; const mb = (n) => `${(n / MB).toFixed(0)} MB`;

// 1. 100 changes, each rewriting every process. Equal texts are held once and counted at 2 bytes per character.
function memory(mark) {
  const now = new Map(texts); const entries = []; const uses = new Map(); let bytes = 0; let peak = 0;
  globalThis.gc(); const start = process.memoryUsage().heapUsed;
  const hold = (t) => { uses.set(t, (uses.get(t) ?? 0) + 1); if (uses.get(t) === 1) bytes += t.length * 2; };
  const release = (t) => { const n = uses.get(t) - 1; if (n) uses.set(t, n); else { uses.delete(t); bytes -= t.length * 2; } };
  for (let i = 0; i < 100; i += 1) {
    const parts = [...now].map(([slug, before]) => {
      const after = Buffer.from(before.replace(/<\/bpmn:definitions>\s*$/, `<!--${mark}${i}--></bpmn:definitions>`)).toString('utf8');
      hold(before); hold(after); now.set(slug, after); return { slug, before, after };
    });
    entries.push(parts);
    while (bytes > 256 * MB && entries.length > 1) for (const p of entries.shift()) { release(p.before); release(p.after); }
    if (i % 10 === 9) { globalThis.gc(); peak = Math.max(peak, process.memoryUsage().heapUsed - start); }
  }
  const end = new Map(now);
  for (const e of [...entries].reverse()) for (const p of e) { assert.equal(now.get(p.slug), p.after); now.set(p.slug, p.before); }
  for (const e of entries) for (const p of e) { assert.equal(now.get(p.slug), p.before); now.set(p.slug, p.after); }
  assert.deepEqual(now, end);
  assert.ok(bytes <= 256 * MB); assert.ok(peak <= 256 * MB * 1.1, mb(peak));
  return { entriesKept: entries.length, counted: mb(bytes), heap: mb(peak) };
}
console.log('200 processes,', mb([...texts.values()].reduce((n, t) => n + t.length, 0)), 'of text; 100 changes that rewrite all:');
console.log('  Latin text   ', memory(''));
console.log('  other scripts', memory('ž'));

// 2. A process rewritten closed, then opened and edited: undo all, redo all, on real modelers.
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_CORE).href);
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] });
const page = await browser.newPage(); await page.setContent('<p>');
await page.addScriptTag({ path: createRequire(import.meta.url).resolve('bpmn-js/dist/bpmn-modeler.production.min.js') });
const result = await page.evaluate(async (xmls) => {
  const open = async (x) => { const container = document.createElement('div'); container.style.cssText = 'width:900px;height:600px'; const m = new window.BpmnJS({ container }); await m.importXML(x); return m; };
  const xml = async (m) => (await m.saveXML({ format: true })).xml;
  const stack = (m) => m.get('commandStack');
  const before = xmls[0]; const after = before.replace(/name="([^"]+)"/, 'name="$1 (rewritten)"');
  const edited = await open(after); const opened = await xml(edited);
  const task = edited.get('elementRegistry').find((e) => /Task$/.test(e.type));
  edited.get('modeling').updateLabel(task, 'Edited'); edited.get('modeling').moveElements([task], { x: 30, y: 0 });
  const last = await xml(edited);
  stack(edited).undo(); stack(edited).undo(); const sameText = (await xml(edited)) === opened;
  const earlier = await open(before);                      // shows the text before the change; `edited` is set aside
  const showsEarlier = !(await xml(earlier)).includes('(rewritten)');
  earlier.destroy(); stack(edited).redo(); stack(edited).redo(); const exact = (await xml(edited)) === last;
  stack(edited).undo(); stack(edited).undo(); await edited.importXML(before); await edited.importXML(after);
  const redoAfterImport = stack(edited).canRedo(); edited.destroy();
  window.gc(); const start = performance.memory.usedJSHeapSize; const twelve = [];
  for (const x of xmls) twelve.push(await open(x));
  window.gc(); return { showsEarlier, exact, redoAfterImport, sameText, twelve: performance.memory.usedJSHeapSize - start, shapes: twelve[0].get('elementRegistry').getAll().length };
}, [...texts.values()].sort((a, b) => b.length - a.length).slice(0, 12));
await browser.close();
assert.equal(result.showsEarlier, true); assert.equal(result.exact, true);
assert.equal(result.redoAfterImport, false); // why the modeler is set aside and not imported again
console.log('Set aside and attached again: redo is exact. Imported again: nothing to redo.');
console.log('Text after undoing on the canvas equals the text before:', result.sameText, '(so states are compared by version, not by text)');
console.log(`12 modelers of ${result.shapes} elements: ${mb(result.twelve)} of JavaScript heap`);
