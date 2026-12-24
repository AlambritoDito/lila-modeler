import { expect, it } from 'vitest';
import { nextScenarioRevisions } from '@lila-modeler/engine/project';
import { compare, simulate } from '@lila-modeler/engine';
import { parseBpmn } from '@lila-modeler/engine/bpmn';
import { createMap, deleteMap, detachProcess, encodeLila, ProjectFormatError, setQualityEnabled, updateMap, updateQualityRecord } from '@lila-modeler/engine/project';
import { FINDING, qualityHotel } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { unzipSync, zipSync } from 'fflate';
import { cargarConservadas, conservadasDe, conservadasListas, conservarEscrito, defaultScenarios, encodeProject, localizado, mapsToken, measurementsToken, newModelXml, qualityToken, readLila, readProject, seedModelXml, versionsToken } from './project';
import { en } from './strings.en';
import { es } from './strings.es';
import { prepareSimulation } from './simulationGate';
import type { ProjectDocument } from './store/ProjectStore';
import { setLocale } from './i18n';
import { BACK_OFFICE_MAP, BACK_OFFICE_MAP_ENTRY, HOTEL_MAP_ENTRY, hotelWithMaps } from '../../../packages/engine/test/project/fixtures/maps-hotel.js';

// This suite pins the Spanish translation. English is the app's base language since
// LILA-210, so the locale is set here instead of depending on the machine's.
setLocale('es');
it('modelo propio → dos escenarios → simular → snapshot JSON → reabrir → comparar', async () => {
  // `newModelXml()` (#409) is an empty process now; this round-trip needs a real start→task→end
  // model to simulate, so it uses the fixture from `seedModelXml()` instead.
  const xml = seedModelXml(); const { ir } = await parseBpmn(xml); const scenarios = defaultScenarios(ir);
  const runs = await Promise.all(Object.keys(scenarios).map(async (name) => {
    const prepared = await prepareSimulation(xml, name, scenarios);
    return { id: name, scenarioName: name, result: simulate(prepared.ir, prepared.scenario),
      inputs: { modelRevision: 0, scenarioRevision: 0, xml, scenario: prepared.scenario as unknown as Record<string, unknown> } };
  }));
  const doc: ProjectDocument = { version: 1, id: 'own', name: 'Proyecto con tildes á', model: { id: ir.id, name: 'model.bpmn', xml, revision: 0 }, scenarios, scenarioRevisions: {}, runs };
  const reopened = readProject(JSON.parse(JSON.stringify(doc)) as unknown);
  expect(reopened).toEqual(doc);
  const corrupt = structuredClone(doc);
  (corrupt.runs[0]!.inputs as { scenario: Record<string, unknown> }).scenario = {};
  expect(() => readProject(corrupt)).toThrow('entradas');
  expect(compare(reopened.runs.map((r) => r.result)).rows.length).toBeGreaterThan(0);
  const again = await prepareSimulation(reopened.model.xml, 'as-is.scenario.json', reopened.scenarios);
  expect(simulate(again.ir, again.scenario)).toEqual(runs[0]!.result);
});
it('nuevo diagrama (#409) es un proceso vacío con id único y sin avisos de importar', async () => {
  const a = (await parseBpmn(newModelXml())).ir, b = (await parseBpmn(newModelXml())).ir;
  expect(a.id).not.toBe(b.id); expect(Object.keys(a.nodes)).toHaveLength(0); expect(Object.keys(a.flows)).toHaveLength(0);
  expect(a.source.warnings).toEqual([]);
});
it('la plantilla sembrada (fixture de pruebas) usa ids únicos y tres nodos conectados', async () => {
  const a = (await parseBpmn(seedModelXml())).ir, b = (await parseBpmn(seedModelXml())).ir;
  expect(a.id).not.toBe(b.id); expect(Object.keys(a.nodes)).toHaveLength(3); expect(Object.keys(a.flows)).toHaveLength(2);
});
it('solo invalida el escenario editado y sus descendientes', () => {
  const scenarios = { base: {}, child: { extends: 'base' }, grandchild: { extends: 'child' }, other: {} };
  expect(nextScenarioRevisions(['child'], scenarios, {})).toEqual({ child: 1, grandchild: 1 });
  expect(nextScenarioRevisions(['base'], scenarios, {})).toEqual({ base: 1, child: 1, grandchild: 1 });
});
it('rechaza documentos de versión desconocida y corridas corruptas', () => {
  expect(() => readProject({ version: 99 })).toThrow();
});

