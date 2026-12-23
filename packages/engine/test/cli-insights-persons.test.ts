/**
 * #993: `lila insights` never prints a person's id written where something else is expected, unless
 * `--persons`; every process and every object with a card, in text, `--json` and `--xlsx`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import {
  decodeLila,
  encodeLila,
  objectCard,
  objectCardWorkbook,
  processCard,
  processCardWorkbook,
  processesOf,
  repositorySummary,
  repositorySummaryWorkbook,
  type CatalogObject,
  type MapDocument,
} from '../src/project/index.js';
import { RECEPTIONIST } from './project/fixtures/hotel.js';
import { mapKindsHotel } from './project/fixtures/map-kinds-hotel.js';
import { BEN_CARTER, INSIGHTS_CATALOG, insightsHotelRepository } from './project/fixtures/insights-hotel.js';
import { leakyHotelRepository } from './project/fixtures/insights-leaky.js';
import { BOOKING, entity, GUEST, HOTEL_STAY, product, productsHotel, RELATED_BOOKING, withMakesAndUses } from './project/fixtures/products-hotel.js';
import { CARD_FRAUD } from './project/fixtures/risk-hotel.js';

let scratch: string;
let output: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-persons-'));
  output = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void output.push(`${args.join(' ')}\n`));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void output.push(`${args.join(' ')}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

/** stdout and stderr together. */
async function insights(...argv: string[]): Promise<string> {
  output.length = 0;
  const code = await main(['insights', ...argv]);
  expect(code, output.join('')).toBe(0);
  return output.join('');
}

const cells = (bytes: Uint8Array): string => Object.values(unzipSync(bytes)).map((entry) => strFromU8(entry)).join('\n');
const CARD_TYPES = ['role', 'unit', 'system', 'document', 'risk', 'control'];

test.each([BEN_CARTER, 'person-ben-carter'])('no person name or id of %s, in any command, format or language', async (person) => {
  const document = await leakyHotelRepository(person);
  const file = join(scratch, 'leaky.lila');
  writeFileSync(file, await encodeLila(document));
  const read = decodeLila(readFileSync(file));
  const commands = [
    ['summary', file],
    ...processesOf(read).map((p) => ['process', file, '--process', p.slug]),
    ...read.catalog!.filter((o) => CARD_TYPES.includes(o.type)).map((o) => ['object', file, '--id', o.id]),
  ];
  const leak = new RegExp(`${person}|person-h|Ben Carter|Dana Kowal`);
  for (const [at, command] of commands.entries()) {
    for (const locale of ['en', 'es']) {
      const out = join(scratch, `${at}-${locale}.xlsx`);
      expect(await insights(...command, '--locale', locale), command.join(' ')).not.toMatch(leak);
      expect(await insights(...command, '--locale', locale, '--json'), command.join(' ')).not.toMatch(leak);
      await insights(...command, '--locale', locale, '--xlsx', out);
      expect(cells(readFileSync(out)), command.join(' ')).not.toMatch(leak);
    }
  }

  expect(await insights('object', file, '--id', CARD_FRAUD)).toContain('ownerRef: a person (name left out)');
  expect(await insights('object', file, '--id', CARD_FRAUD, '--locale', 'es')).toContain('ownerRef: una persona (nombre omitido)');
  expect(await insights('object', file, '--id', CARD_FRAUD, '--persons')).toContain(`ownerRef: ${person}`);
  expect(await insights('process', file, '--process', 'check-in', '--persons')).toContain(person);
  expect(await insights('summary', file, '--persons')).toContain(person);

  // The same problems are counted and listed, with and without persons.
  const counts = async (...flags: string[]): Promise<unknown> => {
    const summary = JSON.parse(await insights('summary', file, '--json', ...flags)) as Record<string, { examined?: number; rows?: unknown[] }>;
    return Object.entries(summary).map(([name, { examined, rows }]) => [name, examined, rows?.length]);
  };
  expect(await counts()).toEqual(await counts('--persons'));

  // The app exports the card object it shows, with nothing to pass: the rule still holds.
  const check = processesOf(document).find((p) => p.slug === 'check-in')!;
  const card = await processCard(document, check.id!);
  expect(JSON.stringify(card)).toContain(person);
  expect(cells(processCardWorkbook(card, 'en').bytes)).not.toMatch(leak);
  expect(cells(objectCardWorkbook(await objectCard(document, 'role', RECEPTIONIST)).bytes)).not.toMatch(leak);
  expect(cells(repositorySummaryWorkbook(await repositorySummary(document)).bytes)).not.toMatch(leak);
});

