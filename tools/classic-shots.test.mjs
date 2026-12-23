import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { afterAll, describe, expect, it } from 'vitest';

import { ROWS, SCREENS, SIZES, windows } from './classic-screens.mjs';
import { compareFolders, compareImages } from './classic-shots.mjs';

/** An 8-bit RGB PNG of `width`×`height`, each pixel `colour(x, y)`, its rows written with `filter`. */
function png(width, height, colour, filter = 0) {
  const raw = [];
  for (let y = 0; y < height; y += 1) {
    const row = Array.from({ length: width }, (_, x) => colour(x, y)).flat();
    const up = y === 0 ? row.map(() => 0) : Array.from({ length: width }, (_, x) => colour(x, y - 1)).flat();
    const left = (i) => (i >= 3 ? row[i - 3] : 0);
    raw.push(filter, ...row.map((v, i) => (v - [0, left(i), up[i]][filter]) & 255));
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND', Buffer.alloc(0))]);
}

const square = (left) => (x, y) => (x >= left && x < left + 4 && y >= 2 && y < 6 ? [30, 0, 60] : [250, 250, 250]);

describe('the comparison of two captures', () => {
  it('finds nothing in the same pixels, however the file wrote them', () => {
    expect(compareImages(png(12, 8, square(2)), png(12, 8, square(2)))).toBeNull();
    expect(compareImages(png(12, 8, square(2), 1), png(12, 8, square(2), 2))).toBeNull();
  });

  it('reports a shift of one pixel', () => {
    expect(compareImages(png(12, 8, square(2)), png(12, 8, square(3)))).toEqual({ pixels: 8, box: { left: 2, top: 2, width: 5, height: 4 } });
  });

  it('reports one step of one colour channel in one pixel', () => {
    const other = (x, y) => (x === 7 && y === 1 ? [250, 249, 250] : square(2)(x, y));
    expect(compareImages(png(12, 8, square(2)), png(12, 8, other))).toEqual({ pixels: 1, box: { left: 7, top: 1, width: 1, height: 1 } });
  });

  it('reports another size', () => {
    expect(compareImages(png(12, 8, square(2)), png(12, 9, square(2)))).toEqual({ size: '12x8 → 12x9' });
  });
});

describe('the exit code of a comparison', () => {
  const root = mkdtempSync(join(tmpdir(), 'classic-shots-test-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const folder = (name, image, { failed = [], size = '12x8', index = true } = {}) => {
    const path = join(root, name);
    mkdirSync(join(path, 'w'), { recursive: true });
    if (image !== undefined) writeFileSync(join(path, 'w/a.png'), image);
    if (index) writeFileSync(join(path, 'captures.json'), JSON.stringify({ shots: { 'w/a': size }, failed }));
    return path;
  };
  const run = (b, options) => compareFolders(folder('base', png(12, 8, square(2))), folder(b, png(12, 8, square(2)), options), join(root, 'report'), () => {});

  it('is 0 for equal captures and 1 for different pixels or a page that reaches further', () => {
    expect(run('same')).toBe(0);
    expect(compareFolders(folder('base', png(12, 8, square(2))), folder('moved', png(12, 8, square(3))), join(root, 'report'), () => {})).toBe(1);
    expect(readFileSync(join(root, 'report/report.html'), 'utf8')).toContain('1 of 1 captures differ');
    expect(run('wider', { size: '40x8' })).toBe(1);
  });

  it('is 2 for a run that was cut, that failed, or that lost a picture', () => {
    expect(run('cut', { index: false })).toBe(2);
    expect(run('failed', { failed: ['w/b: timeout'] })).toBe(2);
    expect(compareFolders(folder('base', png(12, 8, square(2))), folder('lost', undefined), join(root, 'report'), () => {})).toBe(2);
  });
});

describe('the list of screens and the table of 4.8', () => {
  const doc = readFileSync(new URL('../docs/design/workspace/04-computer.md', import.meta.url), 'utf8');
  const table = doc.slice(doc.indexOf('**What is seen.**'), doc.indexOf('**What it does.**')).split('\n').filter((l) => l.startsWith('| ')).slice(1)
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  table.forEach((row, i) => row.forEach((cell, j) => { if (cell === 'same') row[j] = table[i - 1][j]; }));
  const steps = ['arrivals', 'times', 'routes', 'resources', 'calendars', 'run'].map((id, i) => `simulate-${i + 1}-${id}`);
  /** Every item of the “What” column, and the screens that show it. */
  const items = {
    'Model: nothing': ['model-nothing'], 'a task (three tabs)': ['model-task-properties', 'model-task-documentation', 'model-task-simulation'],
    'a gateway': ['model-gateway'], 'a lane': ['model-lane'], 'several elements': ['model-several'], 'a map': ['model-map'], 'File menu': ['model-file-menu'], '⌘K': ['model-command-palette'],
    'Simulate, six steps': steps, running: ['simulate-running'], 'Results, four tabs': ['results-tasks', 'results-full', 'results-log', 'results-warnings'],
    'heat map': ['results-heatmap'], tokens: ['results-tokens'], Compare: ['compare'],
    'Catalog, the nine views and the process card': ['catalog', 'view-raci', 'view-tables', 'view-text', 'view-process-tree', 'view-organization', 'view-risk-register', 'view-risk-heatmap', 'view-risk-matrix', 'process-card'],
    'attribute definitions': ['attribute-definitions'], 'Settings (three tabs)': ['settings-general', 'settings-appearance', 'settings-shortcuts'], 'one confirmation': ['confirm-delete-process'],
  };
  const others = { 'All of the above': () => Object.values(items).flat(), 'Model and Results': () => [...Object.keys(items).slice(0, 8), 'Results, four tabs', 'heat map', 'tokens'].flatMap((k) => items[k]) };
  const themes = (cell) => (cell === 'the other five themes; compact and comfortable'
    ? { themes: ['eva-01', 'papel', 'tieso', 'akira', 'montana'], language: 'en', densities: ['compacta', 'comoda'] }
    : { themes: [...(cell.includes('Lila Light') ? ['lila-light'] : []), ...(cell.includes('Lila Dark') ? ['lila-dark'] : [])], language: cell.endsWith('Spanish') ? 'es' : 'en', densities: [] });

  it('has every row, with its screens, sizes, themes, languages and densities', () => {
    expect(table).toHaveLength(5);
    expect([...new Set(ROWS.map((r) => r.what))].filter((w) => !table.some((row) => row[0] === w))).toEqual([]);
    const open = windows();
    for (const [what, sizes, look] of table) {
      // Items are separated by “;” or “,”; three of them have a comma of their own.
      const ids = others[what]?.() ?? what.split(/;\s*|,\s*(?!six steps|four tabs|the nine views)(?![^(]*\))/).flatMap((item) => {
        if (items[item] === undefined) throw new Error(`no screen for “${item}” of the table`);
        return items[item];
      });
      const want = themes(look);
      const combos = [...want.themes.map((theme) => [theme, 'normal']), ...want.densities.map((density) => ['lila-light', density])];
      for (const size of sizes.split(',').map((s) => s.replace(/[^0-9×]/g, '').replace('×', 'x'))) {
        expect(SIZES[size]).toBeDefined();
        for (const [theme, density] of combos) {
          const window = open.find((w) => w.name === `${theme}_${want.language}_${density}_${size}`);
          expect(window?.screens.map((s) => s.id) ?? [], `${what} at ${size} ${theme} ${want.language} ${density}`).toEqual(expect.arrayContaining(ids));
        }
      }
    }
  });

  it('has the object card and the repository summary, and no screen twice', () => {
    const ids = SCREENS.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['object-card', 'repository-summary']));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
