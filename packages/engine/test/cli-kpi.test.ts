/** #965: `lila kpi status|measurements|measure|unmeasure` and `catalog delete --delete-measurements`. */
import { createHash } from 'node:crypto';
import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { main } from '../src/cli.js';
import { decodeLila, encodeLila, kpiReadings, relabelMeasurements, usageIndex } from '../src/project/index.js';
import { CHECK_IN_TIME, GUEST_SATISFACTION, kpiHotelRepository, KPI_CATALOG } from './project/fixtures/kpi-hotel.js';
import { CHECK_IN, hotelWith, measuredHotel, textOf, TIME, TIME_ENTRY } from './project/fixtures/measurements-hotel.js';

let scratch: string;
let file: string;
beforeEach(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-cli-kpi-'));
  file = join(scratch, 'hotel.lila');
  writeFileSync(file, await measuredHotel());
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

async function lila(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => void out.push(a.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void err.push(a.join(' ')));
  const code = await main(args);
  vi.restoreAllMocks();
  return { code, out: out.join('\n'), err: err.join('\n') };
}
const sha = (): string => createHash('sha256').update(readFileSync(file)).digest('hex');
const json = async (...args: string[]) => JSON.parse((await lila(...args, '--json')).out);

test('status says what kpiReadings says, with every part present', async () => {
  const answer = await json('kpi', 'status', file, '--today', '2026-12-22');
  const document = decodeLila(readFileSync(file));
  const engine = await kpiReadings(document, await usageIndex(document), { today: '2026-12-22' });
  expect(answer.today).toBe('2026-12-22');
  expect(answer.readings).toHaveLength(engine.length);
  engine.forEach((reading, at) => expect(answer.readings[at]).toMatchObject({ ...reading }));
  const time = answer.readings.filter((r: { kpi: string }) => r.kpi === CHECK_IN_TIME);
  expect(time.map((r: { value: { value: number }; status: string; reason: null }) => [r.value.value, r.status, r.reason])).toEqual([[4.6, 'near', null], [1.5, 'met', null]]);
  const later = await json('kpi', 'status', file, '--today', '2027-02-01', '--process', 'check-in');
  expect(later.readings.find((r: { kpi: string }) => r.kpi === CHECK_IN_TIME).old).toBe('age');
  const now = new Date();
  const local = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  expect((await json('kpi', 'status', file)).today).toBe(local);
  const text = (await lila('kpi', 'status', file, '--today', '2026-12-22', '--lang', 'es')).out;
  expect(text).toContain('4.6 min (2026-11-30, observed, Front desk log); cerca');
  expect((await lila('kpi', 'status', file, '--process', 'nope')).err).toContain('nope');
  expect((await lila('kpi', 'status', file, '--today', '2026-13-01')).code).toBe(1);
});

test('status says why there is no value: unreadable file, unreadable process, unreadable run', async () => {
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: '{', 'processes/billing/model.bpmn': '<broken', 'processes/check-in/runs/x.result.json': '{' }));
  const answer = await json('kpi', 'status', file, '--today', '2026-12-22');
  expect(answer.readings.filter((r: { kpi: string }) => r.kpi === CHECK_IN_TIME).map((r: { reason: string; value: null }) => [r.reason, r.value])).toEqual([['unreadable', null]]);
  expect(answer.unreadable.map((p: { slug: string }) => p.slug)).toEqual(['billing']);
  expect(answer.problems.map((p: { file: string }) => p.file)).toContain(TIME_ENTRY);
  expect(answer.readings.some((r: { unreadableRun?: true }) => r.unreadableRun === true)).toBe(true);
  const text = (await lila('kpi', 'status', file)).out;
  expect(text).toContain('1 process could not be read');
  expect(text).toContain('the measurement file cannot be read');
  expect(text).toContain('could not be read, so this may not be the newest');
  const listed = await lila('kpi', 'measurements', file, CHECK_IN_TIME);
  expect(listed.code).toBe(1);
  expect(listed.err).toContain('E-MEDICION');
});

