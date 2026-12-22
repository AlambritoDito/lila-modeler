// Contrast of every text and boundary role in the seven themes, and the smallest target and text the
// prototypes draw. Fails (exit 1) under WCAG 2.2 AA: 4.5 text, 3 non-text, 24 px targets.
import { newPage, browser } from './recorder.mjs';

const at = (f, q) => newPage(new URL(`../prototypes/${f}.html?fresh&${q}`, import.meta.url).href, { reducedMotion: 'reduce', ...(f === 'phone' ? { viewport: { width: 390, height: 844 } } : {}) });
const p = await at('a-studio', ''); let bad = 0;
const pairs = [
  ['text on a panel', '--fg-primary', '--bg-surface', 4.5], ['text on the frame', '--fg-primary', '--bg-base', 4.5], ['text on a selected row', '--fg-primary', '--sel', 4.5],
  ['secondary text on a panel', '--fg-muted', '--bg-surface', 4.5], ['secondary text on the frame', '--fg-muted', '--bg-base', 4.5], ['secondary text on a selected row', '--fg-muted', '--sel', 4.5],
  ['main button', '--fg-onAccent', '--accent-primary', 4.5], ['field boundary', '--field-line', '--bg-surface', 3], ['field boundary, inside', '--field-line', '--bg-base', 3], ['focus ring', '--focus', '--bg-surface', 3], ['selected edge', '--edge', '--bg-surface', 3],
  ['selection on the diagram', '--dia-sel', '--diagram-fill', 3], ['flow on the diagram', '--dia-flow', '--diagram-fill', 3], ['diagram label', '--diagram-label', '--diagram-fill', 4.5],
  ['error text', '--err', '--bg-surface', 4.5], ['warning text', '--warn', '--bg-surface', 4.5], ['success text', '--ok', '--bg-surface', 4.5], ['success on a selected row', '--ok', '--sel', 4.5], ['warning on a selected row', '--warn', '--sel', 4.5],
  ...[1, 2, 4, 5].map((n) => [`risk band ${n}`, `--on-band-${n}`, `--risk-band-${n}`, 4.5]),
];
const out = await p.evaluate((ps) => {
  const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); const d = document.createElement('div'); document.body.append(d);
  const rgb = (v) => { for (const f of ['--bg-surface', v]) { d.style.color = `var(${f})`; c.fillStyle = getComputedStyle(d).color; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
  const L = (v) => { const [r, g, b] = rgb(v).map((x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  return Object.keys(THEMES).map((t) => { S.theme = t; applyTheme(); return [t, ps.map(([, a, b]) => { const x = L(a); const y = L(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); })]; });
}, pairs);
console.log(`| Pair | Needs | ${out.map(([t]) => t).join(' | ')} |\n|---|---:|${out.map(() => '---:').join('|')}|`);
pairs.forEach(([n, , , need], i) => console.log(`| ${n} | ${need} | ${out.map(([, r]) => { const v = Math.floor(r[i] * 10) / 10; if (r[i] < need) bad += 1; return r[i] < need ? `**${v.toFixed(1)}**` : v.toFixed(1); }).join(' | ')} |`));
await p.context().close();
const views = ['map', 'tree', 'elements', 'raci', 'org', 'register', 'heatmap', 'matrix'].flatMap((v) => [`layout=read&doc=view:${v}&long&lang=es&theme=lila-dark`, `layout=read&doc=view:${v}&data=large`]);
const more = ['layout=risks&doc=view:matrix&cover', 'layout=repository&doc=page:scale:std&sel=scale:std', 'layout=repository&doc=page:position:night&sel=position:night', 'layout=repository&doc=page:person:p2&sel=person:p2', 'layout=read&doc=card:process:checkin&long', 'layout=read&doc=text:process:checkin&long', 'layout=results&ran&doc=view:run&cmp=TO-BE', 'layout=results&ran&rtab=log&at=30', 'layout=simulate&running=12', 'sel=lane:checkin/1', 'sel=el:checkin/x', 'sel=process:checkin', 'multi=el:checkin/greet,el:checkin/pay&sel=el:checkin/pay', 'data=empty&layout=repository', 'state=error', 'data=large&state=loading', ...['arr', 'tim', 'rou', 'res', 'cal', 'run'].map((x) => `layout=simulate&step=${x}`)];
for (const [f, q] of [...[...views, ...more].map((x) => ['a-studio', x]), ['a-studio', 'sel=el:checkin/verify'], ['a-studio', 'layout=risks&sel=risk:fraud'], ['a-studio', 'layout=repository&sel=role:recep'], ['a-studio', 'layout=model&panel=problems'], ['a-studio', 'layout=results&ran&cmp=TO-BE'], ['a-studio', 'density=compacta&sel=el:checkin/verify'], ['b-library', 'at=process:checkin'], ['c-two-rooms', 'room=repo&view=register&sel=risk:fraud'], ['phone', 'at=process:checkin'], ['phone', 'tab=repo'], ['phone', 'at=process:checkin&facet=walk&sel=el:checkin/x']]) {
  const g = await at(f, q); const min = f === 'phone' ? 44 : 24;
  const r = await g.evaluate((m) => { const vis = (e) => e.getClientRects().length && !e.closest('.proto') && getComputedStyle(e).visibility !== 'hidden'; const ctl = [...document.querySelectorAll('button,input,select,textarea,summary')].filter(vis);
    const small = ctl.filter((e) => { const b = e.getBoundingClientRect(); return (b.height < m || b.width < m) && !e.classList.contains('lnk'); }).map((e) => `${e.className || e.tagName} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
    const nameless = ctl.filter((e) => !(e.getAttribute('aria-label') || e.textContent.trim() || e.labels?.length)).length; const sizes = new Set(); const w = document.createTreeWalker(document.getElementById('app'), 4); while (w.nextNode()) { const e = w.currentNode.parentElement; if (w.currentNode.data.trim() && vis(e) && !e.closest('svg,option,datalist')) sizes.add(parseFloat(getComputedStyle(e).fontSize)); }
    return { controls: ctl.length, heights: new Set(ctl.map((e) => Math.round(e.getBoundingClientRect().height))).size, small: [...new Set(small)], nameless, text: [...sizes].sort((a, b) => a - b), overflowX: document.documentElement.scrollWidth > innerWidth }; }, min);
  if (r.small.length || r.nameless || r.overflowX) bad += 1; if (r.small.length || r.nameless || r.overflowX || !views.concat(more).includes(q)) console.log(f, q, JSON.stringify(r)); await g.context().close();
}
await browser.close(); if (bad) { console.log(`${bad} below the limit`); process.exitCode = 1; }
