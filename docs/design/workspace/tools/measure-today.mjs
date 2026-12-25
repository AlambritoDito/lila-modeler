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

// `before` reads the start, for an end that is a change. `way` is what must have been reached on the way,
// by whatever route, looked at after every action: an end alone cannot tell where a name was read (6.1),
// or a task that returns where it began. It follows the order of the task's own words; what they leave
// open, a list inside it, is taken in any order. It is a function: what has been seen starts anew in each run.
const drawn = async (p) => ({
  ids: await p.locator('.djs-shape').evaluateAll((all) => all.map((x) => x.getAttribute('data-element-id'))),
  connections: await p.locator('.djs-connection').count(),
});
const reached = (name) => ({ what: `“${name}” selected`, holds: async (p) => (await noDialog(p)) && selected(p, name) });
// Its card, or its form in the catalog.
const opened = (name) => ({ what: `“${name}” open`, holds: async (p) => (await shown(role(p, 'heading', name))) || shown(role(p, 'button', `Delete ${name}`)) });
// The names as what the task asks for: links or rows of a list. The shapes of the canvas are neither.
const link = (p, name) => role(p, 'button', name).or(role(p, 'rowheader', name)).filter({ visible: true });
const listed = (what, name) => ({ what, holds: (p) => shown(link(p, name)) });
// One row, entry of a list or paragraph that has both names says that one is of the other.
const together = (p, a, b) => shown(['listitem', 'article'].reduce((all, type) => all.or(p.getByRole(type)), p.getByRole('row'))
  .filter({ hasText: a }).filter({ hasText: b }).filter({ visible: true }));
// A use of the role: beside its name; or in a list that is all of the role: its card, its form in the
// catalog (which gives the uses by their id) or its column.
const USES = { 'Greet guest': /Greet guest|Task_Greet/, 'Verify booking': /Verify booking|Task_Verify/, 'Close the stay': /Close the stay|Task_Close/ };
const shownAsUse = async (p, name) => (await together(p, 'Receptionist', USES[name]))
  || ((await shown(link(p, USES[name]))) && ((await opened('Receptionist').holds(p)) || shown(role(p, 'columnheader', /^Receptionist/))));
// One by one, in any order and in as many views as it takes.
const seen = (name) => ({ what: `“${name}” shown as a use of “Receptionist”`, holds: (p) => shownAsUse(p, name) });
const visited = (name) => {
  let known = false;
  return { what: `“${name}” selected after it was shown as a use of “Receptionist”`,
    holds: async (p) => { if (known) return reached(name).holds(p); known = await shownAsUse(p, name); return false; } };
};
const anyUse = async (p) => { for (const name of Object.keys(USES)) if (await reached(name).holds(p)) return true; return false; };
const riskOfTask = { what: 'the risk of “Take payment”', holds: async (p) => (await together(p, 'Card fraud at the desk', /Take payment|Task_Payment/))
  || ((await shown(role(p, 'combobox', 'Risks 1'))) && (await role(p, 'combobox', 'Risks 1').inputValue()) === 'Card fraud at the desk') };
const assessed = async (p) => (await shown(role(p, 'button', 'Delete Card fraud at the desk')))
  && /^\d/.test(await chosen(p, 'Residual likelihood')) && /^\d/.test(await chosen(p, 'Residual impact'))
  && !(await shown(p.getByText('Residual not assessed')));

