/** #762: the repository views give the same for an element named like an `Object.prototype` member. */

import { describe, expect, test } from 'vitest';

import { repositoryElementTable } from '../../src/project/element-table.js';
import { processCard } from '../../src/project/insights-cards.js';
import { repositorySummary } from '../../src/project/insights-summary.js';
import { raciView } from '../../src/project/raci-view.js';
import { usageIndex } from '../../src/project/usage.js';
import type { ProjectDocument } from '../../src/project/types.js';
import { riskHotelRepository } from './fixtures/risk-hotel.js';

const views = async (document: ProjectDocument) =>
  JSON.stringify(
    [
      await raciView(document),
      await repositoryElementTable(document),
      await usageIndex(document),
      await Promise.all((document.processes ?? []).map((p) => (p.id === undefined ? null : processCard(document, p.id)))),
      await repositorySummary(document),
    ],
    (_key, value: unknown) => (value instanceof Map || value instanceof Set ? [...value] : typeof value === 'function' ? 'INHERITED' : value),
  );

// Thousands of parses: a shared CI runner needs more than the default 5 s.
describe('repository views (#762)', { timeout: 60_000 }, () => {
  test.each(['constructor', 'toString'])('any element of any process renamed to `%s`', async (name) => {
    const document = await riskHotelRepository();
    for (const process of document.processes ?? []) {
      for (const [, , id] of process.model.xml.matchAll(/<bpmn:(\w+)[^>]*? id="([^"]+)"/g)) {
        const renamed = (to: string): ProjectDocument => {
          const xml = process.model.xml.replace(new RegExp(`(?<=[">])${id}(?=["<])`, 'g'), to);
          return {
            ...document,
            processes: document.processes!.map((p) => (p === process ? { ...p, model: { ...p.model, xml } } : p)),
            ...(document.model.xml === process.model.xml ? { model: { ...document.model, xml } } : {}),
          };
        };
        // Against the same element renamed to an ordinary id of the same length.
        const ordinary = 'z'.repeat(name.length);
        const got = await views(renamed(name));
        expect(got, `${process.slug} ${id}`).not.toContain('INHERITED');
        expect(got, `${process.slug} ${id}`).not.toContain('[native code]');
        // Lists sorted by element id may reorder; the content may not change.
        expect(got.length, `${process.slug} ${id}`).toBe((await views(renamed(ordinary))).length);
      }
    }
  });
});
