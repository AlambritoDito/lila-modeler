// The ten tasks on the app, one list of steps per interface. See ../06-measurements.md.
//   URL=http://127.0.0.1:5915/ FIXTURES=<folder with hotel.lila and synthetic-org-l-1.lila> \
//   PLAYWRIGHT_CORE=… CHROME=… node docs/design/workspace/tools/measure-today.mjs [--interface classic|studio] [--json]
// Exit code 1 if a task does not reach its end: it is reported as failed and not counted.
import { parseArgs } from 'node:util';
import { newPage, Task, report, results } from './recorder.mjs';

const { values: flags } = parseArgs({ options: { interface: { type: 'string', default: 'classic' }, json: { type: 'boolean' } } });
if (!['classic', 'studio'].includes(flags.interface)) throw new Error(`--interface is classic or studio, not ${flags.interface}`);

// Nothing waits a fixed time: it waits until the state it asks for is there, however slow the machine.
const LIMIT = 120_000;
async function until(what, holds) {
  for (const end = Date.now() + LIMIT; !(await holds());) {
    if (Date.now() > end) throw new Error(`never happened: ${what}`);
    await new Promise((next) => setTimeout(next, 100));
  }
}

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const role = (p, type, name) => p.getByRole(type, { name, exact: typeof name === 'string' });
const shown = (locator) => locator.first().isVisible();
// The shapes of the canvas have no role: they are found by the name written on them.
const shape = (p, name) => p.locator('.djs-shape').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) });
const selected = async (p, name) => {
  const names = await p.locator('.djs-shape.selected').allTextContents();
  return names.length === 1 && names[0].trim() === name;
};
const noDialog = async (p) => (await p.getByRole('dialog').count()) === 0;
const banner = (p, text) => shown(p.getByRole('banner').filter({ hasText: text }));
const chosen = (p, name) => role(p, 'combobox', name).locator('option:checked').textContent();
const finished = (p) => shown(p.getByRole('status').filter({ hasText: 'Run finished' }));

// --- The ten tasks: where each starts and how it must end, the same for every interface. ---

const TASKS = [
  { id: 'T1', name: 'Add a task after another and name it', end: (p) => shown(shape(p, 'Add receipt')) },
  { id: 'T2', name: 'Give an activity a duration and run',
    end: async (p) => (await finished(p)) && shown(role(p, 'row', /^Review order /).getByRole('cell', { name: '7 min', exact: true })) },
  { id: 'T3', name: 'Run and read where cases wait most', end: async (p) => (await finished(p)) && shown(role(p, 'heading', 'Bottlenecks')) },
  { id: 'T4', name: 'Compare the run with another scenario, by activity', ran: true,
    end: (p) => shown(p.locator('.c5-mapa').nth(1).locator('.lila-delta')) },
  { id: 'T5', name: 'See all a role does, in every process, and open one activity', file: 'hotel.lila',
    end: async (p) => (await noDialog(p)) && selected(p, 'Close the stay') },
  { id: 'T6', name: 'Visit three places where a role is used', file: 'hotel.lila',
    end: async (p) => (await noDialog(p)) && selected(p, 'Close the stay') },
  { id: 'T7', name: 'Find the highest risk with no residual level and assess it', file: 'hotel.lila',
    end: async (p) => (await shown(role(p, 'button', 'Delete Card fraud at the desk')))
      && /^\d/.test(await chosen(p, 'Residual likelihood')) && /^\d/.test(await chosen(p, 'Residual impact'))
      && !(await shown(p.getByText('Residual not assessed'))) },
  // The task with nobody responsible, not its neighbour: it is the only one selected, by name.
  { id: 'T8', name: 'Find an activity with nobody responsible and give it one', file: 'hotel.lila',
    end: async (p) => (await selected(p, 'File documents')) && (await role(p, 'combobox', 'Role 1').count()) === 1
      && (await role(p, 'combobox', 'Role 1').inputValue()) === 'Auditor' },
  { id: 'T9', name: 'Open one process out of 200 by name', file: 'synthetic-org-l-1.lila',
    end: async (p) => (await noDialog(p)) && banner(p, 'Process 137') },
  { id: 'T10', name: 'From a task to its risk, to the control of that risk, and back', file: 'hotel.lila',
    end: async (p) => (await noDialog(p)) && selected(p, 'Take payment') },
];

// --- Steps of the classic interface: what is done, and what shows that it was. ---

/** One action: surface, description, the input, and the state that proves it did what it says. */
const step = (surface, what, run, done) => (t) => t.act(surface, what, run, () => until(`${t.id}, ${what}`, () => done(t.page)));
const scroll = (surface, what, target) => (t) => t.scroll(surface, what, target(t.page));