it('#814: the two new engine codes are worded from the catalogs, in English and in Spanish', () => {
  const texto = (code: 'LILA-ARCHIVE-LIMIT' | 'LILA-NAME-CLASH'): string => {
    try {
      localizado(new ProjectFormatError(code, 'engine text'));
    } catch (error) {
      return (error as Error).message;
    }
    return 'not thrown';
  };
  try {
    setLocale('en');
    expect(texto('LILA-ARCHIVE-LIMIT')).toBe(en.proyecto.errorLimiteArchivo);
    expect(texto('LILA-NAME-CLASH')).toBe(en.proyecto.errorNombreDuplicado);
    expect(en.proyecto.errorLimiteArchivo).toBe('This project would be too large for a .lila file (2 GiB and 65,535 entries at most); nothing was written. Saving it as a folder has no such limit.');
    setLocale('es');
    expect(texto('LILA-ARCHIVE-LIMIT')).toBe(es.proyecto.errorLimiteArchivo);
    expect(texto('LILA-NAME-CLASH')).toBe(es.proyecto.errorNombreDuplicado);
  } finally {
    setLocale('es');
  }
});
it('#814: a Save whose archive would reach 65,535 entries shows the catalog text, not the engine\'s', () => {
  const doc = { version: 1 as const, id: 'grande', name: 'Grande', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  // 65,533 kept entries and the two of the document: 65,535 in all, readable, but not writable again.
  const entries = unzipSync(encodeLila(doc));
  const one = new Uint8Array([1]);
  for (let i = 0; i < 65_533; i++) entries[`attachments/${i.toString(16).padStart(64, '0')}.pdf`] = one;
  const leido = readLila(zipSync(entries));
  expect(() => encodeProject(leido)).toThrow(es.proyecto.errorLimiteArchivo);
}, 60_000);

it('#818: a reload\'s read of the kept entries fills memory when it resolves, unless the project was read again first', async () => {
  const kept = { entries: { 'notes.md': new Uint8Array([1]) }, objects: {}, slugs: [] };
  const falta = { entries: ['maps/m.json'], objects: 1 };
  type Carga = { preserved: typeof kept | null; faltan: typeof falta };
  let soltar!: (valor: Carga) => void;
  cargarConservadas('recargado', new Promise<Carga>((resolve) => { soltar = resolve; }));
  let listas = false;
  const espera = conservadasListas('recargado').then((faltan) => { listas = true; return faltan; });
  await Promise.resolve();
  expect(listas).toBe(false);
  soltar({ preserved: kept, faltan: falta });
  // What could not be brought back is what #819 lists.
  expect(await espera).toEqual(falta);
  expect(conservadasDe('recargado')).toBe(kept);
  await expect(conservadasListas('nunca-cargado')).resolves.toEqual({ entries: [], objects: 0 });

  // The file itself, read while the store had not answered, wins over what the store held.
  const doc = { version: 1 as const, id: 'leido', name: 'L', model: { id: 'P', name: 'model.bpmn', xml: '<definitions/>', revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  let viejo!: (valor: Carga) => void;
  const tarde = new Promise<Carga>((resolve) => { viejo = resolve; });
  cargarConservadas('leido', tarde);
  const pendiente = conservadasListas('leido');
  readLila(encodeLila(doc));
  viejo({ preserved: kept, faltan: falta });
  expect(await pendiente).toEqual({ entries: [], objects: 0 });
  expect(conservadasDe('leido')).toBeUndefined();
  await expect(conservadasListas('leido')).resolves.toEqual({ entries: [], objects: 0 });
  expect(encodeProject(doc)).toEqual(encodeLila(doc));
});

it('maps (RM-02, #775): open and save keep both map entries byte for byte, also without a catalog', () => {
  for (const variant of [undefined, 'nocatalog'] as const) {
    const before = unzipSync(hotelWithMaps(variant));
    const after = unzipSync(encodeProject(readLila(hotelWithMaps(variant))));
    expect(after[HOTEL_MAP_ENTRY], variant).toEqual(before[HOTEL_MAP_ENTRY]);
    expect(after[BACK_OFFICE_MAP_ENTRY], variant).toEqual(before[BACK_OFFICE_MAP_ENTRY]);
    expect(new TextDecoder().decode(after[BACK_OFFICE_MAP_ENTRY]), variant).toBe(BACK_OFFICE_MAP);
  }
});

it('measurementsToken (#959): a file replaced by another object changes it, the same object put back restores it; no measurements, no token', () => {
  const file = (id: string) => ({ formatVersion: 1 as const, type: 'kpi-observation' as const, id, measurements: [] });
  const [a, b] = [file('constructor'), file('kpi-b')];
  const before = measurementsToken({ measurements: [a, b] });
  expect(measurementsToken({ measurements: [{ ...a }, b] })).not.toBe(before);
  expect(measurementsToken({ measurements: [b] })).not.toBe(before);
  expect(measurementsToken({ measurements: [a, b] })).toBe(before);
  expect(measurementsToken({})).toBe('');
});

it('mapsToken (#793): a map created, renamed, deleted or detached changes it; a reopen of the same file does not', () => {
  const doc = readLila(hotelWithMaps());
  const t0 = mapsToken(doc);
  expect(mapsToken(readLila(hotelWithMaps()))).toBe(t0);
  expect(mapsToken({})).toBe(mapsToken({ maps: [] }));
  const creado = createMap(doc, { name: 'Overview' }).document;
  const hotel = doc.maps!.find((m) => m.name === 'Hotel')!;
  const renombrado = updateMap(doc, { ...hotel, name: 'Hotel 2027' }, hotel.revision).document;
  const borrado = deleteMap(doc, hotel.id).document;
  const separado = detachProcess(doc, 'process-h3chk0ut6d7e').document;
  for (const cambiado of [creado, renombrado, borrado, separado]) expect(mapsToken(cambiado)).not.toBe(t0);
  // Saved and read back, a created map reads the same token: the reopened document is not changed.
  expect(mapsToken(encodeAndRead(creado))).toBe(mapsToken(creado));
});
const encodeAndRead = (doc: ProjectDocument): ProjectDocument => readLila(encodeProject(doc));

it('a damaged entry is refused with the way to rescue the other files, in both languages (#951)', () => {
  const refused = new ProjectFormatError('LILA-ARCHIVE-DAMAGED', 'damaged', undefined, 'notes.md');
  setLocale('en');
  expect(() => localizado(refused)).toThrow(/"notes\.md".*unzip a copy.*in the desktop app.*"processes"/);
  setLocale('es');
  expect(() => localizado(refused)).toThrow(/"notes\.md".*descomprime una copia.*en la app de escritorio.*"processes"/);
});

it('#1361: a scenario that is not UTF-8 is reported, and a save of the file keeps its bytes', () => {
  const doc: ProjectDocument = { version: 1, id: 'latin', name: 'Latin', model: { id: 'm', name: 'model.bpmn', xml: seedModelXml(), revision: 0 }, scenarios: { 'as-is.scenario.json': { version: 1 } }, scenarioRevisions: {}, runs: [] };
  const bytes = Uint8Array.from(Buffer.from('{"version":1,"name":"Caf\u00e9"}', 'latin1'));
  const leido = readLila(zipSync({ ...unzipSync(encodeLila(doc)), 'as-is.scenario.json': bytes }));
  expect(leido.problems).toEqual([expect.objectContaining({ file: 'as-is.scenario.json', encoding: { kind: 'replaced', readAs: 'UTF-8' } })]);
  expect(unzipSync(encodeProject({ ...leido, name: 'Other' }))['as-is.scenario.json']).toEqual(bytes);
});

it('#1233: a card created, changed or removed moves the change mark; the same cards do not', () => {
  const card = { id: 'constructor', name: '1.0' } as unknown as NonNullable<ProjectDocument['versions']>[number];
  const uno = versionsToken({ versions: [card] });
  expect(versionsToken({})).toBe('');
  expect(uno).not.toBe('');
  expect(versionsToken({ versions: [card] })).toBe(uno);
  expect(versionsToken({ versions: [{ ...card, name: '1.1' }] })).not.toBe(uno);
  expect(versionsToken({ versions: [] })).not.toBe(uno);
});

it('#1233: a save without versions leaves what memory keeps as it was', () => {
  const doc: ProjectDocument = { version: 1, id: 'sin-versiones', name: 'x', model: { id: 'm', name: 'model.bpmn', xml: seedModelXml(), revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [] };
  readLila(zipSync({ ...unzipSync(encodeLila(doc)), 'notes.md': new Uint8Array([1]) }));
  const antes = conservadasDe(doc.id);
  conservarEscrito(doc, encodeProject(doc));
  expect(antes).toBeDefined();
  expect(conservadasDe(doc.id)).toBe(antes);
});

it('the quality token moves with any record or the switch, and comes back with the very objects (#1300)', () => {
  const hotel = qualityHotel();
  const token = qualityToken(hotel);
  expect(qualityToken({})).toBe('');
  // The same objects in another list, as an undo leaves them.
  expect(qualityToken({ ...hotel, qualityRecords: [...hotel.qualityRecords!] })).toBe(token);
  const renamed = updateQualityRecord(hotel, { type: 'quality-finding', id: FINDING }, { name: 'Another' }, { today: '2027-01-05' }).document;
  expect(qualityToken(renamed)).not.toBe(token);
  expect(qualityToken(setQualityEnabled(hotel, false))).not.toBe(token);
  // Off and on again writes what was there: saved.
  expect(qualityToken(setQualityEnabled(setQualityEnabled(hotel, false), true))).toBe(token);
  expect(qualityToken({ ...hotel, qualityRecords: hotel.qualityRecords!.slice(1) })).not.toBe(token);
  const { quality: _quality, qualityRecords: _records, ...without } = hotel;
  expect(qualityToken(without as ProjectDocument)).toBe('');
});