test('measure and unmeasure: refusals write nothing, a dry run writes nothing', async () => {
  const before = sha();
  const measure = ['kpi', 'measure', file, CHECK_IN_TIME, '--date', '2026-11-30', '--value', '4.4'];
  const refused = await lila(...measure);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain('E-MEDICION');
  expect(refused.err).toContain('"value":4.6');
  expect(refused.err).toContain('"value":4.4,"unit":"min"');
  expect((await lila(...measure, '--replace', '--dry-run')).code).toBe(0);
  const missing = await lila('kpi', 'unmeasure', file, CHECK_IN_TIME, '--date', '2020-01-01');
  expect(missing.err).toContain('not-found');
  expect((await lila(...measure.slice(0, 6), 'x', '--value', '1')).code).toBe(1);
  expect((await lila(...measure, '--process', 'nope')).err).toContain('nope');
  expect((await lila(...measure, '--element', '__proto__')).code).toBe(1);
  expect(sha()).toBe(before);

  expect((await lila(...measure, '--replace')).code).toBe(0);
  expect(textOf(readFileSync(file), TIME_ENTRY)).toContain('"date":"2026-11-30","value":4.4');
  const added = await json('kpi', 'measure', file, CHECK_IN_TIME, '--date', '2026-12-01', '--value', '3', '--process', 'check-in', '--element', '__proto__');
  expect(added.added[0]).toMatchObject({ process: CHECK_IN, element: '__proto__', origin: null });
  expect(added.warnings).toHaveLength(1);
  expect((await lila('kpi', 'unmeasure', file, CHECK_IN_TIME, '--date', '2026-12-01', '--process', 'check-in', '--element', '__proto__')).code).toBe(0);
  expect((await json('kpi', 'measurements', file, GUEST_SATISFACTION)).measurements.map((m: { date: string }) => m.date)).toEqual(['2026-12-31', '2025-12-31']);
});

test('a process that is gone is listed by id and its values can be deleted', async () => {
  const gone = 'process-h9n0n3x1st00';
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: TIME.replace(CHECK_IN, gone) }));
  const list = await json('kpi', 'measurements', file, CHECK_IN_TIME);
  expect(list.measurements.find((m: { process: string | null }) => m.process === gone)).toMatchObject({ unresolved: true });
  expect((await lila('kpi', 'unmeasure', file, CHECK_IN_TIME, '--date', '2026-11-30', '--process', gone, '--element', 'Task_Verify')).code).toBe(0);
});

test('ids of persons are left out unless --persons', async () => {
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: TIME.replaceAll(CHECK_IN, 'person-x').replaceAll('Task_Verify', 'T') }));
  const hidden = (await lila('kpi', 'measurements', file, CHECK_IN_TIME, '--json')).out;
  expect(hidden).not.toContain('person-x');
  expect((await lila('kpi', 'status', file, '--json')).out).not.toContain('person-x');
  expect((await lila('kpi', 'measurements', file, CHECK_IN_TIME, '--json', '--persons')).out).toContain('person-x');
});

test('a refusal, a warning and the message of a broken file print no person id unless --persons', async () => {
  const person = 'person-h2b3nc4rt3r5';
  const stored = TIME.replace('"Front desk log"}\n  ]', 'x')
    .replaceAll('"Front desk log"', `"${person}"`)
    .replace('"element":"Task_Verify"', `"element":"${person}"`);
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: stored }));
  const measure = ['kpi', 'measure', file, CHECK_IN_TIME, '--date', '2026-11-30', '--value', '4'];
  for (const args of [measure, [...measure, '--process', 'check-in', '--element', person]]) {
    const refused = await lila(...args);
    expect(refused.err).toContain('[exists]');
    expect(refused.err).not.toContain(`"origin":"${person}"`);
    expect((await lila(...args, '--persons')).err).toContain(person);
  }
  const bare = await lila(...measure, '--process', 'check-in', '--element', person);
  expect(bare.err).toContain('a person (name left out)');
  expect(bare.err).not.toContain(person);
  const warned = await lila('kpi', 'measure', file, CHECK_IN_TIME, '--date', '2026-12-01', '--value', '1', '--process', 'check-in', '--element', person, '--json');
  expect(warned.out).not.toContain(person);
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: person }));
  for (const args of [['kpi', 'status', file], ['kpi', 'measurements', file, CHECK_IN_TIME]]) {
    const answer = await lila(...args);
    expect(answer.out + answer.err).not.toContain('person-');
  }
});

