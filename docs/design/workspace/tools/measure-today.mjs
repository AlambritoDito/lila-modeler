// The ten tasks on the app as it is. See ../06-measurements.md.
//   URL=http://127.0.0.1:5915/ FIXTURES=<folder with hotel.lila and synthetic-org-l-1.lila> \
//   PLAYWRIGHT_CORE=… CHROME=… node docs/design/workspace/tools/measure-today.mjs
import { newPage, Task, report } from './recorder.mjs';

const app = () => newPage(`${process.env.URL}?editor`);
const file = 'details.menu-archivo';
const openMenu = (t) => t.act('File menu', 'open the File menu', (p) => p.click(`${file} > summary`));
const pick = (t, name) => t.act('File menu', `choose “${name}”`, (p) => p.click(`${file} button:text-is("${name}")`), 900);
async function repo(name) {
  const p = await app();
  await p.click(`${file} > summary`);
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click(`${file} button:text-is("Open")`)]);
  await chooser.setFiles(`${process.env.FIXTURES}/${name}`);
  await p.waitForTimeout(name.includes('-l-') ? 5000 : 1500);
  return p;
}
const shape = (id) => `.djs-element[data-element-id="${id}"] .djs-hit`;
const dlg = 'dialog[open]';
const selected = (p) => p.$$eval('.djs-shape.selected', (s) => s.map((x) => x.getAttribute('data-element-id')));

{ const t = new Task('T1', 'Add a task after another and name it', await app());
  await t.act('canvas', 'click “Review order”', (p) => p.locator(shape('Task_Revisar')).first().click());
  await t.act('canvas', 'click “Append task” in its context pad', (p) => p.locator('.djs-context-pad.open .bpmn-icon-task').first().click());
  await t.act('canvas', 'type the name, Enter', async (p) => { await p.keyboard.type('Add receipt'); await p.keyboard.press('Enter'); });
  await t.done((p) => p.locator('text=Add receipt').first().isVisible()); }

{ // Like the prototypes, it starts on an activity that already has a constant duration, so no distribution is chosen.
  const t = new Task('T2', 'Give an activity a duration and run', await app());
  await t.act('canvas', 'click “Review order”', (p) => p.locator(shape('Task_Revisar')).first().click());
  await t.act('right panel', 'click “Edit in Times”', (p) => p.click('text=Edit in Times'), 700);
  const field = t.page.locator('aside.panel input[type=number]:visible, aside.panel input[inputmode=decimal]:visible, aside.panel .campo-distribucion input:visible').first();
  if (!(Number(await field.inputValue()) > 0)) throw new Error('T2: the activity had no constant duration');
  await t.act('right panel', 'type the value', async () => { await field.fill('7'); await field.press('Tab'); });
  await t.act('right panel', 'press ⌘↩', (p) => p.keyboard.press('Meta+Enter'), 5000);
  await t.done((p) => p.locator('.modo.activo:has-text("Results")').isVisible()); }

{ const t = new Task('T3', 'Run and read where cases wait most', await app());
  await t.act('canvas', 'press ⌘↩', (p) => p.keyboard.press('Meta+Enter'), 5000);
  await t.done((p) => p.locator('aside.panel >> text=Bottlenecks').first().isVisible()); }

{ const p0 = await app(); await p0.keyboard.press('Meta+Enter'); await p0.waitForTimeout(5000);
  const t = new Task('T4', 'Compare the run with another scenario, by activity', p0);
  await t.act('sub-bar', 'open “Compare with…”', (p) => p.click('.c5-comparar-con summary, .c5-comparar-con button'));
  await t.act('sub-bar', 'choose “TO-BE 3 cashiers”', (p) => p.click('text=TO-BE 3 cashiers'), 6000);
  // The second map labels each activity with the difference in waiting: no third action is needed.
  await t.done((p) => p.locator('.c5-mapa').last().locator('.lila-delta').first().isVisible()); }

{ const t = new Task('T5', 'See all a role does, in every process, and open one activity', await repo('hotel.lila'));
  await openMenu(t); await pick(t, 'RACI matrix…');
  await t.act('RACI dialog', 'scope “All processes”', (p) => p.click(`${dlg} label:has-text("All processes")`), 800);
  await t.act('RACI dialog', 'click “Close the stay”', (p) => p.click(`${dlg} button:has-text("Close the stay"), ${dlg} a:has-text("Close the stay")`), 1500);
  await t.done(async (p) => (await selected(p)).includes('Task_Close')); }

{ const t = new Task('T6', 'Visit three places where a role is used', await repo('hotel.lila'));
  for (const use of ['Task_Greet', 'Task_Verify', 'Task_Close']) {
    await openMenu(t); await pick(t, 'Catalog…');
    await t.act('Catalog dialog', 'click “Receptionist”', (p) => p.click(`${dlg} button:has-text("Receptionist")`), 500);
    await t.act('Catalog dialog', `click the use ${use}`, (p) => p.click(`${dlg} button:has-text("${use}")`), 1500);
  }
  await t.done(async (p) => (await selected(p)).includes('Task_Close')); }