const TASKS = [
  // A new shape of that name, and one connection more: renaming or adding a loose task is not it.
  { id: 'T1', name: 'Add a task after another and name it', before: drawn,
    end: async (p, start) => {
      const added = shape(p, 'Add receipt');
      return (await added.count()) === 1 && !start.ids.includes(await added.getAttribute('data-element-id'))
        && (await drawn(p)).connections > start.connections;
    } },
  { id: 'T2', name: 'Give an activity a duration and run',
    end: async (p) => (await finished(p)) && shown(role(p, 'row', /^Review order /).getByRole('cell', { name: '7 min', exact: true })) },
  { id: 'T3', name: 'Run and read where cases wait most', end: async (p) => (await finished(p)) && shown(role(p, 'heading', 'Bottlenecks')) },
  { id: 'T4', name: 'Compare the run with another scenario, by activity', ran: true,
    end: (p) => shown(p.locator('.c5-mapa').nth(1).locator('.lila-delta')) },
  { id: 'T5', name: 'See all a role does, in every process, and open one activity', file: 'hotel.lila',
    way: () => [Object.keys(USES).map(seen)],
    end: anyUse },
  { id: 'T6', name: 'Visit three places where a role is used', file: 'hotel.lila',
    way: () => [Object.keys(USES).map(visited)],
    end: anyUse },
  { id: 'T7', name: 'Find the highest risk with no residual level and assess it', file: 'hotel.lila',
    // The form may be closed after both values are in it.
    before: async () => ({ seen: false }),
    way: (start) => [listed('“Card fraud at the desk” in a list of risks', 'Card fraud at the desk'),
      { what: 'its residual level', holds: async (p) => { start.seen = await assessed(p); return start.seen; } }],
    end: async (p, start) => (await noDialog(p) ? start.seen : assessed(p)) },
  // The task with nobody responsible, not its neighbour: it is the only one selected, by name.
  { id: 'T8', name: 'Find an activity with nobody responsible and give it one', file: 'hotel.lila',
    way: () => [listed('“File documents” in a list', 'File documents')],
    // Wherever it was given, it is read in “Documentation”: the check opens the tab, which is no action.
    end: async (p) => {
      if (!(await selected(p, 'File documents'))) return false;
      if (!(await shown(role(p, 'combobox', 'Role 1')))) await role(p.getByRole('complementary'), 'button', 'Documentation').evaluate((tab) => tab.click());
      return (await role(p, 'combobox', 'Role 1').count()) === 1 && (await role(p, 'combobox', 'Role 1').inputValue()) === 'Auditor'
        && (await chosen(p, 'Responsibility type 1')).startsWith('R ');
    } },
  { id: 'T9', name: 'Open one process out of 200 by name', file: 'synthetic-org-l-1.lila',
    end: async (p) => (await noDialog(p)) && banner(p, 'Process 137') },
  { id: 'T10', name: 'From a task to its risk, to the control of that risk, and back', file: 'hotel.lila',
    way: () => [reached('Take payment'), riskOfTask, opened('Card fraud at the desk'), opened('Card tokenisation')],
    end: reached('Take payment').holds },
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
// ⌘K is two actions: the shortcut, and the field (the typing and the Enter that picks the first row).
const palette = (name, done) => [
  step('⌘K', 'press ⌘K / Ctrl+K', (p) => p.keyboard.press(`${MOD}+k`), (p) => shown(dialog(p, 'Command palette'))),
  step('⌘K', `type “${name}”, Enter`, async (p) => { await p.keyboard.type(name); await p.keyboard.press('Enter'); }, done),
];
const residual = (name, index, done = () => true) => step('Catalog dialog', `choose the ${name.toLowerCase()}`,
  (p) => role(p, 'combobox', name).selectOption({ index }),
  async (p) => (await chosen(p, name)).startsWith(`${index} ·`) && done(p));
const documentation = (done) => click('right panel', 'tab “Documentation”', (p) => role(p, 'button', 'Documentation'), done);
// The card of a role lists its uses in every process; each is a link to the element.
const card = (name, has) => palette(name, (p) => shown(role(dialog(p, 'Object card'), 'button', has)));
const use = (name) => click('Object card', `click the use “${name}”`, (p) => role(dialog(p, 'Object card'), 'button', name), reached(name).holds);

let before; // T1: the diagram before appending
const classic = {
  T1: [
    onShape('Review order'),
    step('canvas', 'click “Append task” in its context pad',
      async (p) => { before = await drawn(p); await p.locator('.djs-context-pad.open').getByTitle('Append task').click(); },
      // A new shape, connected to the one it was appended to, with its name being edited.
      async (p) => (await shown(p.locator('.djs-direct-editing-content'))) && (await drawn(p)).ids.length > before.ids.length && (await drawn(p)).connections > before.connections),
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
  T5: [...card('Receptionist', 'Close the stay'), use('Close the stay')],
  // The card has said where the three are, so the other two are one tab away: shorter than the card again.
  // Starting with “Greet guest” takes as many actions and one change of surface more.
  T6: [
    ...card('Receptionist', 'Close the stay'), use('Close the stay'),
    click('process tabs', 'tab “Check-in”', (p) => role(p, 'button', 'Check-in'), async (p) => banner(p, 'Check-in') && shown(shape(p, 'Greet guest'))),
    onShape('Greet guest'),
    onShape('Verify booking'),
  ],
  T7: [
    ...openDialog('Risk register…', 'Risk register'),
    click('Risk register dialog', 'click “Card fraud at the desk”', (p) => role(p, 'button', 'Card fraud at the desk'),
      (p) => shown(role(p, 'button', 'Delete Card fraud at the desk'))),
    scroll('Catalog dialog', 'to the residual pair', (p) => role(p, 'combobox', 'Residual likelihood')),
    residual('Residual likelihood', 2),
    residual('Residual impact', 3, assessed),
  ],
  // The repository summary lists the activities without a responsible, each a link to the element.
  T8: [
    ...palette('Repository summary', (p) => shown(dialog(p, 'Repository summary'))),
    click('Repository summary', 'open “Activities without a responsible”', (p) => role(p, 'heading', 'Activities without a responsible'),
      (p) => shown(role(p, 'button', 'File documents'))),
    click('Repository summary', 'click “File documents”', (p) => role(p, 'button', 'File documents'),
      async (p) => (await noDialog(p)) && selected(p, 'File documents')),
    documentation((p) => shown(role(p, 'button', '+ Add responsibility'))),
    click('right panel', '“+ Add responsibility”', (p) => role(p, 'button', '+ Add responsibility'), (p) => shown(role(p, 'combobox', 'Role 1'))),
    step('right panel', 'type the role in its field, Enter', async (p) => {
      await role(p, 'combobox', 'Role 1').click();
      await p.keyboard.type('Auditor');
      await role(p, 'option', /^Auditor/).first().waitFor();
      await p.keyboard.press('ArrowDown');
      await p.keyboard.press('Enter');
    }, async (p) => (await role(p, 'combobox', 'Role 1').inputValue()) === 'Auditor'),
  ],
  // The process card picks any process by name, and each of its rows leads there. The process tree has
  // no search and ⌘K does not list processes.
  T9: [
    ...palette('Process card', (p) => shown(role(p, 'combobox', 'Process'))),
    step('Process card', 'choose “Process 137” in “Process”', (p) => role(p, 'combobox', 'Process').selectOption({ label: 'Process 137' }),
      async (p) => (await chosen(p, 'Process')) === 'Process 137' && shown(role(p, 'button', 'Task 50'))),
    click('Process card', 'click “Task 50”, one of its activities', (p) => role(p, 'button', 'Task 50').first(),
      async (p) => (await noDialog(p)) && banner(p, 'Process 137')),
  ],
  // The name of the risk is read in the task, not known beforehand (6.1).
  T10: [
    onShape('Take payment'),
    documentation(riskOfTask.holds),
    ...card('Card fraud', 'Card tokenisation'),
    click('Object card', 'click the control “Card tokenisation”', (p) => role(dialog(p, 'Object card'), 'button', 'Card tokenisation'),
      (p) => opened('Card tokenisation').holds(p)),
    step('Object card', 'close', (p) => p.keyboard.press('Escape'), reached('Take payment').holds),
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
    const before = await task.before?.(page);
    const ends = () => task.end(page, before);
    const missing = (task.way?.(before) ?? []).map((points) => new Set([points].flat()));
    const look = async () => {
      for (; missing.length > 0; missing.shift()) {
        for (const point of missing[0]) if (await point.holds(page)) missing[0].delete(point);
        if (missing[0].size > 0) return;
      }
    };
    const left = () => missing.flatMap((points) => [...points]);
    const all = left().length;
    // What already holds would prove nothing.
    await look();
    if (left().length < all || await ends()) throw new Error('its end holds before the first step');
    const t = new Task(task.id, task.name, page);
    for (const act of steps) { await act(t); await look(); }
    if (missing.length > 0) throw new Error(`not reached on the way: ${left().map((point) => point.what).join('; ')}`);
    await t.done(async () => { await until(`${task.id}: the end of the task`, ends); return true; });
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