test('a folder is refused in words, a negative value is written with =, a delete says how many go', async () => {
  expect((await lila('kpi', 'status', scratch)).err).toContain('.lila file only');
  expect((await lila('kpi', 'measure', file, CHECK_IN_TIME, '--date', '2026-12-01', '--value=-5', '--dry-run')).code).toBe(0);
  const gone = await lila('catalog', 'delete', file, CHECK_IN_TIME, '--remove-references', '--delete-measurements', '--dry-run');
  expect(gone.out).toContain('3 measurements would be deleted');
  expect((await json('kpi', 'status', file)).readings[0].place ?? (await json('kpi', 'status', file)).readings[1].place).toMatchObject({ slug: 'check-in' });
});

test('a parser quote cut inside a person id prints no part of it; one measurement is singular', async () => {
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: `["person-h2b3nc4rt3r5",x]` }));
  for (const args of [['kpi', 'status', file], ['kpi', 'measurements', file, CHECK_IN_TIME]]) {
    const { out, err } = await lila(...args);
    expect(out + err).toContain('is not valid JSON');
    expect(out + err).not.toContain('rt3r5');
  }
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: '{"formatVersion":1,"type":"kpi-observation","id":"kpi-h1ch3ck1nm1n","measurements":[{"date":"2026-01-01","value":1,"source":"manual"}]}' }));
  expect((await lila('kpi', 'measurements', file, CHECK_IN_TIME)).out).toContain('1 measurement,');
});

test('catalog delete of a KPI with measurements needs --delete-measurements', async () => {
  const before = sha();
  const refused = await lila('catalog', 'delete', file, CHECK_IN_TIME, '--remove-references');
  expect(refused.err).toContain('has measurements (3)');
  expect(refused.err).toContain('--delete-measurements');
  expect(sha()).toBe(before);
  expect((await lila('catalog', 'delete', file, CHECK_IN_TIME, '--remove-references', '--delete-measurements')).code).toBe(0);
  expect(textOf(readFileSync(file), TIME_ENTRY)).toBeUndefined();
});

test('the engine refuses a relabel without a unit to give, trims it, and words `exists` with both units', async () => {
  const document = decodeLila(await measuredHotel());
  expect(() => relabelMeasurements(document, CHECK_IN_TIME, 'min', undefined as unknown as null)).toThrow('E-MEDICION');
  expect(relabelMeasurements(document, CHECK_IN_TIME, 'min', ' mins ').replaced[0]!.unit).toBe('mins');
  const catalog = KPI_CATALOG.map((o) => (o.id === CHECK_IN_TIME ? { ...o, unit: 'h' } : o));
  writeFileSync(file, await encodeLila({ ...(await kpiHotelRepository(catalog)), measurements: document.measurements! }));
  const refused = await lila('kpi', 'measure', file, CHECK_IN_TIME, '--date', '2026-10-31', '--value', '5.2');
  expect(refused.err).toContain('"unit":"min"');
  expect(refused.err).toContain('given {"date":"2026-10-31","value":5.2,"unit":"h"}');
});

/* #966: `lila kpi export|import`. */