test('an id an object of the expected type has is shown, even if it starts with person-', async () => {
  const catalog = INSIGHTS_CATALOG.map((o): CatalogObject => (o.id === RECEPTIONIST ? { ...o, id: 'person-desk' } : o));
  const file = join(scratch, 'desk.lila');
  // The models still name the old id; the position below names the role by its new one.
  const document = await insightsHotelRepository([...catalog, { type: 'position', id: 'position-desk', name: 'Desk', revision: 1, roleRefs: ['person-desk'] }]);
  writeFileSync(file, await encodeLila(document));
  const card = await insights('object', file, '--id', 'person-desk');
  expect(card).toContain('Object: role Receptionist (person-desk)');
  expect(card).toContain('position Desk (position-desk)');
});

test('map targets that are a person id: the summary says so only with --persons, nodeName included (#1158)', async () => {
  const map: MapDocument = {
    formatVersion: 1, id: 'map-gh0st0000001', name: 'Ghosts', kind: 'applications', revision: 1, links: [],
    nodes: [
      { id: 'node-000000000001', kind: 'object', x: 0, y: 0, width: 180, height: 72, target: { type: 'system', object: 'person-ana' } },
      { id: 'node-000000000002', kind: 'process', x: 0, y: 100, width: 180, height: 72, target: { process: 'person-ana' } },
    ],
  };
  const file = join(scratch, 'ghosts.lila');
  writeFileSync(file, await encodeLila(mapKindsHotel([map])));
  for (const [locale, hidden] of [['en', 'a person (name left out)'], ['es', 'una persona (nombre omitido)']] as const) {
    const text = await insights('summary', file, '--locale', locale);
    expect(text).toContain(`${hidden} (node-000000000001): system [${hidden}]`);
    expect(text).toContain(`${hidden} (node-000000000002): process [${hidden}]`);
    const json = await insights('summary', file, '--locale', locale, '--json');
    const out = join(scratch, `${locale}.xlsx`);
    await insights('summary', file, '--locale', locale, '--xlsx', out);
    for (const shown of [text, json, cells(readFileSync(out))]) expect(shown).not.toContain('person-ana');
    expect(await insights('summary', file, '--locale', locale, '--persons')).toContain('person-ana (node-000000000001): system [person-ana]');
  }
});

test('the card and the summary of an object on a map, as text (#1158)', async () => {
  const file = join(scratch, 'maps.lila');
  writeFileSync(file, await encodeLila(mapKindsHotel()));
  expect(await insights('object', file, '--id', 'system-h0pms00000a1'))
    .toContain('Applications (map-app1icat10n1) · Property system (node-pms000000001) · Group: Front office');
});

test.each([BEN_CARTER, 'person-ben-carter'])('products and data: %s in no new reference, alone, glued, behind a prefix or as a type (#1250)', async (person) => {
  const name = 'Ben Carter';
  const glued = [person, `x${person}y`, `data-entity/${person}`, `to ${name.toUpperCase()}`, 'old-person-zz', 'constructor'];
  const uses = glued.flatMap((ref) => [`<lilaobjects:uses type="product" ref="${ref}" />`, `<lilaobjects:makes type="${ref}" ref="${ref}" />`]).join('');
  const booking: CatalogObject = { ...RELATED_BOOKING, ownerRef: `by-${person}`, relatesTo: [...glued.map((ref) => ({ ref })), { ref: GUEST, label: person }] };
  const stay = product(HOTEL_STAY, 'Hotel stay', glued, { ownerRef: name });
  const guest = entity(GUEST, 'Guest', undefined);
  const document = withMakesAndUses(productsHotel(booking, stay, guest, { type: 'person', id: person, name, revision: 1 }), uses);
  const file = join(scratch, 'products.lila');
  writeFileSync(file, await encodeLila(document));
  const commands = [
    ['summary', file],
    ['process', file, '--process', 'check-in'],
    ...[BOOKING, GUEST, HOTEL_STAY].map((id) => ['object', file, '--id', id]),
  ];
  // `constructor` is no person: it is written as it is.
  const leak = new RegExp(`${person}|old-person-zz|${name}`, 'i');
  for (const [at, command] of commands.entries()) {
    for (const locale of ['en', 'es']) {
      const out = join(scratch, `${at}-${locale}.xlsx`);
      for (const flags of [[], ['--json']]) expect(await insights(...command, '--locale', locale, ...flags), command.join(' ')).not.toMatch(leak);
      await insights(...command, '--locale', locale, '--xlsx', out);
      expect(cells(readFileSync(out)), command.join(' ')).not.toMatch(leak);
    }
  }
  expect(await insights('process', file, '--process', 'check-in')).toContain('product [constructor] (not found)');
  for (const command of commands.slice(0, 2)) expect(await insights(...command, '--persons')).toContain('old-person-zz');
  // The app's export of the card it shows.
  const check = processesOf(document).find((p) => p.slug === 'check-in')!;
  expect(cells(processCardWorkbook(await processCard(document, check.id!)).bytes)).not.toMatch(leak);
  expect(cells(objectCardWorkbook(await objectCard(document, 'data-entity', BOOKING)).bytes)).not.toMatch(leak);
});
