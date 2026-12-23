/**
 * The screens of Classic that `classic-shots.mjs` captures, as data (#1089), after the table “What
 * is seen” of docs/design/workspace/04-computer.md 4.8. One line per view: its id, the cell text of
 * the row that asks for it, and how to reach it. `t` is the walk of `classic-shots.mjs`; `t.S` is the
 * string catalog of the checkout being captured, so a reworded label shows in the picture instead of
 * cutting the run.
 */
export const SIZES = { '1280x720': { width: 1280, height: 720 }, '1440x900': { width: 1440, height: 900 }, '1920x1080': { width: 1920, height: 1080 }, '820x900': { width: 820, height: 900 } };
const ALL_SIZES = Object.keys(SIZES);
const LILA = ['lila-light', 'lila-dark'];
const OTHER_THEMES = ['eva-01', 'papel', 'tieso', 'akira', 'montana'];
const OTHER_DENSITIES = ['compacta', 'comoda'];

// --- the screens -----------------------------------------------------------------------------------

const MODEL = 'Model: nothing, a task (three tabs), a gateway, a lane, several elements, a map; File menu; ⌘K';
const SIMULATE = 'Simulate, six steps; running; Results, four tabs, heat map, tokens; Compare';
const CATALOG = 'Catalog, the nine views and the process card, attribute definitions, Settings (three tabs), one confirmation';
/** The two cards the issue adds to the table: the object card (#1010) and the repository summary (#930). */
const EXTRA = 'object card, repository summary';

const panelTab = (t, i) => t.page.locator('aside.panel .pestanas .pestana').nth(i).click();
const task = async (t, tab) => { await t.select('Task_Greet'); await panelTab(t, tab); };
const step = (id) => async (t) => { await t.mode('simular'); await t.page.click(`[data-paso="${id}"]`); };
const results = async (t) => {
  await t.mode('resultados');
  // The heat map and tokens toggles are there once there is a run.
  if (await t.page.locator('.c5-capas').count() === 0) await t.page.keyboard.press('Control+Enter');
  await t.page.waitForSelector('.c5-capas');
  await t.page.waitForSelector('#region-dock [role=tab]');
};
const resultTab = (i) => async (t) => { await results(t); await t.page.locator('#region-dock [role=tab]').nth(i).click(); };
/** Heat map and tokens are two toggles over the same canvas; `heat` and `tokens` say which stay on. */
const layers = (heat, tokens, at) => async (t) => {
  await resultTab(0)(t);
  for (const [i, on] of [heat, tokens].entries()) {
    const toggle = t.page.locator('.c5-capas button').nth(i);
    if ((await toggle.getAttribute('aria-pressed') === 'true') !== on) await toggle.click();
  }
  if (at !== undefined) await t.page.locator('.c5-deslizador').fill(String(at));
};
const view = (key) => async (t) => { await t.menu(t.S[key].abrir); await t.page.waitForSelector('dialog[open]'); };
const catalogObject = async (t) => {
  await t.menu(t.S.catalogo.panel.abrir);
  await t.page.locator('dialog[open] button.catalogo-objeto').first().click();
};
const settings = (tab) => async (t) => {
  await t.page.click(`button[aria-label="${t.S.app.ajustes}"]`);
  await t.page.click(`#ajustes-tab-${tab}`);
};

/** `stage`: the file the window is on (`hotel.lila` or a diagram with gateways and lanes). */
const screen = (row, id, go, stage = 'hotel') => ({ row, id, go, stage });