{ const t = new Task('T7', 'Find the highest risk with no residual level and assess it', await repo('hotel.lila'));
  await openMenu(t); await pick(t, 'Risk register…');
  await t.act('Risk register dialog', 'click “Card fraud at the desk”', (p) => p.click(`${dlg} button:has-text("Card fraud"), ${dlg} a:has-text("Card fraud")`), 900);
  const field = (n) => t.page.locator(`${dlg} label:has-text("${n}") select, ${dlg} select[aria-label="${n}"]`).first();
  await t.scroll('Catalog dialog', 'to the residual pair', field('Residual likelihood'));
  await t.act('Catalog dialog', 'choose the residual likelihood', () => field('Residual likelihood').selectOption({ index: 2 }), 700);
  await t.act('Catalog dialog', 'choose the residual impact', () => field('Residual impact').selectOption({ index: 3 }), 700);
  await t.done(async (p) => !(await p.locator(`${dlg} >> text=Residual not assessed`).isVisible())); }

{ const t = new Task('T8', 'Find an activity with nobody responsible and give it one', await repo('hotel.lila'));
  await openMenu(t); await pick(t, 'Tables…');
  await t.act('Tables dialog', 'tab “Elements”', (p) => p.locator(`${dlg} >> text="Elements"`).first().click(), 500);
  await t.act('Tables dialog', 'scope “All processes”', (p) => p.click(`${dlg} label:has-text("All processes")`), 700);
  await t.act('Tables dialog', 'read the empty cells of “Responsible”, double-click the row of “File documents”', (p) => p.locator(`${dlg} [role=rowheader]:text-is("File documents")`).first().dblclick(), 1500);
  if (await t.page.locator(dlg).count() > 0) throw new Error('T8: the row did not open the element');
  const opened = await selected(t.page); if (!opened.some((id) => /^Task_/.test(id))) throw new Error(`T8: opened ${opened}, not the task`);
  await t.act('right panel', 'tab “Documentation”', (p) => p.click('.pestana:has-text("Documentation")'));
  await t.act('right panel', '“+ Add responsibility”', (p) => p.click('text=+ Add responsibility'));
  await t.act('right panel', 'type the role in its field, Enter', async (p) => { await p.locator('aside.panel input[aria-label="Role 1"], aside.panel input[placeholder="Pick a role"]').first().click(); await p.keyboard.type('Auditor'); await p.waitForTimeout(300); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); }, 700);
  await t.done((p) => p.evaluate(() => [...document.querySelectorAll('aside.panel input')].some((i) => i.value === 'Auditor'))); }

{ const t = new Task('T9', 'Open one process out of 200 by name', await repo('synthetic-org-l-1.lila'));
  // Shorter than the process tree (8: menu, entry, four pages of scrolling, row, “Open”), which has no search.
  await openMenu(t); await pick(t, 'Tables…');
  await t.act('Tables dialog', 'tab “Elements”', (p) => p.locator(`${dlg} >> text="Elements"`).first().click(), 1500);
  await t.act('Tables dialog', 'scope “All processes”', (p) => p.click(`${dlg} label:has-text("All processes")`), 4000);
  await t.act('Tables dialog', 'type “process-137” in the filter', (p) => p.fill(`${dlg} input[aria-label="Filter the table"]`, 'process-137'), 2500);
  await t.act('Tables dialog', 'double-click its first element', (p) => p.locator(`${dlg} [role=rowheader]:text-is("Start")`).first().dblclick(), 5000);
  await t.done((p) => p.locator('.archivo:has-text("Process 137")').isVisible()); }

{ const t = new Task('T10', 'From a task to its risk, to the control of that risk, and back', await repo('hotel.lila'));
  await t.act('canvas', 'click “Take payment”', (p) => p.locator(shape('Task_Payment')).first().click());
  await t.act('right panel', 'tab “Documentation” (names the risk; it is not a link)', (p) => p.click('.pestana:has-text("Documentation")'));
  await openMenu(t); await pick(t, 'Catalog…');
  const risk = t.page.locator(`${dlg} button:has-text("Card fraud at the desk")`).first();
  await t.scroll('Catalog dialog', 'to the risks', risk);
  await t.act('Catalog dialog', 'click “Card fraud at the desk”', () => risk.click(), 500);
  const control = t.page.locator(`${dlg} button:has-text("Card tokenisation")`).first();
  await t.act('Catalog dialog', 'click “Card tokenisation” in the list (the reference is not a link)', () => control.click(), 500);
  await t.act('Catalog dialog', 'close', (p) => p.keyboard.press('Escape'));
  await t.done(async (p) => (await selected(p)).includes('Task_Payment')); }

await report();