const click = (surface, what, target, done) => step(surface, what, (p) => target(p).click(), done);
const onShape = (name) => click('canvas', `click “${name}”`, (p) => shape(p, name).locator('.djs-hit'), (p) => selected(p, name));
const dialog = (p, name) => role(p, 'dialog', name);
const fromMenu = (name, done) => [
  click('File menu', 'open the File menu', (p) => p.getByRole('banner').getByText('File', { exact: true }), (p) => shown(role(p, 'button', name))),
  click('File menu', `choose “${name}”`, (p) => role(p, 'button', name), done),
];
const openDialog = (entry, name) => fromMenu(entry, (p) => shown(dialog(p, name)));
const allProcesses = (surface, done) => step(surface, 'scope “All processes”', (p) => role(p, 'radio', 'All processes').check(), done);
const run = (surface) => step(surface, 'press ⌘↩ / Ctrl+Enter', (p) => p.keyboard.press(`${MOD}+Enter`), finished);
const elements = [
  ...openDialog('Tables…', 'Tables'),
  click('Tables dialog', 'tab “Elements”', (p) => role(p, 'tab', 'Elements'), (p) => shown(role(p, 'grid', 'Elements'))),
];
const catalogButton = (p, name) => role(dialog(p, 'Catalog'), 'navigation', 'Catalog objects').getByRole('button', { name });
const residual = (name, index) => step('Catalog dialog', `choose the ${name.toLowerCase()}`,
  (p) => role(p, 'combobox', name).selectOption({ index }),
  async (p) => (await chosen(p, name)).startsWith(`${index} ·`));
const shownDocumentation = (field) => click('right panel', 'tab “Documentation”', (p) => role(p, 'button', 'Documentation'), (p) => shown(field(p)));
// A use in the catalog is named by the id of the element; the diagram names it by its label.
const visit = (id, name) => [
  ...openDialog('Catalog…', 'Catalog'),
  click('Catalog dialog', 'click “Receptionist”', (p) => catalogButton(p, /^Receptionist /), (p) => shown(role(p, 'button', new RegExp(`· ${id} ·`)))),
  click('Catalog dialog', `click the use ${id}`, (p) => role(p, 'button', new RegExp(`· ${id} ·`)), async (p) => (await noDialog(p)) && selected(p, name)),
];

let before; // T1: shapes and connections before appending
const drawn = async (p) => [await p.locator('.djs-shape').count(), await p.locator('.djs-connection').count()];
const classic = {
  T1: [
    onShape('Review order'),
    step('canvas', 'click “Append task” in its context pad',
      async (p) => { before = await drawn(p); await p.locator('.djs-context-pad.open').getByTitle('Append task').click(); },
      // A new shape, connected to the one it was appended to, with its name being edited.
      async (p) => (await shown(p.locator('.djs-direct-editing-content'))) && (await drawn(p)).every((n, i) => n > before[i])),
    step('canvas', 'type the name, Enter', async (p) => { await p.keyboard.type('Add receipt'); await p.keyboard.press('Enter'); },
      async (p) => (await p.locator('.djs-direct-editing-content').count()) === 0 && shown(shape(p, 'Add receipt'))),
  ],
  // Like the prototypes, it starts on an activity that already has a constant duration, so no distribution is chosen.
  T2: [
    onShape('Review order'),
    click('right panel', 'click “Edit in Times”', (p) => role(p, 'button', 'Edit in Times'),
      async (p) => (await shown(role(p, 'textbox', 'Value'))) && Number(await role(p, 'textbox', 'Value').inputValue()) > 0),
    step('right panel', 'type the value, Enter', async (p) => { await role(p, 'textbox', 'Value').fill('7'); await role(p, 'textbox', 'Value').press('Enter'); },
      (p) => shown(role(p, 'tabpanel', /^Times/).filter({ hasText: /Mean duration\s*7 min/ }))),
    run('right panel'),
  ],
  T3: [run('canvas')],
  T4: [
    click('sub-bar', 'open “Compare with…”', (p) => role(p, 'button', /^Compare with/), (p) => shown(role(p, 'button', /^TO-BE 3 cashiers/))),
    // The second map labels each activity with the difference in waiting: no third action is needed.
    click('sub-bar', 'choose “TO-BE 3 cashiers”', (p) => role(p, 'button', /^TO-BE 3 cashiers/), (p) => shown(p.locator('.c5-mapa').nth(1).locator('.lila-delta'))),
  ],
  T5: [
    ...openDialog('RACI matrix…', 'RACI matrix'),
    allProcesses('RACI dialog', (p) => shown(role(p, 'button', 'Close the stay'))),
    click('RACI dialog', 'click “Close the stay”', (p) => role(p, 'button', 'Close the stay'), async (p) => (await noDialog(p)) && selected(p, 'Close the stay')),
  ],
  T6: [...visit('Task_Greet', 'Greet guest'), ...visit('Task_Verify', 'Verify booking'), ...visit('Task_Close', 'Close the stay')],
  T7: [
    ...openDialog('Risk register…', 'Risk register'),
    click('Risk register dialog', 'click “Card fraud at the desk”', (p) => role(p, 'button', 'Card fraud at the desk'),
      (p) => shown(role(p, 'button', 'Delete Card fraud at the desk'))),
    scroll('Catalog dialog', 'to the residual pair', (p) => role(p, 'combobox', 'Residual likelihood')),
    residual('Residual likelihood', 2),
    residual('Residual impact', 3),
  ],
  T8: [
    ...elements,
    allProcesses('Tables dialog', (p) => shown(role(p, 'rowheader', 'File documents'))),
    step('Tables dialog', 'read the empty cells of “Responsible”, double-click the row of “File documents”',
      (p) => role(p, 'rowheader', 'File documents').dblclick(), async (p) => (await noDialog(p)) && selected(p, 'File documents')),
    shownDocumentation((p) => role(p, 'button', '+ Add responsibility')),
    click('right panel', '“+ Add responsibility”', (p) => role(p, 'button', '+ Add responsibility'), (p) => shown(role(p, 'combobox', 'Role 1'))),
    step('right panel', 'type the role in its field, Enter', async (p) => {
      await role(p, 'combobox', 'Role 1').click();
      await p.keyboard.type('Auditor');
      await role(p, 'option', /^Auditor/).first().waitFor();
      await p.keyboard.press('ArrowDown');
      await p.keyboard.press('Enter');
    }, async (p) => (await role(p, 'combobox', 'Role 1').inputValue()) === 'Auditor'),
  ],
  // Shorter than the process tree (8: menu, entry, four pages of scrolling, row, “Open”), which has no search.
  T9: [
    ...elements,
    allProcesses('Tables dialog', (p) => shown(dialog(p, 'Tables').getByRole('status').filter({ hasText: /^\d{4,} rows$/ }))),
    step('Tables dialog', 'type “process-137” in the filter', (p) => role(p, 'searchbox', 'Filter the table').fill('process-137'),
      (p) => shown(dialog(p, 'Tables').getByRole('status').filter({ hasText: /^\d+ of \d+ rows$/ }))),
    step('Tables dialog', 'double-click its first element', (p) => role(p, 'rowheader', 'Start').first().dblclick(),
      async (p) => (await noDialog(p)) && banner(p, 'Process 137')),
  ],
  T10: [
    onShape('Take payment'),
    shownDocumentation((p) => role(p, 'combobox', 'Risks 1')), // names the risk; it is not a link
    ...openDialog('Catalog…', 'Catalog'),
    scroll('Catalog dialog', 'to the risks', (p) => catalogButton(p, /^Card fraud at the desk/)),
    click('Catalog dialog', 'click “Card fraud at the desk”', (p) => catalogButton(p, /^Card fraud at the desk/),
      (p) => shown(role(p, 'button', 'Delete Card fraud at the desk'))),
    click('Catalog dialog', 'click “Card tokenisation” in the list (the reference is not a link)', (p) => catalogButton(p, /^Card tokenisation /),
      (p) => shown(role(p, 'button', 'Delete Card tokenisation'))),
    step('Catalog dialog', 'close', (p) => p.keyboard.press('Escape'), async (p) => (await noDialog(p)) && selected(p, 'Take payment')),
  ],
};
// Studio's lists stay empty until the views exist (#1137).
const STEPS = { classic, studio: {} };

