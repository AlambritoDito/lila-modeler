/**
 * #1001: `lila validate --process x` checks pool links against the whole repository, so a link to
 * another process's pool is not reported as broken. `validate_bpmn` shares the function.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { encodeLila, lintCatalog, processesOf, withProcesses, type CatalogWarning } from '../src/project/index.js';
import { RECEPTIONIST } from './project/fixtures/hotel.js';
import { CHECK_IN, HOTEL_POOLS_CATALOG, hotelPoolsRepository, MISSING_PROCESS } from './project/fixtures/hotel-pools.js';

const scratch = mkdtempSync(join(tmpdir(), 'lila-cli-pool-links-'));
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

test('every process lists the pool-link warnings of the whole repository, in both languages', async () => {
  const billing = processesOf(hotelPoolsRepository()).find((p) => p.slug === 'billing')!.id!;
  const catalog = HOTEL_POOLS_CATALOG.map((o) =>
    o.id === RECEPTIONIST
      ? { ...o, poolLinks: [{ process: CHECK_IN, pool: 'receptionist' }, { process: billing, pool: 'clerk' }, { process: billing, pool: 'nobody' }] }
      : o);
  const repository = hotelPoolsRepository(catalog);
  const scenario = { version: 1, name: 'Billing', model: 'model.bpmn', resources: { clerk: { name: 'Clerk', capacity: 1 } } };
  const processes = processesOf(repository).map((p) =>
    p.slug === 'billing' ? { ...p, scenarios: { 'as-is.scenario.json': scenario }, scenarioRevisions: { 'as-is.scenario.json': 1 } } : p);
  const document = withProcesses(repository, processes, { repository: true });
  const file = join(scratch, 'pools.lila');
  writeFileSync(file, await encodeLila(document));

  for (const locale of ['en', 'es'] as const) {
    const links = (list: readonly CatalogWarning[]): CatalogWarning[] => list.filter((w) => w.code === 'W-ENLACE-POOL');
    const whole = links(await lintCatalog(document, undefined, { locale }));
    // Broken: `nobody` in billing, the two pools check-in lacks and the missing process. Not `clerk`.
    expect(whole.map((w) => ('ref' in w ? w.ref : undefined))).not.toContain('clerk');
    expect(whole.filter((w) => 'process' in w && w.process === MISSING_PROCESS)).toHaveLength(1);
    expect(whole).toHaveLength(4);
    for (const { slug } of processes) {
      const out: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
      await main(['validate', file, '--process', slug, '--lang', locale]);
      vi.restoreAllMocks();
      const text = out.join('\n');
      expect(text, slug).not.toContain('"clerk"');
      for (const { message } of whole) expect(text.split(message).length - 1, `${slug}: ${message}`).toBe(1);
    }
  }
});
