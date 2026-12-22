// The ten tasks on the prototypes, with the rule of ../06-measurements.md; then the room the diagram gets.
//   PLAYWRIGHT_CORE=… CHROME=… node docs/design/workspace/tools/measure-prototypes.mjs [--json]
import { newPage, Task, report, results } from './recorder.mjs';

const at = (file, q = '') => newPage(new URL(`../prototypes/${file}.html?fresh&${q}`, import.meta.url).href, { reducedMotion: 'reduce' });
const el = (id) => `.dia [data-go="el:checkin/${id}"]`;
const find = async (t, text) => { await t.act('search', 'press ⌘K', (p) => p.keyboard.press('Meta+k')); await t.act('search', `type “${text}”, Enter`, async (p) => { await p.keyboard.type(text); await p.keyboard.press('Enter'); }); };
const link = (id) => `[data-go="el:${id}"]:visible`;
const sel = (p) => p.evaluate('S.sel');
const typeIn = (s, text) => async (p) => { await p.locator(s).first().fill(text); await p.locator(s).first().press('Enter'); };
const V = {
  A: { file: 'a-studio', start: '', edit: async () => {}, inspector: 'inspector', use: '[data-table$="uses"]' },
  B: { file: 'b-library', start: 'at=process:checkin', edit: (t) => t.act('page', 'click “Edit the diagram”', (p) => p.click('[data-a^="edit:"]')), inspector: 'inspector', use: '[data-table$="uses"]' },
  C: { file: 'c-two-rooms', start: '', edit: async () => {}, inspector: 'inspector', use: '.insp' },
};
const base = { B: 'page' };

