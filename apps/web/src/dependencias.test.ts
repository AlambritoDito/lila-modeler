/**
 * #794 (RM-02 § 15.1): `diagram-js` and `diagram-js-direct-editing` are declared at exactly the
 * versions bpmn-js resolves, and the lockfile holds one copy of each — two copies would mean two in
 * the bundle, and a map canvas and a BPMN canvas that disagree.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const AQUI = dirname(fileURLToPath(import.meta.url));
const leer = (ruta: string): { dependencies?: Record<string, string>; packages?: Record<string, { version?: string; dependencies?: Record<string, string> }> } =>
  JSON.parse(readFileSync(resolve(AQUI, ruta), 'utf8'));

describe('diagram-js, declared and single (#794)', () => {
  const web = leer('../package.json');
  const lock = leer('../../../package-lock.json');
  for (const nombre of ['diagram-js', 'diagram-js-direct-editing']) {
    it(`${nombre}: one copy in the lockfile, at the exact version apps/web declares`, () => {
      const copias = Object.entries(lock.packages ?? {}).filter(([ruta]) => ruta === `node_modules/${nombre}` || ruta.endsWith(`/node_modules/${nombre}`));
      expect(copias.map(([ruta]) => ruta)).toEqual([`node_modules/${nombre}`]);
      const declarada = web.dependencies?.[nombre];
      expect(declarada).toMatch(/^\d+\.\d+\.\d+$/);
      expect(copias[0]![1].version).toBe(declarada);
    });
  }
  it('pinned at what bpmn-js 18.28.0 brings: 15.26.0 and 3.5.1', () => {
    expect([web.dependencies?.['diagram-js'], web.dependencies?.['diagram-js-direct-editing']]).toEqual(['15.26.0', '3.5.1']);
  });
});
