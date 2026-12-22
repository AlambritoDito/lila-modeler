/** #802: pools named like `Object.prototype` members in `lila compare` and the comparison workbook. */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';

const example = new URL('../../../examples/pedido/', import.meta.url);

test.each(['constructor', 'toString', 'valueOf', 'hasOwnProperty'])('lila compare names the pool `%s`, in the table and the workbook', async (name) => {
  const dir = mkdtempSync(join(tmpdir(), 'lila-802-'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  try {
    const base = JSON.parse(readFileSync(new URL('as-is.scenario.json', example), 'utf8').replaceAll('"cajero"', `"${name}"`)) as { run: object };
    base.run = { ...base.run, replications: 1, duration: 40_000 };
    writeFileSync(join(dir, 'a.json'), JSON.stringify(base));
    writeFileSync(join(dir, 'b.json'), JSON.stringify({ version: 1, name: 'b', extends: 'a.json' }));
    writeFileSync(join(dir, 'model.bpmn'), readFileSync(new URL('model.bpmn', example)));
    const args = ['compare', join(dir, 'model.bpmn'), join(dir, 'a.json'), join(dir, 'b.json')];
    expect(await main([...args, '--xlsx', join(dir, 'out.xlsx')])).toBe(0);
    expect(log.mock.calls.flat().join('\n')).toContain('Cashier');
    expect(log.mock.calls.flat().join('\n')).not.toContain('[native code]');
    expect(readFileSync(join(dir, 'out.xlsx')).length).toBeGreaterThan(1000);
  } finally {
    log.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
});
