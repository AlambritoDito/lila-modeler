/**
 * `list_quality_records`, `get_quality_record` and `export_quality_records` (#1297, #1298, `docs/QUALITY_RECORDS.md` §§ 7.4, 7.5, 11)
 * through the official MCP client, against the CLI's `--json` on the same `.lila`. Requires `dist/`.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { createServer } from '../src/server.js';
import { readWorkbook } from '../../engine/src/xlsx-read.js';
import { ACTION_DONE, ACTION_VERIFIED, AUDIT_DONE, CHECK_IN, entryOf, fileText, FINDING, QUALITY_FILES, QUALITY_RECORDS, SWITCH_ENTRY } from '../../engine/test/project/fixtures/quality-hotel.js';
import { qualityHotelLila } from '../../engine/test/project/fixtures/quality-hotel-lila.js';
import { versionsQualityLila } from '../../engine/test/project/fixtures/quality-versions.js';
import { frozenEntry, RELEASED, versionsHotel } from '../../engine/test/project/fixtures/versions-hotel.js';

const LILA = fileURLToPath(new URL('../../engine/bin/lila.js', import.meta.url));
const TODAY = '2027-01-05';

let client: Client;
let scratch: string;
let project: string;

beforeEach(async () => {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'lila-mcp-quality-read-')));
  project = join(scratch, 'hotel.lila');
  writeFileSync(project, await qualityHotelLila());
});
afterEach(async () => {
  await client.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: { project, ...args } });
  return { text: (result.content as { text: string }[]).map((c) => c.text).join('\n'), isError: result.isError === true };
}
async function answer(name: string, args: Record<string, unknown>) {
  const { text, isError } = await call(name, args);
  expect(isError, text).toBe(false);
  return JSON.parse(text);
}
const cli = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [LILA, 'quality', ...args, '--json'], { encoding: 'utf8' }));
const record = (id: string) => QUALITY_RECORDS.find((r) => r.id === id)!;
const write = async (files: Readonly<Record<string, string>>): Promise<void> => writeFileSync(project, await qualityHotelLila(files));
const entry = (value: Record<string, unknown>): [string, string] => [entryOf(value['type'] as string, value['id'] as string), fileText(value)];
const pad = (i: number): string => `a-${String(i).padStart(4, '0')}`;

test('the same JSON as the CLI, and the .lila is not written', async () => {
  const bytes = readFileSync(project);
  expect(await answer('list_quality_records', { today: TODAY })).toEqual(cli('list', project, '--today', TODAY));
  expect(await answer('list_quality_records', { today: TODAY, process: 'check-in', element: 'Task_Verify' })).toEqual(
    cli('list', project, '--today', TODAY, '--process', 'check-in', '--element', 'Task_Verify'),
  );
  for (const id of [FINDING, AUDIT_DONE, ACTION_DONE]) {
    expect(await answer('get_quality_record', { id, today: TODAY })).toEqual(cli('show', project, id, '--today', TODAY));
  }
  expect(readFileSync(project).equals(bytes)).toBe(true);
});

test('list: 100 rows from offset unless limit, 500 at most; references 1,000', async () => {
  const about = Array.from({ length: 3 }, (_, i) => ({ process: CHECK_IN, element: `Task_${i}` }));
  const many = Array.from({ length: 600 }, (_, i) => entry({ ...record(ACTION_VERIFIED), id: pad(i), findingRefs: undefined, ownerRef: undefined, about }));
  await write({ [SWITCH_ENTRY]: QUALITY_FILES[SWITCH_ENTRY]!, ...Object.fromEntries(many) });
  const page = await answer('list_quality_records', {});
  expect([page.records.length, page.total, page.records[0].id]).toEqual([100, 600, pad(0)]);
  expect((await answer('list_quality_records', { offset: 590 })).records.map((r: { id: string }) => r.id)).toEqual(Array.from({ length: 10 }, (_, i) => pad(590 + i)));
  const big = await answer('list_quality_records', { limit: 100_000 });
  expect([big.records.length, big.total]).toEqual([500, 600]);
  const references = big.records.reduce((n: number, r: { about?: unknown[] }) => n + (r.about?.length ?? 0), 0);
  expect([references, big.records[499].about, big.records[499].aboutNotListed]).toEqual([1000, [], 3]);
  expect((await answer('list_quality_records', { limit: 501 })).records).toHaveLength(500);
  for (const limit of [0, -1, 1.5]) expect((await call('list_quality_records', { limit })).isError, String(limit)).toBe(true);
  for (const offset of [-1, 1.5]) expect((await call('list_quality_records', { offset })).isError, String(offset)).toBe(true);
});

test('show: linked holds 100, and its rows share the 1,000 references', async () => {
  const about = Array.from({ length: 20 }, (_, i) => ({ process: CHECK_IN, element: `Task_${i}` }));
  const many = Array.from({ length: 101 }, (_, i) => entry({ ...record(ACTION_VERIFIED), id: pad(i), findingRefs: [FINDING], about }));
  await write({ ...QUALITY_FILES, ...Object.fromEntries(many) });
  const shown = await answer('get_quality_record', { id: FINDING });
  // 101 here and the two of the fixture.
  expect([shown.linked.length, shown.linkedNotListed]).toEqual([100, 3]);
  const references = [shown.record, ...shown.linked].reduce((n, r) => n + (r.about?.length ?? 0) + (r.findings?.length ?? 0) + (r.evidence?.length ?? 0), 0);
  expect(references).toBe(1000);
});

test('off: numbers and no content; show and unknown ids are refused', async () => {
  expect((await call('get_quality_record', { id: 'x' })).text).toBe('get_quality_record: E-REGISTRO: there is no quality record x.');
  expect((await call('list_quality_records', { finding: 'x', locale: 'es' })).text).toBe('list_quality_records: E-REGISTRO: no hay ningún registro de calidad x.');
  await write({ ...QUALITY_FILES, [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false }) });
  const off = await call('list_quality_records', { today: TODAY });
  expect(JSON.parse(off.text)).toMatchObject({ enabled: false, counts: { audits: 2, findings: 2, actions: 3, overdue: null, unreadable: 0 }, total: 0, records: [] });
  for (const r of QUALITY_RECORDS) expect(off.text).not.toContain(r.name);
  expect(await call('get_quality_record', { id: FINDING })).toEqual({ isError: true, text: 'get_quality_record: E-REGISTRO: quality records are turned off for this repository.' });
});

test('persons (§ 11) and get_project problems: left out unless asked', async () => {
  await write({
    ...QUALITY_FILES,
    'catalog/person/person-ana.json': fileText({ type: 'person', id: 'person-ana', name: 'Ana Example', revision: 1 }),
    ...Object.fromEntries([entry({ ...record(FINDING), ownerRef: 'person-ana' })]),
    [entryOf('quality-audit', 'bad')]: '{"ownerRef": person-ana}',
  });
  for (const name of ['list_quality_records', 'get_project']) expect((await call(name, {})).text).not.toContain('person-ana');
  expect((await answer('get_quality_record', { id: FINDING })).record.owner.id).toBe('a person (name left out)');
  expect((await answer('get_quality_record', { id: FINDING, persons: true })).record.owner.id).toBe('person-ana');
});

test('an excluded file, hidden ids and a long message: as the CLI', async () => {
  const about = [{ process: CHECK_IN, element: 'person-x' }, { object: { type: 'person', id: 'ana' } }];
  await write({
    ...QUALITY_FILES,
    ...Object.fromEntries([entry({ ...record(FINDING), about })]),
    [entryOf('quality-audit', 'bad')]: `{"formatVersion": "${'x'.repeat(500)}"}`,
  });
  for (const persons of [false, true]) {
    const flags = persons ? ['--persons'] : [];
    const listed = await answer('list_quality_records', { today: TODAY, persons });
    expect(listed).toEqual(cli('list', project, '--today', TODAY, ...flags));
    expect([listed.counts.unreadable, listed.unreadable.length]).toEqual([1, 1]);
    expect(await answer('get_quality_record', { id: FINDING, today: TODAY, persons })).toEqual(cli('show', project, FINDING, '--today', TODAY, ...flags));
  }
});

test('a project folder and its lila-project.json are refused (§ 7.4)', async () => {
  const folder = join(scratch, 'folder');
  for (const [name, bytes] of Object.entries(unzipSync(await qualityHotelLila()))) {
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), bytes);
  }
  for (const given of [folder, join(folder, 'lila-project.json')]) {
    const refused = `${given.replaceAll('\\', '/')} is not a .lila file.`;
    expect(await call('list_quality_records', { project: given })).toEqual({ isError: true, text: `list_quality_records: ${refused}` });
    expect(await call('get_quality_record', { project: given, id: FINDING })).toEqual({ isError: true, text: `get_quality_record: ${refused}` });
    const saveTo = join(scratch, 'no.xlsx');
    expect(await call('export_quality_records', { project: given, saveTo })).toEqual({ isError: true, text: `export_quality_records: ${refused}` });
    expect(existsSync(saveTo)).toBe(false);
  }
});

test('the elements of saved versions, one with a missing file included: as the CLI (#1224)', async () => {
  const model = frozenEntry(RELEASED, 'model.bpmn');
  const changed = (await versionsHotel()).files[model]!.replace('name="Verify booking"', 'name="Verify twice"');
  const cases: [Record<string, string | null>, string | null][] = [[{}, 'Verify booking'], [{ [model]: changed }, 'Verify twice'], [{ [model]: null }, null]];
  for (const [extra, name] of cases) {
    writeFileSync(project, await versionsQualityLila(extra));
    const shown = await answer('get_quality_record', { id: FINDING, today: TODAY });
    expect(shown.record.about[0].element.name).toBe(name);
    expect(shown).toEqual(cli('show', project, FINDING, '--today', TODAY));
    expect(await answer('list_quality_records', { today: TODAY })).toEqual(cli('list', project, '--today', TODAY));
    const out = join(scratch, 'quality.xlsx');
    await answer('export_quality_records', { saveTo: out, overwrite: true, today: TODAY });
    const [head, ...rows] = readWorkbook(readFileSync(out)).find((sheet) => sheet.name === 'quality-finding')!.rows;
    const finding = rows.find((cells) => cells[head!.indexOf('id')] === FINDING)!;
    expect(finding[head!.indexOf('about.name')]).toBe(`Check-in (1.0) / ${name ?? 'Task_Verify'}; Daily booking reconciliation`);
  }
});

test('the descriptions of the three tools are these texts', async () => {
  const { tools } = await client.listTools();
  const quality = tools.filter((tool) => tool.name.includes('quality')).sort((a, b) => a.name.localeCompare(b.name));
  const texts =
    '`name`, `description` and `cause` are free text, answered as written whatever `persons` says, and reach your ' +
    'model provider. A state is what somebody wrote down: it proves nothing. They are notes of your own work. ' +
    'They do not show that a standard is met.';
  expect(quality.map((tool) => [tool.name, tool.annotations?.readOnlyHint, tool.description])).toEqual([
    [
      'export_quality_records',
      // The export writes the file the caller names.
      undefined,
      'Writes every quality record of a .lila as a workbook (export only; nothing imports it): sheets `summary`, ' +
        '`quality-audit`, `quality-finding`, `quality-action` and, with a file that could not be read, `unreadable`. ' +
        'Never overwrites an existing file unless `overwrite`, and never the .lila itself. Returns `{ file, project, ' +
        'today, rows, leftOut, unreadable }`: `rows` records written, `leftOut` those with a cell over 32,767 ' +
        'characters (no row; 100 at most, then `leftOutNotListed`), `unreadable` how many record files were excluded. ' +
        'Only when a cell lost characters a workbook cannot hold, also `lossy`: `[{ type, id, column }]` (100 at ' +
        'most, then `lossyNotListed`). A workbook of more than 50,000,000 characters is refused. ' +
        `Refused while the records are turned off. ${texts} Like \`lila quality export\`.`,
    ],
    [
      'get_quality_record',
      true,
      'Read-only. One audit, finding or action of a .lila: `file`, `today`, `record` (its row plus `description`, ' +
        '`cause` and, for an action, `through`: what it concerns by its findings) and `linked`: the findings of an ' +
        'audit or the actions of a finding, 100 at most with `linkedNotListed`. Refused while the records are turned ' +
        `off. ${texts} Like \`lila quality show --json\`.`,
    ],
    [
      'list_quality_records',
      true,
      'Read-only. The quality records of a .lila (audits, findings and actions): `file`, `enabled`, `today`, ' +
        '`counts` of the whole repository, `total` after the filters, `records` (pending first, by due date) and ' +
        '`unreadable` files. 100 rows from `offset` unless `limit`, 500 at most, with at most 1000 references; ' +
        '`<member>NotListed` counts the rest. While the records are turned off: numbers and no content. ' +
        `${texts} Like \`lila quality list --json\`, which gives every row.`,
    ],
  ]);
});

test('export: the bytes and the answer of the CLI; the .lila is not written', async () => {
  const bytes = readFileSync(project);
  const out = join(scratch, 'quality.xlsx');
  const fromCli = join(scratch, 'cli.xlsx');
  const exported = await answer('export_quality_records', { saveTo: out, today: TODAY });
  const { file: _file, ...expected } = cli('export', project, '--out', fromCli, '--today', TODAY);
  expect(exported).toEqual({ file: out, ...expected });
  expect(readFileSync(out).equals(readFileSync(fromCli))).toBe(true);

  expect((await call('export_quality_records', { saveTo: out })).isError).toBe(true);
  expect((await call('export_quality_records', { saveTo: out, overwrite: true })).isError).toBe(false);
  const link = join(scratch, 'link.xlsx');
  linkSync(project, link);
  for (const saveTo of [project, link]) expect((await call('export_quality_records', { saveTo, overwrite: true })).isError, saveTo).toBe(true);
  expect(readFileSync(project).equals(bytes)).toBe(true);
});

test('export: refused while off, and nothing is written', async () => {
  await write({ ...QUALITY_FILES, [SWITCH_ENTRY]: fileText({ formatVersion: 1, enabled: false }) });
  const out = join(scratch, 'quality.xlsx');
  expect(await call('export_quality_records', { saveTo: out })).toEqual({
    isError: true,
    text: 'export_quality_records: E-REGISTRO: quality records are turned off for this repository.',
  });
  expect(existsSync(out)).toBe(false);
});