const HEAD = 'kpi,process,element,date,value,unit,source,origin';
const sheetFile = (name: string, ...lines: string[]): string => {
  const path = join(scratch, name);
  writeFileSync(path, `${lines.join('\r\n')}\r\n`);
  return path;
};

test('export then import: all unchanged and the file is the same, as a workbook and as CSV (#966)', async () => {
  const before = sha();
  for (const name of ['kpi.xlsx', 'kpi.csv']) {
    const out = join(scratch, name);
    const exported = await json('kpi', 'export', file, '--out', out);
    expect(exported).toMatchObject({ format: name.slice(4), report: { lossy: [], tooLong: [] }, unreadable: [], leftOut: [] });
    const answer = await json('kpi', 'import', file, out);
    // The three of «Check-in time» and the two of the KPI `constructor`.
    expect(answer.counts).toEqual({ added: 0, replaced: 0, unchanged: 5, refused: 0, discarded: 0 });
    expect([answer.changed, answer.written]).toEqual([false, false]);
    expect((await lila('kpi', 'import', file, out)).out).toContain('5 unchanged, 0 refused, 0 discarded (nothing written)');
  }
  expect(sha()).toBe(before);
  expect((await lila('kpi', 'export', file, '--out', join(scratch, 'es.csv'), '--lang', 'es')).out).toContain('Hoja de KPI escrita');
});

test('import: a new row and a changed one, without and with --replace, and a dry run (#966)', async () => {
  const before = sha();
  const sheet = sheetFile('two.csv', `${HEAD},note`, `constructor,,,2027-01-31,93,,manual,,x`, `${CHECK_IN_TIME},,,2026-11-30,4.4,min,observed,Front desk log,`);
  const dry = await json('kpi', 'import', file, sheet, '--replace', '--dry-run');
  expect([dry.counts.added, dry.counts.replaced, dry.changed, dry.written]).toEqual([1, 1, true, false]);
  expect((await lila('kpi', 'import', file, sheet, '--replace', '--dry-run')).out).toContain('dry run, nothing written');
  expect(sha()).toBe(before);

  const refused = await lila('kpi', 'import', file, sheet);
  expect(refused.code).toBe(1);
  expect(refused.out).toContain('row 2 add kpi/constructor: 2027-01-31  93');
  expect(refused.out).toContain('1 added, 0 replaced, 0 unchanged, 1 refused, 0 discarded (written)');
  expect(refused.out).toContain('ignored column: kpi-observation note');
  expect(refused.err).toMatch(/^E-MEDICION: row 3: .*\[exists, value\]$/m);

  const both = await lila('kpi', 'import', file, sheet, '--replace');
  expect(both.code).toBe(0);
  expect(both.out).toContain('row 3 replace kpi/' + CHECK_IN_TIME + ': 2026-11-30  4.4 min');
  expect(both.out).toContain('discards: 2026-11-30  4.6 min');
  expect(both.out).toContain('0 added, 1 replaced, 1 unchanged');
  expect(textOf(readFileSync(file), TIME_ENTRY)).toContain('"date":"2026-11-30","value":4.4');
  // The KPI `constructor` goes out and comes back as it is.
  const after = sha();
  const out = join(scratch, 'after.xlsx');
  await lila('kpi', 'export', file, '--out', out);
  expect((await json('kpi', 'import', file, out)).counts.unchanged).toBe(6);
  expect(sha()).toBe(after);
});

test('import: a conflict settled with --replace lists every discarded value (#966)', async () => {
  const other = '{"date":"2026-10-31","value":5,"unit":"min","source":"manual"}';
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: TIME.replace('  ]', `  ,${other}\n  ]`) }));
  const sheet = sheetFile('one.csv', HEAD, `${CHECK_IN_TIME},,,2026-10-31,6,,manual,`);
  const answer = await json('kpi', 'import', file, sheet, '--replace');
  expect(answer.counts).toMatchObject({ replaced: 1, discarded: 2 });
  expect(answer.replaced[0]).toMatchObject({ row: 2, value: 6 });
  expect(answer.replaced[0].discarded.map((m: { value: number }) => m.value).sort()).toEqual([5, 5.2]);
});