for (const [v, x] of Object.entries(V)) {
  const task = async (id, name, q = x.start) => new Task(`${v}-${id}`, name, await at(x.file, q), base[v] ?? 'canvas');
  { const t = await task('T1', 'Add a task after another and name it'); await x.edit(t);
    await t.act('canvas', 'click “Verify booking”', (p) => p.click(el('verify')));
    await t.act('canvas', 'click “Append a task” beside it', (p) => p.click('.pad [data-a="append:task"]'));
    await t.act('canvas', 'type the name on the shape, Enter', async (p) => { await p.keyboard.type('Check passport'); await p.keyboard.press('Enter'); });
    await t.done((p) => p.evaluate(() => [...OBJ.values()].some((o) => o.n === 'Check passport'))); }
  { const t = await task('T2', 'Give an activity a duration and run'); await x.edit(t);
    await t.act('canvas', 'click “Take payment”', (p) => p.click(el('pay')));
    await t.act(x.inspector, 'type the duration', (p) => p.fill('[data-edit=dur]', '7'));
    await t.act(x.inspector, 'press ⌘↩', (p) => p.keyboard.press('Meta+Enter'), 1600);
    await t.done((p) => p.evaluate(() => S.ran && !S.running && get('el:checkin/pay').dur === 7)); }
  { const t = await task('T3', 'Run and read where cases wait most');
    await t.act(base[v] ?? 'canvas', 'press ⌘↩', (p) => p.keyboard.press('Meta+Enter'), 1600);
    await t.done((p) => p.locator('.nd.h3:visible').first().isVisible()); }
  { const t = await task('T4', 'Compare the run with another scenario, by activity'); await t.page.keyboard.press('Meta+Enter'); await t.page.waitForTimeout(1600); t.at = 'canvas';
    await t.act('document bar', 'open “Compare with…”', (p) => p.click('#cmp summary'));
    await t.act('document bar', 'choose “TO-BE”', (p) => p.click('#cmp [data-a="compare:TO-BE"]'));
    await t.done(async (p) => (await p.locator('[data-table=results] th:has-text("Change")').isVisible()) && (await p.locator('.tagv text:has-text("−4.9 min")').count()) > 0); }
  { const t = await task('T5', 'See all a role does, in every process, and open one activity'); await find(t, 'Receptionist');
    await t.act(v === 'C' ? 'inspector' : 'page', 'click “Close the stay”', (p) => p.locator(`${x.use} ${link('checkout/close')}`).first().click());
    await t.done(async (p) => (await sel(p)) === 'el:checkout/close'); }
  if (v === 'A') { const t = await task('T5m', 'T5 with the mouse, from the Repository panel');
    await t.act('repository panel', 'open “Roles”', (p) => p.click('[data-f="nh-t-role"]'));
    await t.act('repository panel', 'click “Receptionist”', (p) => p.click('[data-f="n-role:recep"]'));
    await t.act('uses panel', 'click “Close the stay”', (p) => p.locator(`${x.use} ${link('checkout/close')}`).first().click());
    await t.done(async (p) => (await sel(p)) === 'el:checkout/close'); }
  { const t = await task('T6', 'Visit three places where a role is used'); await find(t, 'Receptionist');
    for (const [i, u] of ['checkin/greet', 'checkin/verify', 'checkout/close'].entries()) {
      if (i && v === 'B') await t.act('page bar', 'Back', (p) => p.click('[data-a="hist:-1"]'));
      if (i && v === 'C') await t.act('inspector', 'click “Receptionist”', (p) => p.locator('.insp [data-go="role:recep"]').first().click());
      await t.act(v === 'C' ? 'inspector' : v === 'A' && i ? 'uses panel' : 'page', `click the use ${u}`, (p) => p.locator(`${x.use} ${link(u)}`).last().click());
      if ((await sel(t.page)) !== `el:${u}`) throw new Error(`${v} T6: ${u}`);
    }
    await t.done(async (p) => (await sel(p)) === 'el:checkout/close'); }
  if (v === 'A') { const t = await task('T6m', 'T6 with the mouse, from the Repository panel');
    await t.act('repository panel', 'open “Roles”', (p) => p.click('[data-f="nh-t-role"]'));
    await t.act('repository panel', 'click “Receptionist”', (p) => p.click('[data-f="n-role:recep"]'));
    for (const u of ['checkin/greet', 'checkin/verify', 'checkout/close']) { await t.act('uses panel', `click the use ${u}`, (p) => p.locator(`${x.use} ${link(u)}`).last().click()); if ((await sel(t.page)) !== `el:${u}`) throw new Error(`T6m: ${u}`); }
    await t.done(async (p) => (await sel(p)) === 'el:checkout/close'); }
  { const t = await task('T7', 'Find the highest risk with no residual level and assess it');
    if (v === 'A') await t.act('layouts', 'layout “Risks”', (p) => p.click('[data-a="lay:risks"]'));
    if (v === 'B') await t.act('sections', 'section “Risks”', (p) => p.click('[data-a="to:view:register"]'));
    if (v === 'C') { await t.act('top bar', 'room “Repository”', (p) => p.click('[data-a="room:repo"]')); await t.act('repository list', '“Risk register”', (p) => p.click('[data-a="view:register"]')); }
    await t.act('risk register', 'click “Card fraud at the desk”, first without residual', (p) => p.click('[data-table=register] tr[data-go="risk:fraud"] td:first-child'));
    await t.scroll('inspector', 'to the residual pair', t.page.locator('[data-edit=ri]'));
    await t.act('inspector', 'choose the residual likelihood', (p) => p.selectOption('[data-edit=rl]', '2'));
    await t.act('inspector', 'choose the residual impact', (p) => p.selectOption('[data-edit=ri]', '3'));
    await t.done((p) => p.evaluate(() => get('risk:fraud').rl === 2 && get('risk:fraud').ri === 3)); }
  { const t = await task('T8', 'Find an activity with nobody responsible and give it one');
    await t.act('status bar', 'open Problems', (p) => p.click('[data-a=problems]'));
    await t.act('problems', 'type “Auditor” in the row of “File documents”, Enter', typeIn('[data-fix="r:role:el:archive/file"]', 'Auditor'));
    await t.done((p) => p.evaluate(() => get('el:archive/file').r?.[0] === 'role:auditor')); }
  { const t = await task('T9', 'Open one process out of 200 by name', 'data=large'); await find(t, 'Close weekly banquets');
    await t.done((p) => p.evaluate(() => document.body.innerText.includes('Close weekly banquets'))); }
  { const t = await task('T10', 'From a task to its risk, to the control of that risk, and back');
    await t.act('canvas', 'click “Take payment”', (p) => p.click(el('pay')));
    await t.act(v === 'B' ? 'page' : 'inspector', 'click the risk', (p) => p.click('.insp [data-go="risk:fraud"]'));
    await t.act(v === 'B' ? 'page' : 'inspector', 'click its control', (p) => p.click('.insp [data-go="control:token"]'));
    if (v === 'B') for (const n of [1, 2]) await t.act('page bar', `Back (${n})`, (p) => p.click('[data-a="hist:-1"]'));
    else await t.act('inspector', 'click “Take payment” in the trail', (p) => p.click('[data-a="trail:el:checkin/pay"]'));
    await t.done(async (p) => (await sel(p)) === 'el:checkin/pay'); }
}
const area = [];
for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080]]) for (const [n, f, q] of [['A Model', 'a-studio', ''], ['A Model, docks closed', 'a-studio', 'bare'], ['B Edit', 'b-library', 'at=edit:process:checkin'], ['C Modeler', 'c-two-rooms', '']]) {
  const p = await at(f, q); await p.setViewportSize({ width: w, height: h }); if (q === 'bare') await p.evaluate(() => { lay().d.left.open = false; lay().d.right.open = false; render(); }); await p.waitForTimeout(200);
  const b = await p.locator('.dia').first().boundingBox(); area.push({ name: n, window: `${w}x${h}`, canvas: `${Math.round(b.width)}x${Math.round(b.height)}`, share: `${Math.round((b.width * b.height) / (w * h) * 100)} %` }); await p.context().close();
}
results.area = area;
await report();
if (!process.argv.includes('--json')) console.table(area);
