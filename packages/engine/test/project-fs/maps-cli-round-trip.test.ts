/**
 * RM-02 § 10 (#775): the `lila` twins of the writing agent tools, on the Hotel repository with its
 * two maps, leave both `maps/` entries byte for byte. The MCP side is
 * `packages/mcp/test/maps-round-trip.test.ts`. `process delete` is left out: #778 changes it.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { unzipSync } from 'fflate';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { parseBpmn } from '../../src/bpmn/index.js';
import { main } from '../../src/cli.js';
import { decodeLilaArchive, defaultScenario, encodeLila, processesOf, withProcesses } from '../../src/project/index.js';
import { BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY, hotelWithMaps } from '../project/fixtures/maps-hotel.js';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const SPA =
  '<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="http://example.test"><bpmn:process id="Process_Spa" name="Spa" isExecutable="false"><bpmn:startEvent id="S"/><bpmn:task id="T"/><bpmn:endEvent id="E"/><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T"/><bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E"/></bpmn:process></bpmn:definitions>';

let scratch: string;
let file: string;
let out: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-maps-cli-'));
  file = join(scratch, 'hotel.lila');
  out = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

/** The base fixture with `as-is` and `to-be` scenarios in `check-in`, so the scenario commands have them. */
async function fixture(): Promise<Uint8Array> {
  const { document, preserved } = decodeLilaArchive(hotelWithMaps());
  const processes = await Promise.all(
    processesOf(document).map(async (p) => {
      if (p.slug !== 'check-in') return p;
      const { ir } = await parseBpmn(p.model.xml);
      return { ...p, scenarios: { 'as-is.scenario.json': { ...defaultScenario(ir), name: 'AS-IS' }, 'to-be.scenario.json': { ...defaultScenario(ir), name: 'TO-BE' } } };
    }),
  );
  return encodeLila(withProcesses(document, processes), preserved);
}

test('every writing lila command keeps both maps/ entries byte for byte (RM-02 § 10)', async () => {
  writeFileSync(file, await fixture());
  let last = '';
  const maps = (label: string): Record<string, string> => {
    const bytes = new Uint8Array(readFileSync(file));
    expect(sha(bytes), `${label} wrote nothing`).not.toBe(last);
    last = sha(bytes);
    const entries = unzipSync(bytes);
    return { [HOTEL_MAP_ENTRY]: sha(entries[HOTEL_MAP_ENTRY]!), [BACK_OFFICE_MAP_ENTRY]: sha(entries[BACK_OFFICE_MAP_ENTRY]!) };
  };
  const expected = maps('fixture');
  const hotel = unzipSync(hotelWithMaps());
  expect(expected).toEqual({ [HOTEL_MAP_ENTRY]: sha(hotel[HOTEL_MAP_ENTRY]!), [BACK_OFFICE_MAP_ENTRY]: sha(hotel[BACK_OFFICE_MAP_ENTRY]!) });
  const put = (name: string, text: string): string => {
    writeFileSync(join(scratch, name), text);
    return join(scratch, name);
  };
  const patch = put('patch.json', JSON.stringify([{ op: 'replace', path: '/run/replications', value: 2 }]));
  const ops = put('ops.json', JSON.stringify([{ op: 'rename', id: 'Task_Greet', name: 'Welcome' }]));
  const arrivals = put('Arrivals.csv', 'id,triggerCount\nStart_1,30\n');
  const spa = put('spa.bpmn', SPA);
  const outline = join(repo, 'examples/outline/credit-application.json');
  const commands: string[][] = [
    ['process', 'annotate', file, 'Task_Greet', '--process', 'check-in', '--documentation', 'Greets the guest.', '--responsibility', 'R:cajero'],
    ['catalog', 'adopt', file, 'cajero', '--type', 'role'],
    ['scenario', 'patch', file, 'as-is', '--process', 'check-in', '--patch', patch],
    ['run', file, 'as-is', '--process', 'check-in', '--replications', '1', '--save'],
    ['process', 'create', '--outline', outline, '-p', file],
    ['process', 'edit', '-p', file, '--ops', ops, '--process', 'check-in'],
    ['scenario', 'import', file, 'as-is', arrivals, '--process', 'check-in'],
    ['process', 'rename', file, 'billing', '--name', 'Invoicing'],
    ['scenario', 'rename', file, 'to-be', '--name', 'Today', '--process', 'check-in'],
    ['scenario', 'delete', file, 'Today', '--process', 'check-in'],
    ['process', 'attribute', 'define', file, '--name', 'SLA (h)', '--type', 'number', '--applies-to', 'task', '--process', 'check-in'],
    ['process', 'import', '-p', file, '--bpmn', spa],
  ];
  for (const command of commands) {
    out.length = 0;
    expect(await main(command), `${command.slice(0, 2).join(' ')}: ${out.join('\n')}`).toBe(0);
    expect(maps(command.slice(0, 2).join(' ')), command.join(' ')).toEqual(expected);
  }
  out.length = 0;
  expect(await main(['catalog', 'create', file, '--type', 'unit', '--name', 'Spa', '--json']), out.join('\n')).toBe(0);
  expect(maps('catalog create')).toEqual(expected);
  const id = (JSON.parse(out.join('\n')) as { object: { id: string } }).object.id;
  expect(await main(['catalog', 'update', file, id, '--base-revision', '1', '--name', 'Wellness']), out.join('\n')).toBe(0);
  expect(maps('catalog update')).toEqual(expected);
  expect(await main(['catalog', 'delete', file, id]), out.join('\n')).toBe(0);
  expect(maps('catalog delete')).toEqual(expected);
}, 120_000);