test('export refuses an existing file without --force, the .lila always; bad paths are refused (#966)', async () => {
  const before = sha();
  const out = join(scratch, 'kpi.csv');
  writeFileSync(out, 'mine');
  expect((await lila('kpi', 'export', file, '--out', out)).code).toBe(1);
  expect(readFileSync(out, 'utf8')).toBe('mine');
  expect((await lila('kpi', 'export', file, '--out', out, '--force')).code).toBe(0);
  const alias = join(scratch, 'alias.csv');
  linkSync(file, alias);
  expect((await lila('kpi', 'export', file, '--out', alias, '--force')).code).toBe(1);
  for (const args of [
    ['export', file, '--out', file, '--force'],
    ['export', file, '--out', join(scratch, 'kpi.txt')],
    ['export', scratch, '--out', join(scratch, 'x.csv')],
    ['export', file],
    ['import', file, file],
    ['import', scratch, out],
    ['import', file, join(scratch, 'none.csv')],
    ['import', file],
  ]) {
    expect((await lila('kpi', ...args)).code, args.join(' ')).toBe(1);
  }
  expect(sha()).toBe(before);
});

test('import and export name no person unless --persons (#966)', async () => {
  const id = 'person-z9z9z9z9z9z9';
  const document = decodeLila(await hotelWith({ [TIME_ENTRY]: TIME.replaceAll('Front desk log', id) }));
  writeFileSync(file, await encodeLila({ ...document, catalog: [...document.catalog!, { type: 'person', id, name: 'Zoe Quill', revision: 1 }] }));
  const sheet = sheetFile(
    'p.csv',
    `${HEAD},Zoe Quill,by ${id}`,
    `${CHECK_IN_TIME},,,2026-11-30,4,,observed,${id},,`,
    `${id},,,2026-11-30,4,,manual,,,`,
    `${CHECK_IN_TIME},${id},,2026-12-01,4,,manual,,,`,
    `${CHECK_IN_TIME},${CHECK_IN},${id},2026-12-02,4,,manual,,,`,
  );
  for (const args of [['import', file, sheet, '--dry-run'], ['import', file, sheet, '--dry-run', '--replace'], ['export', file, '--out', join(scratch, 'o.csv'), '--force']]) {
    for (const format of [[], ['--json']]) {
      const hidden = await lila('kpi', ...args, ...format);
      expect(hidden.out + hidden.err).not.toContain(id);
      expect(hidden.out + hidden.err).not.toContain('Zoe Quill');
    }
  }
  const shown = await lila('kpi', 'import', file, sheet, '--dry-run', '--json', '--persons');
  expect(shown.out).toContain(id);
  expect(shown.out).toContain('Zoe Quill');
});

test('export names the KPI it leaves out; a long `exists` text is cut and a `limit` refusal reads well (#966)', async () => {
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: '{' }));
  const out = join(scratch, 'left.csv');
  const exported = await json('kpi', 'export', file, '--out', out);
  expect(exported.leftOut).toMatchObject([{ kpi: CHECK_IN_TIME, file: TIME_ENTRY }]);
  expect(readFileSync(out, 'utf8')).not.toContain(CHECK_IN_TIME);
  expect((await lila('kpi', 'export', file, '--out', out, '--force', '--lang', 'es')).out).toContain(`kpi/${CHECK_IN_TIME} no está en la hoja`);

  const day = (value: number): string => `{"date":"2026-10-31","value":${value},"unit":"min","source":"manual"}`;
  const many = Array.from({ length: 5000 }, (_, i) => day(i)).join(',');
  writeFileSync(file, await hotelWith({ [TIME_ENTRY]: `{"formatVersion":1,"type":"kpi-observation","id":"${CHECK_IN_TIME}","measurements":[${many}]}` }));
  const sheet = sheetFile('over.csv', HEAD, `${CHECK_IN_TIME},,,2026-10-31,-1,,manual,`, `${CHECK_IN_TIME},,,2027-01-01,1,,manual,`);
  const refused = (await json('kpi', 'import', file, sheet)).refused;
  expect(refused[0].message).toContain('stored values not quoted here: 4995');
  expect(refused[0].message.length).toBeLessThan(2000);
  expect(refused[1]).toMatchObject({ row: 3, reason: 'limit' });
  expect(refused[1]).not.toHaveProperty('column');
  const text = await lila('kpi', 'import', file, sheet);
  expect(text.err).toMatch(/row 3: .*at most 5000 measurements\. \[limit\]$/m);
  const replaced = await json('kpi', 'import', file, sheet, '--replace', '--dry-run');
  expect(replaced.replaced[0].discarded).toHaveLength(5000);
});

