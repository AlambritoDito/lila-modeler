/**
 * Renaming and deleting processes and scenarios of a `.lila` (#634): `renameLilaProcess`,
 * `deleteLilaProcess`, `renameLilaScenario` and `deleteLilaScenario`, and `lila process|scenario
 * rename|delete` through `main`. Every refusal and every dry run leaves the file byte for byte; a
 * write keeps the other processes as they were, and what it removes is gone from `get_project`.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHash } from 'node:crypto';

import { strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { main } from '../../src/cli.js';
import {
  decodeLila,
  decodeLilaArchive,
  encodeLila,
  lintMaps,
  mapOf,
  processesOf,
  processIds,
  withMaps,
  withProcesses,
  type ProcessDocument,
  type ProjectDocument,
} from '../../src/project/index.js';
import {
  deleteLilaProcess,
  deleteLilaScenario,
  lilaProjectInventory,
  renameLilaProcess,
  renameLilaScenario,
} from '../../src/project-fs/index.js';
import { EXAMPLE_LILA, pedidoWithRuns } from './export-fixture.js';
import { BACK_OFFICE_MAP, BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY, HOTEL_MAP_ID, hotelWithMaps } from '../project/fixtures/maps-hotel.js';

let scratch: string;
let out: string[];

beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'lila-manage-'));
  out = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void out.push(args.join(' ')));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(scratch, { recursive: true, force: true });
});

/** A process whose call activity names pedido's `Process_Restaurante` as a QName, as Bizagi writes it. */
const CALLER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs_Llamador" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_Llamador" isExecutable="false">
    <bpmn:startEvent id="Start_L" />
    <bpmn:callActivity id="Call_Pedido" name="Take order &amp; pay" calledElement="tns:Process_Restaurante" />
    <bpmn:endEvent id="End_L" />
    <bpmn:sequenceFlow id="Flow_L1" sourceRef="Start_L" targetRef="Call_Pedido" />
    <bpmn:sequenceFlow id="Flow_L2" sourceRef="Call_Pedido" targetRef="End_L" />
  </bpmn:process>
