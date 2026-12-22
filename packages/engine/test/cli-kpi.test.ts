/** #965: `lila kpi status|measurements|measure|unmeasure` and `catalog delete --delete-measurements`. */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