test('a person id in any column of a sheet is printed by no refusal, warning or entry; headers are printable (#966)', async () => {
  const id = 'person-z9z9z9z9z9z9';
  const document = decodeLila(await measuredHotel());
  writeFileSync(file, await encodeLila({ ...document, catalog: [...document.catalog!, { type: 'person', id, name: 'Zoe Quill', revision: 1 }] }));
  const columns = HEAD.split(',');
  const good = [CHECK_IN_TIME, '', '', '2027-03-01', '1', '', 'manual', ''];
  const rows = columns.map((_, at) => good.map((cell, i) => (i === at ? id : i === 3 ? `2027-03-0${at + 1}` : cell)));
  // The same with a process, so that the element is read; and against a stored value (`exists`).
  rows.push([CHECK_IN_TIME, CHECK_IN, id, '2027-04-01', '1', '', 'manual', id]);
  rows.push([CHECK_IN_TIME, '', '', '2026-11-30', '1', '', 'manual', id]);
  const sheet = sheetFile('ids.csv', `${HEAD},kpi.name,a\u001b[31m\u0007b,${'x'.repeat(500)}`, ...rows.map((row) => row.join(',')));
  for (const args of [[], ['--replace'], ['--json'], ['--lang', 'es']]) {
    const printed = await lila('kpi', 'import', file, sheet, '--dry-run', ...args);
    expect(printed.out + printed.err, args.join()).not.toContain(id);
  }
  const text = (await lila('kpi', 'import', file, sheet, '--dry-run')).out;
  expect(text).toContain('a\\u{1b}[31m\\u{7}b');
  expect(text).not.toContain('x'.repeat(101));
  const measured = await lila('kpi', 'measure', file, CHECK_IN_TIME, '--date', '2027-03-01', '--value', '1', '--unit', id);
  expect(measured.err).toContain('unit-mismatch');
  expect(measured.err).not.toContain(id);
});

test('an origin such as _x0041_ goes through kpi export and import unchanged (#1071)', async () => {
  const origin = '_x0041_ _x005F_ _x0041_x0042_';
  const key = ['--date', '2026-12-01'];
  const sheet = join(scratch, 'kpi.xlsx');
  expect((await lila('kpi', 'measure', file, CHECK_IN_TIME, ...key, '--value', '4', '--origin', origin)).code).toBe(0);
  expect((await lila('kpi', 'export', file, '--out', sheet)).code).toBe(0);
  expect((await lila('kpi', 'unmeasure', file, CHECK_IN_TIME, ...key)).code).toBe(0);
  expect((await lila('kpi', 'import', file, sheet)).code).toBe(0);
  const listed = await json('kpi', 'measurements', file, CHECK_IN_TIME);
  expect(JSON.stringify(listed)).toContain(JSON.stringify(origin));
  const before = sha();
  expect((await lila('kpi', 'import', file, sheet)).code).toBe(0);
  expect(sha()).toBe(before);
});
