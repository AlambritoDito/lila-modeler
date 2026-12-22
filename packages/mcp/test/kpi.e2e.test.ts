/** #965: `get_kpi_status`, `list_kpi_measurements`, `record_kpi_measurements`, `delete_kpi_measurements`. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { CHECK_IN_TIME, GUEST_SATISFACTION } from '../../engine/test/project/fixtures/kpi-hotel.js';
import { hotelWith, measuredHotel, TIME, TIME_ENTRY } from '../../engine/test/project/fixtures/measurements-hotel.js';

let client: Client;
let scratch: string;
let file: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = mkdtempSync(join(tmpdir(), 'lila-mcp-kpi-'));
  file = join(scratch, 'hotel.lila');
  writeFileSync(file, await measuredHotel());
});
afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: { project: file, ...args } });
  return { text: (result.content as { type: string; text: string }[])[0]?.text ?? '', isError: result.isError === true };
}

test('status, the list of 201, and writes that refuse or dry-run without touching the file', async () => {
  const status = JSON.parse((await call('get_kpi_status', { today: '2026-12-22' })).text);
  expect(status.today).toBe('2026-12-22');
  expect(status.readings.filter((r: { kpi: string }) => r.kpi === CHECK_IN_TIME).map((r: { status: string }) => r.status)).toEqual(['near', 'met']);

  const before = readFileSync(file);
  const days = Array.from({ length: 199 }, (_, i) => ({ date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), value: 90, source: 'manual' }));
  expect((await call('record_kpi_measurements', { kpi: GUEST_SATISFACTION, measurements: days, dryRun: true })).isError).toBe(false);
  const clash = await call('record_kpi_measurements', { kpi: GUEST_SATISFACTION, measurements: [days[0], { date: '2026-12-31', value: 1 }] });
  expect(clash.text).toContain('E-MEDICION');
  expect((await call('delete_kpi_measurements', { kpi: GUEST_SATISFACTION, measurements: [{ date: '2001-01-01' }] })).text).toContain('not-found');
  expect((await call('record_kpi_measurements', { kpi: GUEST_SATISFACTION, measurements: [{ date: '2026-01-01', value: 1, proces: 'check-in' }] })).isError).toBe(true);
  expect(readFileSync(file).equals(before)).toBe(true);

  expect((await call('record_kpi_measurements', { kpi: GUEST_SATISFACTION, measurements: days })).isError).toBe(false);
  const list = JSON.parse((await call('list_kpi_measurements', { kpi: GUEST_SATISFACTION })).text);
  expect([list.total, list.measurements.length, list.measurements[0].date]).toEqual([201, 200, '2026-12-31']);
  const deleted = await call('delete_catalog_object', { id: GUEST_SATISFACTION, type: 'kpi', removeReferences: true, deleteMeasurements: true });
  expect(deleted.isError, deleted.text).toBe(false);
});

test('the refusal of a different value prints no stored person id unless `persons`', async () => {
  const person = 'person-h2b3nc4rt3r5';
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: TIME.replaceAll('Front desk log', person) }));
  const row = { kpi: CHECK_IN_TIME, measurements: [{ date: '2026-11-30', value: 4 }] };
  const hidden = await call('record_kpi_measurements', row);
  expect(hidden.text).toContain('[exists]');
  expect(hidden.text).not.toContain(person);
  expect((await call('record_kpi_measurements', { ...row, persons: true })).text).toContain(person);
});

test('export_kpi_sheet and import_kpi_sheet: round trip, a replacement lists what it discards (#966)', async () => {
  const before = readFileSync(file);
  const saveTo = join(scratch, 'kpi.csv');
  const exported = JSON.parse((await call('export_kpi_sheet', { format: 'csv', saveTo })).text);
  expect([exported.format, exported.leftOut]).toEqual(['csv', []]);
  expect((await call('export_kpi_sheet', { format: 'csv', saveTo })).isError).toBe(true);
  expect((await call('export_kpi_sheet', { format: 'csv', saveTo: file, overwrite: true })).isError).toBe(true);
  const same = JSON.parse((await call('import_kpi_sheet', { sheet: saveTo })).text);
  expect([same.counts.unchanged, same.written]).toEqual([5, false]);

  const sheet = join(scratch, 'new.csv');
  writeFileSync(sheet, 'kpi,date,value,source\r\nconstructor,2027-01-31,93,manual\r\nconstructor,2026-12-31,1,manual\r\n');
  const dry = JSON.parse((await call('import_kpi_sheet', { sheet, dryRun: true, replace: true })).text);
  expect([dry.counts.added, dry.counts.replaced, dry.written]).toEqual([1, 1, false]);
  expect(readFileSync(file).equals(before)).toBe(true);
  const kept = JSON.parse((await call('import_kpi_sheet', { sheet })).text);
  expect([kept.counts.added, kept.refused[0].reason, kept.written]).toEqual([1, 'exists', true]);
  const replaced = JSON.parse((await call('import_kpi_sheet', { sheet, replace: true })).text);
  expect(replaced.replaced[0].discarded.map((m: { value: number }) => m.value)).toEqual([91]);

  const { tools } = await client.listTools();
  const hints = new Map(tools.map((tool) => [tool.name, tool.annotations]));
  expect(hints.get('import_kpi_sheet')).toEqual({ destructiveHint: true });
  expect(hints.get('export_kpi_sheet')).toEqual(hints.get('export_catalog_sheet'));
});

test('import_kpi_sheet prints no person id from the unit cell unless `persons` (#966)', async () => {
  const person = 'person-h4d4n4k0w4l7';
  const sheet = join(scratch, 'unit.csv');
  writeFileSync(sheet, `kpi,date,value,unit\r\n${CHECK_IN_TIME},2026-02-02,2,${person}\r\n`);
  const hidden = await call('import_kpi_sheet', { sheet, dryRun: true });
  expect(hidden.text).toContain('unit-mismatch');
  expect(hidden.text).not.toContain(person);
  expect((await call('import_kpi_sheet', { sheet, dryRun: true, persons: true })).text).toContain(person);
});
