/**
 * #1012: `get_impact_report` over stdio against the real `lila mcp` (needs `dist/`), on the SIPOC
 * Hotel and on `synthetic-org-l` with every responsibility pointed at one role.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeLila, encodeLila, impactReport, processesOf, usageIndex, withProcesses, type ProjectDocument } from '@lila-modeler/engine/project';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { mapKindsHotelArchive, PAYMENT_GATEWAY } from '../../engine/test/project/fixtures/map-kinds-hotel.js';
import { GUEST, productsHotelLila, RELATED_BOOKING, ROOM_NIGHT } from '../../engine/test/project/fixtures/products-hotel.js';
import { sipocHotelRepository } from '../../engine/test/project/fixtures/sipoc-hotel.js';
import { syntheticId, syntheticOrg } from '../../engine/test/fixtures/synthetic-org.js';

const lilaBin = join(fileURLToPath(new URL('../../../', import.meta.url)), 'packages/engine/bin/lila.js');
const scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-impact-'));
const file = join(scratch, 'sipoc.lila');
let client: Client;

beforeAll(async () => {
  writeFileSync(file, await encodeLila(await sipocHotelRepository()));
  client = new Client({ name: 'lila-impact', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [lilaBin, 'mcp'], cwd: scratch }));
}, 60_000);
afterAll(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

interface List {
  total: number;
  rows: Record<string, unknown>[];
  nextOffset?: number;
  tooLarge?: { offset: number; bytes: number; row?: Record<string, unknown> };
}
type Answer = Record<'objects' | 'elements' | 'processes' | 'maps' | 'cycles' | 'unreadable', List> & { partial: boolean };

async function call(args: Record<string, unknown>): Promise<{ text: string; isError: boolean; bytes: number }> {
  const result = await client.callTool({ name: 'get_impact_report', arguments: { project: file, ...args } });
  return { text: (result.content as { text: string }[])[0]!.text, isError: result.isError === true, bytes: Buffer.byteLength(JSON.stringify(result)) };
}
const json = async (args: Record<string, unknown>): Promise<Answer> => JSON.parse((await call(args)).text) as Answer;
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

test('each list is the engine list with its total; a process by slug or id; refusals', async () => {
  const unit = { type: 'unit', id: 'unit-h2fr0n7t9f3c' };
  const report = await impactReport(decodeLila(readFileSync(file)), unit);
  const answer = await json({ id: unit.id });
  expect([answer.objects.total, answer.elements.total, answer.processes.total, answer.maps.total]).toEqual([8, 4, 2, 2]);
  for (const name of ['objects', 'elements', 'processes', 'maps', 'cycles', 'unreadable'] as const) {
    expect(answer[name]).toEqual({ total: report[name].length, rows: plain(report[name]) });
  }
  expect(answer).toMatchObject({ partial: false, processesRead: 4, unresolvedCalls: report.unresolvedCalls, ambiguousCalls: 0 });
  expect((await json({ id: unit.id, section: 'objects', offset: 7 })).objects.rows).toHaveLength(1);
  expect(await json({ type: 'process', id: 'archive' })).toEqual(await json({ id: 'process-h4arch1v8f9g' }));
  expect((await call({ id: 'constructor' })).text).toMatch(/risk, unit/);
  expect((await call({ id: unit.id, offset: 1 })).isError).toBe(true);
  expect((await call({ id: unit.id, section: 'nothing' })).isError).toBe(true);
  expect(await call({ id: 'person-ben-carter', locale: 'es' })).toMatchObject({
    isError: true,
    text: 'get_impact_report: la referencia id "una persona (nombre omitido)" no coincide con ningún objeto del catálogo.',
  });
  const { tools } = await client.listTools();
  expect(tools.find((tool) => tool.name === 'get_impact_report')!.annotations?.readOnlyHint).toBe(true);
}, 60_000);

test('a system dependency and the nodes that show the objects, as the engine gives them (#1162)', async () => {
  writeFileSync(file, mapKindsHotelArchive());
  const report = await impactReport(decodeLila(readFileSync(file)), { type: 'system', id: PAYMENT_GATEWAY });
  const answer = await json({ id: PAYMENT_GATEWAY });
  expect(answer.objects.rows).toEqual(plain(report.objects));
  expect(answer.maps).toEqual({ total: 3, rows: plain(report.maps) });
  expect(answer.maps.rows.map((row) => Object.keys(row).filter((key) => key === 'process' || key === 'object'))).toEqual([['process'], ['object'], ['object']]);
}, 60_000);

test('a product and a data entity: the engine lists (#1252)', async () => {
  writeFileSync(file, productsHotelLila(RELATED_BOOKING));
  for (const [type, id] of [['product', ROOM_NIGHT], ['data-entity', GUEST]] as const) {
    const report = await impactReport(decodeLila(readFileSync(file)), { type, id });
    const answer = await json({ id });
    expect(answer.objects).toEqual({ total: 1, rows: plain(report.objects) });
    expect(answer.elements).toEqual({ total: report.elements.length, rows: plain(report.elements) });
  }
}, 60_000);

test('20,000 uses of one role: the pages add up to the total, and no answer is over the limit', async () => {
  const role = syntheticId('role', 1);
  const org = syntheticOrg('l', 1);
  const all: ProjectDocument = withProcesses(org, processesOf(org).map((p) => ({
    ...p,
    model: { ...p.model, xml: p.model.xml.replace(/roleRef="[^"]*"/g, `roleRef="${role}"`) },
  })), { repository: true });
  const uses = (await usageIndex(all)).uses[`role/${role}`]!;
  expect(uses.length).toBeGreaterThanOrEqual(20_000);
  writeFileSync(file, await encodeLila(all));
  const report = await impactReport(all, { type: 'role', id: role });

  const rows: unknown[] = [];
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const page = await call({ id: role, section: 'elements', offset });
    expect(page.bytes).toBeLessThanOrEqual(9_000_000);
    const list: List = (JSON.parse(page.text) as Answer).elements;
    expect(list.total).toBe(report.elements.length);
    rows.push(...list.rows);
    offset = list.nextOffset;
  }
  expect(rows).toEqual(plain(report.elements));
}, 600_000);

test('a page too large is halved: fewer rows, never none, and nothing lost', async () => {
  const document = await sipocHotelRepository();
  // Twelve megabytes of systems of one role: more than one answer holds, and each row fits.
  const owned = Array.from({ length: 12 }, (_, at) => ({ type: 'system' as const, id: `system-big${at}`, name: `${at}${'n'.repeat(1_000_000)}`, revision: 1, ownerRef: 'role-h6sh3f8t2s7v' }));
  const big = { ...document, catalog: [...document.catalog!, ...owned] };
  writeFileSync(file, await encodeLila(big));
  const id = 'role-h6sh3f8t2s7v';
  const report = await impactReport(big, { type: 'role', id });

  const rows: unknown[] = [];
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const page = await call({ id, section: 'objects', offset });
    expect(page.bytes).toBeLessThanOrEqual(9_000_000);
    const list: List = (JSON.parse(page.text) as Answer).objects;
    if (offset === 0) expect(list.rows.length).toBeGreaterThan(1);
    rows.push(...list.rows);
    offset = list.nextOffset;
  }
  expect(rows).toEqual(plain(report.objects));
}, 60_000);

test('a RACI type with a person glued into it does not come out', async () => {
  const document = await sipocHotelRepository();
  const processes = processesOf(document).map((p) => (p.slug === 'check-in'
    ? { ...p, model: { ...p.model, xml: p.model.xml.replace('type="R"', 'type="R_person-h2b3nc4rt3r5"').replace('type="A"', 'type="A-Ben Carter"') } }
    : p));
  writeFileSync(file, await encodeLila(withProcesses(document, processes, { repository: true })));
  for (const role of ['role-h5rc9p4t1n6s', 'role-h6sh3f8t2s7v']) {
    const { text } = await call({ id: role });
    expect(text).toContain('responsibility:a person (name left out)');
    expect(text).not.toMatch(/person-h|ben carter/i);
  }
}, 60_000);

test('a row too large to send is said to be and stepped over; the other lists still come', async () => {
  const document = await sipocHotelRepository();
  const huge = 'n'.repeat(9_100_000);
  const catalog = document.catalog!.map((o) => (o.type === 'role' && o.id === 'role-h6sh3f8t2s7v' ? { ...o, name: huge } : o));
  writeFileSync(file, await encodeLila({ ...document, catalog }));
  const id = 'unit-h2fr0n7t9f3c';
  const report = await impactReport({ ...document, catalog }, { type: 'unit', id });
  const at = report.objects.findIndex((o) => o.name === huge);
  const first = await json({ id });
  expect([first.objects.total, first.elements.rows.length]).toEqual([8, 1]);

  const rows: unknown[] = [];
  const stepped: number[] = [];
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const page = await call({ id, section: 'objects', offset });
    expect(page.bytes).toBeLessThanOrEqual(9_000_000);
    const list: List = (JSON.parse(page.text) as Answer).objects;
    rows.push(...list.rows);
    // The name is what is too large here, so not even what says which row it is fits.
    if (list.tooLarge !== undefined) stepped.push(list.tooLarge.offset);
    offset = list.nextOffset;
  }
  expect(stepped).toEqual([at]);
  expect(rows).toEqual(plain(report.objects.filter((_, index) => index !== at)));
}, 60_000);