// --- Runner ---

/** The app with the task's repository open, its diagram drawn and, for T4, a finished run. */
async function start(task) {
  const p = await newPage(`${process.env.URL}?editor`);
  p.setDefaultTimeout(LIMIT);
  const ready = () => until(`${task.id}: the diagram is drawn`, async () => (await p.locator('.djs-shape').count()) > 0 && role(p, 'button', 'Run simulation').isEnabled());
  await ready();
  if (task.file) {
    await p.getByRole('banner').getByText('File', { exact: true }).click();
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), role(p, 'button', 'Open').click()]);
    await chooser.setFiles(`${process.env.FIXTURES}/${task.file}`);
    // Every fixture replaces the sample: its process is another one.
    await until(`${task.id}: ${task.file} is open`, async () => banner(p, task.file === 'hotel.lila' ? 'Check-in' : 'Process 000'));
    await ready();
  }
  if (task.ran) {
    await p.keyboard.press(`${MOD}+Enter`);
    await until(`${task.id}: the run it starts with`, () => finished(p));
  }
  return p;
}

const notCounted = [];
for (const task of TASKS) {
  const steps = STEPS[flags.interface][task.id] ?? [];
  if (steps.length === 0) { notCounted.push(`${task.id}  not built  ${task.name}`); continue; }
  let page;
  try {
    page = await start(task);
    // An end that already holds would prove nothing.
    if (await task.end(page)) throw new Error('its end holds before the first step');
    const t = new Task(task.id, task.name, page);
    for (const act of steps) await act(t);
    await t.done(async (p) => { await until(`${task.id}: the end of the task`, () => task.end(p)); return true; });
  } catch (error) {
    process.exitCode = 1;
    notCounted.push(`${task.id}  FAILED, not counted: ${error.message.split('\n')[0]}`);
    await page?.context().close();
  }
}

await report();
if (!flags.json) {
  const total = (key) => results.reduce((sum, r) => sum + r[key], 0);
  for (const line of notCounted) console.log(line);
  console.log(`Total (${flags.interface}, ${results.length} of ${TASKS.length} tasks): ${total('actions')} actions, ${total('crossings')} changes of surface, ${total('covers')} covered`);
} else for (const line of notCounted) console.error(line);
