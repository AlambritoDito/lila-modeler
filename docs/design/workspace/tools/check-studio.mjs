// The behaviour 04-computer.md specifies, exercised on the Studio prototype. Fails on the first miss.
import assert from 'node:assert/strict';
import { newPage, browser } from './recorder.mjs';

const url = new URL('../prototypes/a-studio.html', import.meta.url).href;
const p = await newPage(url, { reducedMotion: 'reduce' }); const errors = []; p.on('pageerror', (e) => errors.push(e.message));
const ev = (f) => p.evaluate(f); const wait = () => p.waitForTimeout(120);
// resize: keyboard steps, limits, collapse
await p.focus('[data-split=right]'); await p.keyboard.press('ArrowLeft'); await wait(); assert.equal(await ev('lay().d.right.s'), 312);
for (let i = 0; i < 12; i += 1) await p.keyboard.press('Shift+ArrowLeft'); assert.equal(await ev('lay().d.right.s'), 480, 'maximum width');
const sp = await p.locator('[data-split=left]').boundingBox(); await p.mouse.move(sp.x + 2, 400); await p.mouse.down(); await p.mouse.move(300, 400, { steps: 4 }); await p.mouse.up(); assert.equal(await ev('lay().d.left.s'), 300);
// dock: stack Shapes on the inspector, cancel with Esc, then split
const drag = async (from, x, y, esc) => { const b = await p.locator(from).boundingBox(); await p.mouse.move(b.x + 10, b.y + 10); await p.mouse.down(); await p.mouse.move(x, y, { steps: 6 }); if (esc) await p.keyboard.press('Escape'); await p.mouse.up(); await wait(); };
const groups = () => ev('JSON.stringify(Object.fromEntries(Object.entries(lay().d).map(([k, d]) => [k, d.g.map((g) => g[0].join("+"))])))');
const before = await groups(); await drag('[data-panel=shapes]', 1300, 300, true); assert.equal(await groups(), before, 'Esc leaves everything as it was');
await drag('[data-panel=shapes]', 1300, 300); assert.match(await groups(), /inspector\+shapes/);
await drag('[data-panel=shapes]', 1300, 820); assert.match(await groups(), /"right":\["inspector","shapes"\]/);
// remembered per layout, and reset
await p.reload(); await p.waitForTimeout(300); assert.match(await groups(), /"right":\["inspector","shapes"\]/); assert.equal(await ev('lay().d.left.s'), 300);
await ev('act("reset")'); assert.equal(await groups(), before);
// one selection: diagram -> table row; N follows the flow; back
await p.click('[data-panel=elements]'); await p.click('.dia [data-go="el:checkin/greet"]'); await wait(); assert.equal(await p.locator('[data-table=elements] tr[aria-selected=true]').getAttribute('data-go'), 'el:checkin/greet');
await p.focus('.dia'); await p.keyboard.press('n'); await wait(); assert.equal(await ev('S.sel'), 'el:checkin/verify');
await p.keyboard.press('Meta+['); await wait(); assert.equal(await ev('S.sel'), 'el:checkin/greet');
// F6 visits every region and returns; the focus survives a redraw
const seen = new Set(); for (let i = 0; i < 7; i += 1) { await p.keyboard.press('F6'); seen.add(await ev('document.activeElement.closest("[data-group],[data-doc],.lay")?.className + (document.activeElement.closest("[data-group]")?.dataset.group ?? "")')); } assert.equal(seen.size, 6, [...seen].join());
// maximise and return
await p.focus('.dia'); await p.keyboard.press('Alt+Shift+KeyF'); await wait(); assert.ok((await p.locator('.dia').boundingBox()).width > 1400); await p.keyboard.press('Escape'); await wait(); assert.ok((await p.locator('.dia').boundingBox()).width < 1000);
// 200 % zoom: a panel gives way, nothing scrolls sideways
await p.setViewportSize({ width: 720, height: 450 }); await wait(); assert.ok((await p.locator('.dia').boundingBox()).width >= 390); assert.equal(await ev('document.documentElement.scrollWidth'), 720);
await ev('act("panel:navigator")'); assert.equal(await p.locator('.rail').count(), 1);
assert.deepEqual(errors, []); await browser.close(); console.log('studio: ok');