</bpmn:definitions>
`;

function process(slug: string, name: string, xml: string, id: string): ProcessDocument {
  return {
    slug,
    name,
    model: { id, name: 'model.bpmn', xml, revision: 3 },
    scenarios: { 'as-is.scenario.json': { version: 1, name: 'AS-IS', model: 'model.bpmn' } },
    scenarioRevisions: { 'as-is.scenario.json': 1 },
    runs: [],
  };
}

/**
 * pedido with a run of each of its two scenarios (`run-1` of the AS-IS, `run-2` of the TO-BE, which
 * extends it), as a repository with the processes `extra` after it.
 */
async function repository(extra: readonly ProcessDocument[]): Promise<string> {
  const file = join(scratch, 'repo.lila');
  await pedidoWithRuns(file, ['as-is.scenario.json', 'to-be-3-cajeros.scenario.json']);
  const base = decodeLila(readFileSync(file));
  const document: ProjectDocument =
    extra.length === 0 ? base : { ...base, process: { slug: 'pedido', name: 'Pedido' }, processes: [...extra] };
  writeFileSync(file, encodeLila(document));
  return file;
}

/** pedido's model under process ids of its own, so a call to pedido does not name it too. */
const copia = (): ProcessDocument => {
  const xml = decodeLila(readFileSync(EXAMPLE_LILA)).model.xml.replaceAll('Process_Restaurante', 'Process_Copia').replaceAll('Process_Cliente', 'Process_CopiaCliente');
  return process('copia', 'Copia', xml, 'Process_Copia');
};
const llamador = (): ProcessDocument => process('llamador', 'Llamador', CALLER_XML, 'Process_Llamador');

function read(file: string): ProjectDocument {
  return decodeLila(readFileSync(file));
}

/** Runs `work`, expects it to throw `message`, and the file to be byte for byte as before. */
async function refused(file: string, work: () => Promise<unknown>, message: RegExp): Promise<void> {
  const before = readFileSync(file);
  await expect(work()).rejects.toThrow(message);
  expect(readFileSync(file).equals(before)).toBe(true);
}

describe('processIds', () => {
  test('the ids of every bpmn:process, with any prefix or none', () => {
    expect(processIds(read(EXAMPLE_LILA).model.xml)).toEqual(['Process_Restaurante', 'Process_Cliente']);
    expect(processIds('<definitions><process id="P1"/><x:process name="b" id=\'P2\'/></definitions>')).toEqual(['P1', 'P2']);
  });
});

describe('renameLilaProcess', () => {
  test('sets the name and keeps the slug and every other process', async () => {
    const file = await repository([copia()]);
    const before = read(file);
    const result = await renameLilaProcess({ file, process: 'copia', name: '  Copy  ' });
    expect(result).toMatchObject({ dryRun: false, written: true, process: 'copia', before: 'Copia', after: 'Copy', notes: [] });
    const after = processesOf(read(file));
    expect(after.map((p) => [p.slug, p.name])).toEqual([['pedido', 'Pedido'], ['copia', 'Copy']]);
    expect(after[0]).toEqual(processesOf(before)[0]);
    expect({ ...after[1], name: 'Copia' }).toEqual(processesOf(before)[1]);
    // The first process too: its name lives in the manifest's `process`.
    await renameLilaProcess({ file, process: 'pedido', name: 'Orders' });
    expect(read(file).process).toEqual({ slug: 'pedido', name: 'Orders' });
  });

  test('dryRun and the same name leave the bytes unchanged', async () => {
    const file = await repository([copia()]);
    const bytes = readFileSync(file);
    expect(await renameLilaProcess({ file, process: 'copia', name: 'Copy', dryRun: true })).toMatchObject({ dryRun: true, written: false });
    expect(await renameLilaProcess({ file, process: 'copia', name: 'Copia' })).toMatchObject({ written: false, summary: expect.stringMatching(/Nothing changes/) });
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });

  test('refused with a single process, with an empty name, and for an unknown slug', async () => {
    const single = await repository([]);
    await refused(single, () => renameLilaProcess({ file: single, process: 'pedido', name: 'X' }), /has a single process/);
    await refused(single, () => renameLilaProcess({ file: single, process: 'pedido', name: 'X', locale: 'es' }), /tiene un solo proceso/);
    const file = await repository([copia()]);
    await refused(file, () => renameLilaProcess({ file, process: 'copia', name: '  ' }), /cannot be empty/);
    await refused(file, () => renameLilaProcess({ file, process: 'nope', name: 'X' }), /no process "nope"/);
  });
});

describe('deleteLilaProcess', () => {
  test('refused while a call activity of another process targets it; the refusal lists it', async () => {
    const file = await repository([llamador()]);
    await refused(file, () => deleteLilaProcess({ file, process: 'pedido' }), /llamador\/Call_Pedido \(Take order & pay\)/);
    await refused(file, () => deleteLilaProcess({ file, process: 'pedido', locale: 'es' }), /actividades de llamada.*llamador\/Call_Pedido/);
  });

  test('refused for the last process', async () => {
    const file = await repository([]);
    await refused(file, () => deleteLilaProcess({ file, process: 'pedido' }), /only process/);
    await refused(file, () => deleteLilaProcess({ file, process: 'pedido', locale: 'es' }), /único proceso/);
  });

  test('removes the process with its scenarios and runs, and keeps the others', async () => {
    const file = await repository([copia(), llamador()]);
    const before = processesOf(read(file));
    const bytes = readFileSync(file);
    const dry = await deleteLilaProcess({ file, process: 'copia', dryRun: true });
    expect(readFileSync(file).equals(bytes)).toBe(true);
    const result = await deleteLilaProcess({ file, process: 'copia' });
    expect({ ...dry, dryRun: false, written: true, summary: '' }).toEqual({ ...result, summary: '' });
    expect(result).toMatchObject({ written: true, process: 'copia', name: 'Copia', removedScenarios: ['as-is.scenario.json'], removedRuns: [], slugs: ['pedido', 'llamador'], notes: [] });
    expect(processesOf(read(file))).toEqual([before[0], before[2]]);
  });

  test('down to one process with a name of its own: it keeps its name, slug and version 2 (#1175)', async () => {
    const file = await repository([copia()]);
    const copy = processesOf(read(file))[1]!;
    const dry = await deleteLilaProcess({ file, process: 'pedido', dryRun: true });
    const result = await deleteLilaProcess({ file, process: 'pedido' });
    expect(result).toMatchObject({ slugs: ['copia'], notes: [] });
    expect(dry).toMatchObject({ slugs: ['copia'], notes: [] });
    expect(processesOf(read(file))).toEqual([copy]);
    expect(await lilaProjectInventory({ file })).toMatchObject({ formatVersion: 2, processes: [{ slug: 'copia', name: 'Copia' }] });
  });

  test('down to one process named as the project: a version 1 archive that get_project reads, the runs gone', async () => {
    const file = await repository([{ ...copia(), name: read(EXAMPLE_LILA).name }]);
    const copy = processesOf(read(file))[1]!;
    const result = await deleteLilaProcess({ file, process: 'pedido' });
    expect(result.removedScenarios).toEqual(['as-is.scenario.json', 'to-be-3-cajeros.scenario.json']);
    expect(result.removedRuns).toEqual(['run-1', 'run-2']);
    expect(result.summary).toMatch(/with 2 scenarios and 2 saved runs/);
    // Version 1 has no slug: it follows the project's name.
    expect(result.slugs).toEqual(['pedido']);
    expect(result.notes).toEqual([expect.stringMatching(/"pedido" is now the only process.*slug pedido/)]);
    const written = read(file);
    expect(written.process).toBeUndefined();
    expect(written.processes).toBeUndefined();
    expect(written.model).toEqual(copy.model);
    const inventory = await lilaProjectInventory({ file });
    expect(inventory.formatVersion).toBe(1);
    expect(inventory.processes).toHaveLength(1);
    expect(inventory.processes[0]).toMatchObject({ processId: copy.model.id, runs: [] });
  });

  test('reads call activities as XML: references decoded, quoted ">" kept, comments and CDATA left out', async () => {
    const xml = (body: string): string => CALLER_XML.replace(/<bpmn:callActivity [^\n]*\n/, `${body}\n`);
    const quoted = { ...llamador(), model: { ...llamador().model, xml: xml('<bpmn:callActivity id="Call_Pedido" name="a &#62; b &#x26; c" documentation=\'calledElement="nope"\' calledElement="Process&#95;Restaurante" />') } };
    let file = await repository([quoted]);
    await refused(file, () => deleteLilaProcess({ file, process: 'pedido' }), /llamador\/Call_Pedido \(a > b & c\)/);
    const raw = { ...llamador(), model: { ...llamador().model, xml: xml('<bpmn:callActivity id="Call_Raw" name="a > b" calledElement="Process_Restaurante" />') } };
    file = await repository([raw]);
    await refused(file, () => deleteLilaProcess({ file, process: 'pedido' }), /llamador\/Call_Raw \(a > b\)/);
    const hidden = {
      ...llamador(),
      model: { ...llamador().model, xml: xml('<!-- <bpmn:callActivity id="Old" calledElement="Process_Restaurante" /> --><bpmn:task id="Call_Pedido"><bpmn:documentation><![CDATA[<callActivity id="Doc" calledElement="Process_Restaurante"/>]]></bpmn:documentation></bpmn:task>') },
    };
    file = await repository([hidden]);
    expect((await deleteLilaProcess({ file, process: 'pedido', dryRun: true })).written).toBe(false);
  });

  test('the process that calls is deleted freely', async () => {
    const file = await repository([llamador()]);
    expect((await deleteLilaProcess({ file, process: 'llamador' })).slugs).toEqual(['pedido']);
  });
});

describe('renameLilaScenario', () => {
  test('sets "name", keeps the entry and raises its revision and that of the scenarios extending it', async () => {
    const file = await repository([copia()]);
    const result = await renameLilaScenario({ file, process: 'pedido', scenario: 'AS-IS', name: 'Today' });
    expect(result).toMatchObject({ written: true, process: 'pedido', entry: 'as-is.scenario.json', before: 'AS-IS', after: 'Today', revision: 2 });
    const pedido = processesOf(read(file))[0]!;
    expect(pedido.scenarios['as-is.scenario.json']!['name']).toBe('Today');
    expect(pedido.scenarioRevisions).toEqual({ 'as-is.scenario.json': 2, 'to-be-3-cajeros.scenario.json': 2 });
    // The runs stay, now stale.
    expect((await lilaProjectInventory({ file })).processes[0]!.runs.map((r) => r.current)).toEqual([false, false]);
    // A leaf: only its own revision.
    await renameLilaScenario({ file, process: 'pedido', scenario: 'to-be-3-cajeros', name: 'Tomorrow' });
    expect(processesOf(read(file))[0]!.scenarioRevisions).toEqual({ 'as-is.scenario.json': 2, 'to-be-3-cajeros.scenario.json': 3 });
  });

  test('dryRun and the same name leave the bytes unchanged', async () => {
    const file = await repository([]);
    const bytes = readFileSync(file);
    expect(await renameLilaScenario({ file, scenario: 'as-is', name: 'Today', dryRun: true })).toMatchObject({ dryRun: true, written: false, revision: 2 });
    expect(await renameLilaScenario({ file, scenario: 'as-is', name: 'AS-IS' })).toMatchObject({ written: false, revision: 1 });
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });

  test('the same name is no change even when another scenario answers to it too', async () => {
    const file = await repository([]);
    const document = read(file);
    writeFileSync(file, encodeLila({ ...document, scenarios: { ...document.scenarios, 'AS-IS.scenario.json': { version: 1, model: 'model.bpmn' } } }));
    const bytes = readFileSync(file);
    expect(await renameLilaScenario({ file, scenario: 'as-is.scenario.json', name: 'AS-IS' })).toMatchObject({ written: false });
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });

  test('refused when another scenario already answers to that name, or the name is empty', async () => {
    const file = await repository([]);
    await refused(file, () => renameLilaScenario({ file, scenario: 'to-be-3-cajeros', name: 'AS-IS' }), /as-is\.scenario\.json .*already goes by "AS-IS"/);
    await refused(file, () => renameLilaScenario({ file, scenario: 'to-be-3-cajeros', name: 'as-is' }), /already goes by "as-is"/);
    await refused(file, () => renameLilaScenario({ file, scenario: 'to-be-3-cajeros', name: 'AS-IS', locale: 'es' }), /ya se llama "AS-IS"/);
    await refused(file, () => renameLilaScenario({ file, scenario: 'as-is', name: '' }), /cannot be empty/);
  });
});

describe('deleteLilaScenario', () => {
  test('removes the scenario, its revision and its runs, which get_project no longer lists', async () => {
    const file = await repository([copia()]);
    const bytes = readFileSync(file);
    const dry = await deleteLilaScenario({ file, process: 'pedido', scenario: 'TO-BE 3 cashiers', dryRun: true });
    expect(dry).toMatchObject({ dryRun: true, written: false, removedRuns: ['run-2'] });
    expect(readFileSync(file).equals(bytes)).toBe(true);
    const result = await deleteLilaScenario({ file, process: 'pedido', scenario: 'TO-BE 3 cashiers' });
    expect(result).toMatchObject({ written: true, process: 'pedido', entry: 'to-be-3-cajeros.scenario.json', removedRuns: ['run-2'], notes: [] });
    expect(result.summary).toMatch(/with 1 saved run\./);
    const pedido = processesOf(read(file))[0]!;
    expect(Object.keys(pedido.scenarios)).toEqual(['as-is.scenario.json']);
    expect(pedido.scenarioRevisions).toEqual({ 'as-is.scenario.json': 1 });
    const inventory = await lilaProjectInventory({ file });
    expect(inventory.processes[0]!.runs.map((r) => r.id)).toEqual(['run-1']);
    expect(inventory.processes[0]!.scenarios.map((s) => s.entry)).toEqual(['as-is.scenario.json']);
    expect(processesOf(read(file))[1]).toEqual(processesOf(decodeLila(bytes))[1]);
  });

  test('refused while other scenarios extend it, and for the last one', async () => {
    const file = await repository([copia()]);
    await refused(file, () => deleteLilaScenario({ file, process: 'pedido', scenario: 'as-is' }), /extend as-is\.scenario\.json: to-be-3-cajeros\.scenario\.json/);
    await refused(file, () => deleteLilaScenario({ file, process: 'pedido', scenario: 'as-is', locale: 'es' }), /heredan de as-is\.scenario\.json/);
    await refused(file, () => deleteLilaScenario({ file, process: 'copia', scenario: 'as-is' }), /only scenario of process copia/);
    await refused(file, () => deleteLilaScenario({ file, process: 'copia', scenario: 'as-is', locale: 'es' }), /único escenario del proceso copia/);
  });

  test('deleting as-is.scenario.json says edit_process can no longer store durations there', async () => {
    const file = await repository([]);
    const document = read(file);
    const { extends: _parent, ...own } = document.scenarios['to-be-3-cajeros.scenario.json']!;
    writeFileSync(file, encodeLila({ ...document, scenarios: { ...document.scenarios, 'to-be-3-cajeros.scenario.json': { ...own, model: 'model.bpmn' } } }));
    const result = await deleteLilaScenario({ file, scenario: 'as-is' });
    expect(result.removedRuns).toEqual(['run-1']);
    expect(result.notes).toEqual([expect.stringMatching(/edit_process .* durations, resources and branch probabilities .* can no longer take them/)]);
  });
});

describe('lila process|scenario rename|delete', () => {
  test('rename and delete a process, with --dry-run and --json', async () => {
    const file = await repository([copia()]);
    const bytes = readFileSync(file);
    expect(await main(['process', 'rename', file, 'copia', '--name', 'Copy', '--dry-run'])).toBe(0);
    expect(out.join('\n')).toMatch(/Dry run: would rename process copia from "Copia" to "Copy"/);
    expect(await main(['process', 'delete', file, 'copia', '--dry-run', '--json'])).toBe(0);
    expect(JSON.parse(out.at(-1)!)).toMatchObject({ dryRun: true, written: false, removedScenarios: ['as-is.scenario.json'] });
    expect(readFileSync(file).equals(bytes)).toBe(true);
    expect(await main(['process', 'rename', file, 'copia', '--name', 'Copy'])).toBe(0);
    expect(processesOf(read(file))[1]!.name).toBe('Copy');
    out = [];
    expect(await main(['--lang', 'es', 'process', 'delete', file, 'pedido'])).toBe(0);
    expect(out.join('\n')).toMatch(/Borrado el proceso "Pedido" \(pedido\).*2 escenarios y 2 corridas guardadas/);
    expect(read(file).process).toEqual({ slug: 'copia', name: 'Copy' });
    expect(read(file).processes).toBeUndefined();
  });

  test('rename and delete a scenario', async () => {
    const file = await repository([copia()]);
    expect(await main(['scenario', 'rename', file, 'to-be-3-cajeros', '--process', 'pedido', '--name', 'TO-BE 4', '--json'])).toBe(0);
    expect(JSON.parse(out.at(-1)!)).toMatchObject({ written: true, entry: 'to-be-3-cajeros.scenario.json', after: 'TO-BE 4', revision: 2 });
    expect(await main(['scenario', 'delete', file, 'TO-BE 4', '--process', 'pedido'])).toBe(0);
    expect(out.at(-1)).toMatch(/Deleted scenario to-be-3-cajeros\.scenario\.json of process pedido .*with 1 saved run/);
    expect(Object.keys(processesOf(read(file))[0]!.scenarios)).toEqual(['as-is.scenario.json']);
  });

  test('a refusal or a bad call writes nothing and exits 1', async () => {
    const file = await repository([copia()]);
    const bytes = readFileSync(file);
    expect(await main(['--lang', 'es', 'scenario', 'delete', file, 'as-is', '--process', 'copia'])).toBe(1);
    expect(out.at(-1)).toMatch(/único escenario/);
    expect(await main(['process', 'rename', file, 'copia'])).toBe(1);
    expect(out.at(-1)).toMatch(/--name/);
    expect(await main(['process', 'delete', file, 'copia', '--name', 'x'])).toBe(1);
    expect(await main(['scenario', 'rename', file, 'as-is', '--process', 'pedido'])).toBe(1);
    expect(await main(['scenario', 'delete', file])).toBe(1);
    expect(await main(['scenario', 'remove', file, 'as-is'])).toBe(1);
    expect(out.at(-1)).toMatch(/rename, delete/);
    expect(readFileSync(file).equals(bytes)).toBe(true);
  });
});

/* RM-02 § 7.3 (#778): a process that map nodes target, on the Hotel fixture of #775. */
describe('deleteLilaProcess and maps', () => {
  const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');
  const CALLER_TEXT =
    'process billing is the target of call activities in other processes: check-in/Call_Bill (Bill the stay), check-out/Call_Bill (Bill the stay). Point them at another process first. Nothing was written.';
  /** The shape of the result on the base branch, before #778, plus `detached` after `slugs`. */
  const KEYS = ['file', 'dryRun', 'written', 'process', 'name', 'removedScenarios', 'removedRuns', 'slugs', 'detached', 'summary', 'notes'];

  function put(name: string, bytes: Uint8Array): string {
    const file = join(scratch, name);
    writeFileSync(file, bytes);
    return file;
  }
  const entries = (file: string): Record<string, Uint8Array> => unzipSync(new Uint8Array(readFileSync(file)));

  /** Hotel with node-ch3ck1n00001 and link-1n2out000001 removed (written canonically): no map targets check-in. */
  function withoutCheckIn(extra: Record<string, string> = {}): Uint8Array {
    const { document, preserved } = decodeLilaArchive(hotelWithMaps());
    const hotel = mapOf(document, HOTEL_MAP_ID);
    const trimmed = { ...hotel, nodes: hotel.nodes.filter((n) => n.id !== 'node-ch3ck1n00001'), links: [] };
    const files = unzipSync(encodeLila(withMaps(document, (document.maps ?? []).map((m) => (m === hotel ? trimmed : m))), preserved));
    for (const [name, text] of Object.entries(extra)) files[name] = strToU8(text);
    return zipSync(files);
  }

  test('check-out is refused with E-PROCESO-EN-USO and its use; nothing written', async () => {
    const file = put('hotel.lila', hotelWithMaps());
    const before = sha(readFileSync(file));
    const error = await deleteLilaProcess({ file, process: 'check-out' }).catch((e: unknown) => e as Error & { code?: string; uses?: string[] });
    expect(error.code).toBe('E-PROCESO-EN-USO');
    expect(error.uses).toEqual(['map-h0t3lm4pr00t/node-ch3ck0ut0001']);
    expect(error.message).toMatch(/^E-PROCESO-EN-USO: process check-out is shown on maps by 1 node: map-h0t3lm4pr00t\/node-ch3ck0ut0001\./);
    await expect(deleteLilaProcess({ file, process: 'check-out', locale: 'es' })).rejects.toThrow(/^E-PROCESO-EN-USO: el proceso check-out aparece en mapas/);
    expect(sha(readFileSync(file))).toBe(before);
  });

  test.each(['en', 'es'] as const)('a map that would pass 2 MiB once detached is still refused as in use, or as too large with removeReferences (%s, #1047)', async (locale) => {
    const { document, preserved } = decodeLilaArchive(hotelWithMaps());
    const checkOut = processesOf(document).find((p) => p.slug === 'check-out')!;
    const nodes = Array.from({ length: 1000 }, (_, i) => ({
      id: `node-${String(i).padStart(12, '0')}`,
      kind: 'process' as const,
      x: Math.floor(i / 50) * 200,
      y: (i % 50) * 100,
      width: 160,
      height: 60,
      target: { process: checkOut.id! },
    }));
    const renamed = withProcesses(document, processesOf(document).map((p) => (p === checkOut ? { ...p, name: 'n'.repeat(3000) } : p)));
    const hotel = mapOf(document, HOTEL_MAP_ID);
    const big = withMaps(renamed, (document.maps ?? []).map((m) => (m === hotel ? { ...m, nodes, links: [] } : m)));
    const file = put('hotel.lila', encodeLila(big, preserved));
    const before = sha(readFileSync(file));

    const refused = await deleteLilaProcess({ file, process: 'check-out', dryRun: true, locale }).catch((e: unknown) => e as Error & { code?: string; uses?: string[] });
    expect(refused.code).toBe('E-PROCESO-EN-USO');
    expect(refused.uses).toHaveLength(1000);
    expect(refused.message).toContain(locale === 'en' ? 'is shown on maps by 1000 nodes' : 'aparece en mapas en 1000 nodos');
    expect(refused.message).toContain('(+980)');
    await expect(deleteLilaProcess({ file, process: 'check-out', locale })).rejects.toThrow(/^E-PROCESO-EN-USO: /);

    for (const dryRun of [true, false]) {
      const large = await deleteLilaProcess({ file, process: 'check-out', removeReferences: true, dryRun, locale }).catch((e: unknown) => e as Error & { code?: string });
      expect(large.code).toBe('LILA-MAP-INVALID');
      expect(large.message).toMatch(locale === 'en' ? /^map map-h0t3lm4pr00t would be larger than 2 MiB .*Nothing was written\.$/ : /^el mapa map-h0t3lm4pr00t pasaría de 2 MiB .*No se escribió nada\.$/);
    }
    expect(sha(readFileSync(file))).toBe(before);
  });

  test('with removeReferences: one write, the node a named placeholder, Back office the same bytes', async () => {
    const file = put('hotel.lila', hotelWithMaps());
    const before = sha(readFileSync(file));
    const dry = await deleteLilaProcess({ file, process: 'check-out', removeReferences: true, dryRun: true });
    expect(dry).toMatchObject({ written: false, detached: ['map-h0t3lm4pr00t/node-ch3ck0ut0001'], notes: ['1 map node would become a placeholder.'] });
    expect(sha(readFileSync(file))).toBe(before);
    const result = await deleteLilaProcess({ file, process: 'check-out', removeReferences: true });
    expect(result).toMatchObject({ written: true, detached: ['map-h0t3lm4pr00t/node-ch3ck0ut0001'], notes: ['1 map node became a placeholder.'] });
    const after = entries(file);
    expect(sha(after[HOTEL_MAP_ENTRY]!)).toBe('f2eeb8b17d1e5a838793d62913244638a0346dfd44ae79ce62206b93fd2315c3');
    expect(sha(after[BACK_OFFICE_MAP_ENTRY]!)).toBe(sha(BACK_OFFICE_MAP));
    const { document } = decodeLilaArchive(new Uint8Array(readFileSync(file)));
    expect(document.formatVersion).toBe(3);
    expect(processesOf(document).map((p) => [p.slug, p.id])).toEqual([
      ['check-in', 'process-h1chk1n0a2b3'],
      ['billing', 'process-h2b1ll1ng4c5'],
      ['archive', 'process-h4arch1v8f9g'],
    ]);
    expect(lintMaps(document)).toEqual([]);
  });

  test('billing and archive: the caller refusal, uncoded, even with removeReferences', async () => {
    const file = put('hotel.lila', hotelWithMaps());
    const before = sha(readFileSync(file));
    const error = await deleteLilaProcess({ file, process: 'billing', removeReferences: true }).catch((e: unknown) => e as Error & { code?: string });
    expect(error.message).toBe(CALLER_TEXT);
    expect(error.code).toBeUndefined();
    await expect(deleteLilaProcess({ file, process: 'archive', removeReferences: true })).rejects.toThrow(/^process archive is the target of call activities in other processes: billing\//);
    expect(sha(readFileSync(file))).toBe(before);
  });

  test('a process no map targets: the shape of today plus detached: [], every maps/ entry the same bytes', async () => {
    // An excluded map (a newer format) that targets check-in does not block it and is kept (§ 7.3).
    const newer = '{"formatVersion":2,"id":"map-n3w3r0000001","name":"Newer","revision":1,"nodes":[{"id":"node-x","kind":"process","x":0,"y":0,"width":10,"height":10,"target":{"process":"process-h1chk1n0a2b3"}}],"links":[]}';
    const file = put('hotel.lila', withoutCheckIn({ 'maps/map-n3w3r0000001.json': newer }));
    const maps = (): Record<string, string> =>
      Object.fromEntries(Object.entries(entries(file)).filter(([name]) => name.startsWith('maps/')).map(([name, bytes]) => [name, sha(bytes)]));
    const before = maps();
    expect(Object.keys(before)).toHaveLength(3);
    const result = await deleteLilaProcess({ file, process: 'check-in' });
    expect(Object.keys(result)).toEqual(KEYS);
    expect(result).toMatchObject({ written: true, detached: [], notes: [] });
    expect(maps()).toEqual(before);
    expect(entries(file)['maps/map-n3w3r0000001.json']).toEqual(strToU8(newer));
  });

  test('lila process delete: E-PROCESO-EN-USO and the --remove-references hint; then --remove-references --json', async () => {
    const file = put('hotel-maps.lila', hotelWithMaps());
    const before = sha(readFileSync(file));
    expect(await main(['process', 'delete', file, 'check-out'])).toBe(1);
    expect(out.at(-2)).toMatch(/^lila process: E-PROCESO-EN-USO: process check-out is shown on maps by 1 node: map-h0t3lm4pr00t\/node-ch3ck0ut0001/);
    expect(out.at(-1)).toMatch(/--remove-references/);
    expect(sha(readFileSync(file))).toBe(before);
    expect(await main(['process', 'delete', file, 'check-out', '--remove-references', '--dry-run', '--json'])).toBe(0);
    expect(JSON.parse(out.at(-1)!)).toMatchObject({ dryRun: true, detached: ['map-h0t3lm4pr00t/node-ch3ck0ut0001'] });
    expect(sha(readFileSync(file))).toBe(before);
    out = [];
    expect(await main(['process', 'delete', file, 'check-out', '--remove-references'])).toBe(0);
    expect(out.join('\n')).toMatch(/Deleted process "Check-out" \(check-out\)[\s\S]*1 map node became a placeholder\./);
    expect(sha(entries(file)[HOTEL_MAP_ENTRY]!)).toBe('f2eeb8b17d1e5a838793d62913244638a0346dfd44ae79ce62206b93fd2315c3');
    expect(await main(['process', 'rename', file, 'billing', '--name', 'x', '--remove-references'])).toBe(1);
  });
});