export const SCREENS = [
  screen(MODEL, 'model-nothing', (t) => t.mode('modelar')),
  screen(MODEL, 'model-task-properties', (t) => task(t, 0)),
  screen(MODEL, 'model-task-documentation', (t) => task(t, 1)),
  screen(MODEL, 'model-task-simulation', (t) => task(t, 2)),
  screen(CATALOG, 'attribute-definitions', async (t) => {
    await task(t, 0);
    await t.page.click(`aside.panel button:text-is("${t.S.atributos.definir}")`);
    await t.page.waitForSelector('dialog[open]');
  }),
  // Right to left: the context pad opens on the right of the selection and would take the next click.
  screen(MODEL, 'model-several', async (t) => {
    await t.select('Task_Payment', 'Task_Verify', 'Task_Greet');
    await t.page.waitForFunction(() => document.querySelectorAll('.djs-container .djs-element.selected').length === 3);
  }),
  screen(MODEL, 'model-file-menu', async (t) => { await t.page.click('details.menu-archivo > summary'); await t.page.waitForSelector('details.menu-archivo[open]'); }),
  screen(MODEL, 'model-command-palette', async (t) => { await t.page.keyboard.press('Control+k'); await t.page.waitForSelector('dialog[open]'); }),
  screen(MODEL, 'model-map', (t) => t.map('Hotel')),
  screen(MODEL, 'model-gateway', (t) => t.select('Gateway_Screening'), 'lanes'),
  screen(MODEL, 'model-lane', async (t) => {
    await t.deselect();
    await t.page.locator('.djs-container [data-element-id="Lane_Reviewer"] > .djs-hit').first().dispatchEvent('click');
    await t.page.waitForSelector('.djs-container [data-element-id="Lane_Reviewer"].selected');
  }, 'lanes'),
  ...['arrivals', 'times', 'routes', 'resources', 'calendars', 'run'].map((id, i) => screen(SIMULATE, `simulate-${i + 1}-${id}`, step(id))),
  screen(SIMULATE, 'simulate-running', async (t) => {
    await t.mode('simular');
    await t.page.evaluate(() => { window.__holdWorker = true; });
    await t.page.click('.boton.ejecutar');
    await t.page.waitForSelector('.boton.cancelar');
  }),
  screen(SIMULATE, 'results-tasks', resultTab(0)),
  screen(SIMULATE, 'results-full', resultTab(1)),
  screen(SIMULATE, 'results-log', resultTab(2)),
  screen(SIMULATE, 'results-warnings', resultTab(3)),
  screen(SIMULATE, 'results-heatmap', layers(true, false)),
  screen(SIMULATE, 'results-tokens', layers(false, true, 500)),
  screen(SIMULATE, 'compare', async (t) => {
    await results(t);
    await t.page.click('.c5-comparar-boton');
    await t.page.locator('.c5-comparar-lista .c5-escenario-fila').first().click();
    await t.page.waitForSelector('.c5-comparar-lista', { state: 'detached' });
    await t.page.waitForSelector('.c5-capas', { state: 'detached' });
  }),
  screen(CATALOG, 'catalog', catalogObject),
  screen(CATALOG, 'view-raci', view('raci')),
  screen(CATALOG, 'view-tables', view('tablas')),
  screen(CATALOG, 'view-text', view('texto')),
  screen(CATALOG, 'view-process-tree', view('arbolProcesos')),
  screen(CATALOG, 'view-organization', view('organigrama')),
  screen(CATALOG, 'view-risk-register', view('registroRiesgos')),
  screen(CATALOG, 'view-risk-heatmap', view('mapaRiesgos')),
  screen(CATALOG, 'view-risk-matrix', view('matrizRiesgos')),
  screen(CATALOG, 'process-card', view('fichaProceso')),
  screen(EXTRA, 'repository-summary', view('resumenRepositorio')),
  screen(EXTRA, 'object-card', async (t) => {
    await catalogObject(t);
    await t.page.click(`dialog[open] button:text-is("${t.S.fichaObjeto.abrir}")`);
    await t.page.waitForSelector('dialog[open] :text("Auditor")');
  }),
  screen(CATALOG, 'settings-general', settings('general')),
  screen(CATALOG, 'settings-appearance', settings('apariencia')),
  screen(CATALOG, 'settings-shortcuts', settings('atajos')),
  screen(CATALOG, 'confirm-delete-process', async (t) => {
    await t.tab('Archive');
    await t.page.click(`button[aria-label="${t.S.procesos.borrarProceso('Archive')}"]`);
    await t.page.waitForSelector('dialog[open]');
  }),
];

// --- the rows of the table -------------------------------------------------------------------------

const modelAndResults = (s) => s.row === MODEL || s.id.startsWith('results-');

/** One entry per row of the table: its “What” cell, and the sizes, themes, languages and densities. */
export const ROWS = [
  { what: MODEL, screens: (s) => s.row === MODEL, sizes: ALL_SIZES, themes: LILA },
  { what: SIMULATE, screens: (s) => s.row === SIMULATE, sizes: ALL_SIZES, themes: LILA },
  { what: CATALOG, screens: (s) => s.row === CATALOG || s.row === EXTRA, sizes: ['1440x900'], themes: LILA },
  { what: 'All of the above', screens: () => true, sizes: ['1440x900'], themes: ['lila-light'], languages: ['es'] },
  { what: 'Model and Results', screens: modelAndResults, sizes: ['1440x900'], themes: OTHER_THEMES },
  // “compact and comfortable” of the last row: with Lila Light, in English.
  { what: 'Model and Results', screens: modelAndResults, sizes: ['1440x900'], themes: ['lila-light'], densities: OTHER_DENSITIES },
];

/** The windows to open: one per theme, language, density and size, with its screens in walk order. */
export function windows() {
  const found = new Map();
  for (const row of ROWS) {
    for (const size of row.sizes) for (const theme of row.themes) for (const language of row.languages ?? ['en']) for (const density of row.densities ?? ['normal']) {
      const name = `${theme}_${language}_${density}_${size}`;
      const entry = found.get(name) ?? { name, theme, language, density, size, ids: new Set() };
      for (const s of SCREENS.filter(row.screens)) entry.ids.add(s.id);
      found.set(name, entry);
    }
  }
  return [...found.values()].map(({ ids, ...w }) => ({ ...w, screens: SCREENS.filter((s) => ids.has(s.id)) }));
}
