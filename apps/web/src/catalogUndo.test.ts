/**
 * «Undo last catalog change» (#93, `catalogUndo.ts`) over the real catalog operations of #672: one
 * level, by snapshot; it restores the catalog and the BPMN the change rewrote, and never the
 * version 3 upgrade.
 */
import {
  adoptReference,
  createCatalogObject,
  createQualityRecord,
  createVersion,
  deleteCatalogObject,
  deleteQualityRecord,
  setQualityEnabled,
  updateQualityRecord,
  formatVersionOf,
  processesOf,
  updateCatalogObject,
  withMaps,
  type MapDocument,
  withMeasurements,
  withProcesses,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { describe, expect, it } from 'vitest';
import { rewrittenProcesses } from './catalogDelete';
import { editedMapsSince, editedSince, measurementUndo, nextCatalogUndo, qualityEditedSince, qualityUndo, recordCatalogChange, sinProcesosReemplazados, undoCatalogChange, undoRefusal, withoutUndoRefusal } from './catalogUndo';
import { marcarBorradorDeMapa } from './edicionEnCurso';
import { en } from './strings.en';
import { es } from './strings.es';
import { qualityToken } from './project';
import { AUDIT_DONE, FINDING, FINDING_KEYS, qualityHotel } from '../../../packages/engine/test/project/fixtures/quality-hotel.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';

const xml = (rol: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D" targetNamespace="urn:t">
  <bpmn:process id="P"><bpmn:task id="T"><bpmn:extensionElements><lila:responsibility type="R" roleRef="${rol}" /></bpmn:extensionElements></bpmn:task></bpmn:process>
</bpmn:definitions>`;
const proceso = (slug: string, rol: string) => ({
  slug, name: slug, model: { id: 'P', name: 'model.bpmn', xml: xml(rol), revision: 2 }, scenarios: {}, scenarioRevisions: {}, runs: [],
});
const V2: ProjectDocument = withProcesses({ ...proceso('a', 'cajero'), version: 1, id: 'p', name: 'Front office' }, [proceso('a', 'cajero'), proceso('b', 'cajero')]);

describe('catalog undo', () => {
  it('after a create, removes the object, leaves the document version 3', () => {
    const resultado = createCatalogObject(V2, { type: 'role', name: 'Temp' });
    const entrada = recordCatalogChange(V2, resultado);
    expect(entrada).not.toBeNull();
    const deshecho = undoCatalogChange(resultado.document, entrada!);
    expect(deshecho.catalog).toEqual([]);
    expect(deshecho.formatVersion).toBe(3);
    expect(formatVersionOf(deshecho)).toBe(3);
    // The processes keep the ids the upgrade gave them.
    expect(processesOf(deshecho).map((p) => p.id)).toEqual(processesOf(resultado.document).map((p) => p.id));
  });

  it('#1233: undoing after a version was created keeps the version and its texts', async () => {
    const resultado = createCatalogObject(V2, { type: 'role', name: 'Temp' });
    const entrada = recordCatalogChange(V2, resultado)!;
    const proceso = processesOf(resultado.document)[0]!;
    const conVersion = await createVersion(resultado.document, async () => null, proceso.id!, { name: '1.0', createdAt: '2026-12-10T10:00:00.000Z' });
    const deshecho = undoCatalogChange(conVersion.document, entrada);
    expect(deshecho.catalog).toEqual([]);
    expect(deshecho.versions).toEqual(conVersion.document.versions);
    expect(deshecho.versionContents).toEqual(conVersion.document.versionContents);
  });

  it('#1233: an entry that rewrote a process whose draft was replaced is dropped; another one stays', () => {
    const resultado = createCatalogObject(V2, { type: 'role', name: 'Temp' });
    const entrada = { ...recordCatalogChange(V2, resultado)! };
    const conProceso = { ...entrada, change: { ...entrada.change, processes: [{ slug: 'b' }] as unknown as typeof entrada.change.processes } };
    expect(sinProcesosReemplazados(conProceso, new Set(['b']))).toBeNull();
    expect(sinProcesosReemplazados(conProceso, new Set(['a']))).toBe(conProceso);
    expect(sinProcesosReemplazados(entrada, new Set(['a']))).toBe(entrada);
    expect(sinProcesosReemplazados(null, new Set(['a']))).toBeNull();
  });

  it('restores the catalog as it was, other objects included', () => {
    const uno = createCatalogObject(V2, { type: 'role', name: 'Receptionist' }).document;
    const dos = createCatalogObject(uno, { type: 'role', name: 'Temp' });
    const deshecho = undoCatalogChange(dos.document, recordCatalogChange(uno, dos)!);
    expect(deshecho.catalog).toEqual(uno.catalog);
  });

  it('an update that changed nothing leaves nothing to undo', () => {
    const uno = createCatalogObject(V2, { type: 'role', name: 'Receptionist' });
    const igual = updateCatalogObject(uno.document, { id: uno.object.id, baseRevision: 1, name: 'Receptionist' });
    expect(recordCatalogChange(uno.document, igual)).toBeNull();
  });

  it('#809: a change that changed nothing keeps the entry before it; one that changed something replaces it', () => {
    const uno = createCatalogObject(V2, { type: 'role', name: 'Receptionist' });
    const previa = recordCatalogChange(V2, uno)!;
    const igual = updateCatalogObject(uno.document, { id: uno.object.id, baseRevision: 1, name: ' Receptionist ' });
    expect(igual.changed).toBe(false);
    expect(nextCatalogUndo(previa, uno.document, igual)).toBe(previa);
    expect(nextCatalogUndo(null, uno.document, igual)).toBeNull();
    const otro = updateCatalogObject(uno.document, { id: uno.object.id, baseRevision: 1, name: 'Front desk agent' });
    expect(nextCatalogUndo(previa, uno.document, otro)).toEqual({ before: uno.document, change: otro.change });
  });

  it('after an adopt that rewrote no BPMN, the XML is as it was and only the object goes', async () => {
    const adoptado = await adoptReference(V2, { type: 'role', ref: 'cajero' });
    expect(adoptado.change.processes).toEqual([]);
    expect(processesOf(adoptado.document).map((p) => p.model.xml)).toEqual(processesOf(V2).map((p) => p.model.xml));
    const deshecho = undoCatalogChange(adoptado.document, recordCatalogChange(V2, adoptado)!);
    expect(deshecho.catalog).toEqual([]);
    expect(processesOf(deshecho).map((p) => p.model)).toEqual(processesOf(adoptado.document).map((p) => p.model));
  });

  it('puts back the BPMN of the processes a change rewrote (delete with replace, #675), the model one revision up', async () => {
    const uno = createCatalogObject(V2, { type: 'role', name: 'Receptionist' }).document;
    const conCajero = (await adoptReference(uno, { type: 'role', ref: 'cajero' })).document;
    const recep = conCajero.catalog!.find((o) => o.name === 'Receptionist')!;
    const borrado = await deleteCatalogObject(conCajero, { id: 'cajero', replaceWith: recep.id });
    expect(borrado.change.processes.map((p) => p.slug)).toEqual(['a', 'b']);
    const deshecho = undoCatalogChange(borrado.document, recordCatalogChange(conCajero, borrado)!);
    expect(deshecho.catalog).toEqual(conCajero.catalog);
    expect(processesOf(deshecho).map((p) => p.model.xml)).toEqual(processesOf(conCajero).map((p) => p.model.xml));
    expect(processesOf(deshecho).map((p) => p.model.revision)).toEqual(processesOf(borrado.document).map((p) => p.model.revision + 1));
    expect(processesOf(deshecho).map((p) => p.id)).toEqual(processesOf(borrado.document).map((p) => p.id));
  });

  it('after «remove references» restores the responsibilities of every process, and leaves alone a process the change did not rewrite (#675)', async () => {
    const tres = withProcesses(V2, [proceso('a', 'cajero'), proceso('b', 'cajero'), proceso('c', 'otro')]);
    const conCajero = (await adoptReference(tres, { type: 'role', ref: 'cajero' })).document;
    const borrado = await deleteCatalogObject(conCajero, { id: 'cajero', removeReferences: true });
    expect(borrado.change.processes.map((p) => p.slug)).toEqual(['a', 'b']);
    expect(processesOf(borrado.document).map((p) => p.model.xml.includes('lila:responsibility'))).toEqual([false, false, true]);
    // «c» is edited after the delete: the undo does not touch it.
    const editado = withProcesses(borrado.document, processesOf(borrado.document).map((p) => (p.slug === 'c' ? { ...p, model: { ...p.model, xml: xml('nuevo'), revision: 9 } } : p)));
    const deshecho = undoCatalogChange(editado, recordCatalogChange(conCajero, borrado)!);
    expect(deshecho.catalog).toEqual(conCajero.catalog);
    expect(processesOf(deshecho).map((p) => p.model.xml)).toEqual([xml('cajero'), xml('cajero'), xml('nuevo')]);
    expect(processesOf(deshecho).map((p) => p.model.revision)).toEqual([4, 4, 9]);
  });

  it('after an adopt that rewrote several processes (a value that is not an id) restores them all and removes the object (#675)', async () => {
    const pos = withProcesses(V2, [proceso('a', 'Head Cashier'), proceso('b', 'Head Cashier'), proceso('c', 'cajero')]);
    const adoptado = await adoptReference(pos, { type: 'role', ref: 'Head Cashier' });
    expect(adoptado.object.id).not.toBe('Head Cashier');
    expect(adoptado.change.processes.map((p) => p.slug)).toEqual(['a', 'b']);
    expect(adoptado.change.wouldUpgrade).toBe(true);
    const deshecho = undoCatalogChange(adoptado.document, recordCatalogChange(pos, adoptado)!);
    expect(deshecho.catalog).toEqual([]);
    expect(formatVersionOf(deshecho)).toBe(3);
    expect(processesOf(deshecho).map((p) => p.model.xml)).toEqual(processesOf(pos).map((p) => p.model.xml));
    expect(processesOf(deshecho).map((p) => p.model.revision)).toEqual([4, 4, 2]);
  });

  it('a KPI deleted with its measurements comes back with them; the list of another KPI edited since stays (#959)', async () => {
    const list = (id: string, value: number) => ({ formatVersion: 1 as const, type: 'kpi-observation' as const, id, measurements: [{ date: '2026-10-31', value, source: 'manual' as const }] });
    const uno = createCatalogObject(V2, { type: 'kpi', name: 'Time' });
    const dos = createCatalogObject(uno.document, { type: 'kpi', name: 'Cost' });
    const medido = withMeasurements(dos.document, [list(uno.object.id, 1), list(dos.object.id, 2)]);
    const borrado = await deleteCatalogObject(medido, { id: uno.object.id, type: 'kpi', deleteMeasurements: true });
    expect(borrado.document.measurements).toEqual([list(dos.object.id, 2)]);
    const editado = withMeasurements(borrado.document, [list(dos.object.id, 3)]);
    const deshecho = undoCatalogChange(editado, recordCatalogChange(medido, borrado)!);
    expect(deshecho.catalog).toEqual(medido.catalog);
    expect(deshecho.measurements).toHaveLength(2);
    // The very object of before: the change state of the app says nothing changed.
    expect(deshecho.measurements!.find((f) => f.id === uno.object.id)).toBe(medido.measurements!.find((f) => f.id === uno.object.id));
    expect(deshecho.measurements!.find((f) => f.id === dos.object.id)).toEqual(list(dos.object.id, 3));
  });

  it('a write of measurements goes back to the file it found, or to none; another KPI, the catalog and the processes stay (#970)', () => {
    const list = (id: string, value: number) => ({ formatVersion: 1 as const, type: 'kpi-observation' as const, id, measurements: [{ date: '2026-10-31', value, source: 'manual' as const }] });
    const uno = createCatalogObject(V2, { type: 'kpi', name: 'Time' }).document;
    const antes = withMeasurements(uno, [list('constructor', 1), list('kpi-b', 2)]);
    const drawn = (doc: typeof antes) => withProcesses(doc, processesOf(doc).map((p) => ({ ...p, model: { ...p.model, revision: 9 } })));
    const deshecho = undoCatalogChange(drawn(withMeasurements(uno, [list('constructor', 5), list('kpi-b', 3)])), measurementUndo(antes, 'constructor'));
    expect(deshecho.measurements).toEqual([list('constructor', 1), list('kpi-b', 3)]);
    expect(processesOf(deshecho).map((p) => p.model.revision)).toEqual(processesOf(antes).map(() => 9));
    expect(undoCatalogChange(withMeasurements(uno, [list('constructor', 5)]), measurementUndo(uno, 'constructor'))).not.toHaveProperty('measurements');
    // All deleted: the file comes back.
    expect(undoCatalogChange(uno, measurementUndo(antes, 'constructor')).measurements).toEqual([list('constructor', 1)]);
  });

  it('keeps, by slug, how to put the references back on a live canvas and the revision the change left each process at (#675)', async () => {
    const uno = createCatalogObject(V2, { type: 'role', name: 'Receptionist' }).document;
    const conCajero = (await adoptReference(uno, { type: 'role', ref: 'cajero' })).document;
    const recep = conCajero.catalog!.find((o) => o.name === 'Receptionist')!;
    const borrado = await deleteCatalogObject(conCajero, { id: 'cajero', replaceWith: recep.id });
    expect(recordCatalogChange(conCajero, borrado)).not.toHaveProperty('rewritten');
    const reescritos = await rewrittenProcesses(conCajero, borrado);
    const entrada = recordCatalogChange(conCajero, borrado, reescritos)!;
    expect([...entrada.rewritten!]).toEqual([
      ['a', { revert: new Map([['T', [{ relation: 'responsibility:R', id: 'cajero' }]]]), revision: 3 }],
      ['b', { revert: new Map([['T', [{ relation: 'responsibility:R', id: 'cajero' }]]]), revision: 3 }],
    ]);
    expect(recordCatalogChange(conCajero, { changed: false, change: borrado.change, document: borrado.document }, reescritos)).toBeNull();

    // Nothing edited since: nothing stands in the way of the undo.
    expect(editedSince(borrado.document, entrada)).toEqual([]);
    // «b» was edited after the change (its revision moved on): undoing by snapshot would drop that.
    const editado = withProcesses(borrado.document, processesOf(borrado.document).map((p) => (p.slug === 'b' ? { ...p, model: { ...p.model, revision: 4 } } : p)));
    expect(editedSince(editado, entrada).map((p) => p.slug)).toEqual(['b']);
    // Unless it is the one on the canvas, which is put back in place.
    expect(editedSince(editado, entrada, 'b')).toEqual([]);
  });
});

describe('undo of a change of quality records (#1300, RM-10 § 4.4)', () => {
  const today = '2027-01-05';
  const HOTEL = qualityHotel();
  const finding = (id: string) => ({ type: 'quality-finding' as const, id });
  const create = (doc: ProjectDocument, name: string) => createQualityRecord(doc, 'quality-finding', { name, kind: 'observation' }, { today });
  const changes: Record<string, (doc: ProjectDocument) => ProjectDocument> = {
    create: (doc) => create(doc, 'New').document,
    update: (doc) => updateQualityRecord(doc, finding(FINDING_KEYS), { name: 'Renamed' }, { today }).document,
    'delete of `constructor`': (doc) => deleteQualityRecord(doc, finding(FINDING_KEYS)).document,
    'delete with removeReferences of an audit': (doc) => deleteQualityRecord(doc, { type: 'quality-audit', id: AUDIT_DONE }, { removeReferences: true }).document,
    'delete with removeReferences of a finding': (doc) => deleteQualityRecord(doc, finding(FINDING), { removeReferences: true }).document,
    'switch off': (doc) => setQualityEnabled(doc, false),
  };

  it.each(Object.entries(changes))('after a %s restores exactly what there was, token included', (_name, change) => {
    const after = change(HOTEL);
    const undone = undoCatalogChange(after, qualityUndo(HOTEL, after)!);
    expect(undone).toStrictEqual(HOTEL);
    expect(undone.qualityRecords!.every((r, i) => r === HOTEL.qualityRecords![i])).toBe(true);
    expect(qualityToken(undone)).toBe(qualityToken(HOTEL));
  });

  it('keeps the catalog, the processes and the records written after it', () => {
    const after = changes.update!(HOTEL);
    const entry = qualityUndo(HOTEL, after)!;
    const later = createCatalogObject(create(after, 'Later').document, { type: 'role', name: 'Valet' }).document;
    const drawn = withProcesses(later, processesOf(later).map((p) => ({ ...p, model: { ...p.model, revision: 9 } })));
    expect(qualityEditedSince(drawn, entry)).toEqual([]);
    const undone = undoCatalogChange(drawn, entry);
    expect(undone.catalog).toBe(drawn.catalog);
    expect(processesOf(undone).map((p) => p.model.revision)).toEqual(processesOf(drawn).map(() => 9));
    expect(undone.qualityRecords!.map((r) => r.name).sort()).toEqual([...HOTEL.qualityRecords!.map((r) => r.name), 'Later'].sort());
  });

  it('refuses, changing nothing, when one of its records or the switch was written again', () => {
    const cases: [ProjectDocument, ProjectDocument, string][] = [
      [changes.update!(HOTEL), updateQualityRecord(changes.update!(HOTEL), finding(FINDING_KEYS), { name: 'Again' }, { today }).document, 'Again'],
      [changes.create!(HOTEL), (() => { const d = changes.create!(HOTEL); return deleteQualityRecord(d, finding(d.qualityRecords!.find((r) => r.name === 'New')!.id)).document; })(), 'New'],
      [changes['switch off']!(HOTEL), setQualityEnabled(changes['switch off']!(HOTEL), true), 'records/quality.json'],
    ];
    for (const [after, edited, name] of cases) {
      const entry = qualityUndo(HOTEL, after)!;
      expect(qualityEditedSince(edited, entry)).toEqual([name]);
      expect(undoCatalogChange(edited, entry)).toBe(edited);
    }
  });

  it('a change that touched no record and no switch is no entry', () => {
    expect(qualityUndo(HOTEL, HOTEL)).toBeNull();
    expect(qualityUndo(HOTEL, setQualityEnabled(HOTEL, true))).toBeNull();
  });

  it('after the switch of a version 2 project takes the switch away and leaves it version 3', () => {
    const on = setQualityEnabled(V2, true);
    const undone = undoCatalogChange(on, qualityUndo(V2, on)!);
    expect(undone).not.toHaveProperty('quality');
    expect(undone).not.toHaveProperty('qualityRecords');
    expect(undone.formatVersion).toBe(3);
    expect(processesOf(undone)).toEqual(processesOf(on));
  });

  it('after the first record of a repository leaves no record list', () => {
    const on = setQualityEnabled(V2, true);
    const one = create(on, 'First').document;
    expect(undoCatalogChange(one, qualityUndo(on, one)!)).toStrictEqual(on);
  });

  it('the undo of a catalog change keeps the records created after it, a version 3 upgrade included', () => {
    const role = createCatalogObject(V2, { type: 'role', name: 'Temp' });
    const later = create(setQualityEnabled(role.document, true), 'Later').document;
    const undone = undoCatalogChange(later, recordCatalogChange(V2, role)!);
    expect(undone.catalog).toEqual([]);
    expect(undone.formatVersion).toBe(3);
    expect(undone.quality).toBe(later.quality);
    expect(undone.qualityRecords).toBe(later.qualityRecords);
  });
});

describe('#1164: maps (RM-07 § 10.4)', () => {
  const HOTEL = mapKindsHotel();
  const mapa = (doc: ProjectDocument, id = APPLICATIONS_MAP_ID): MapDocument => doc.maps!.find((m) => m.id === id)!;
  const nodo = (doc: ProjectDocument) => mapa(doc).nodes.find((n) => !('faulty' in n) && n.id === 'node-pay000000001');
  const conMapa = (doc: ProjectDocument, id: string, cambio: (m: MapDocument) => MapDocument): ProjectDocument =>
    withMaps(doc, doc.maps!.map((m) => (m.id === id ? cambio(m) : m)));
  const movido = (m: MapDocument): MapDocument => ({ ...m, nodes: m.nodes.map((n, i) => (i === 0 ? { ...n, x: 999 } : n)) });
  const borrar = async (como: { removeReferences: true } | { replaceWith: string } = { removeReferences: true }) => {
    const borrado = await deleteCatalogObject(HOTEL, { id: PAYMENT_GATEWAY, ...como });
    return { despues: borrado.document, entrada: recordCatalogChange(HOTEL, borrado)! };
  };

  it('puts back target and name, one revision up, and the dependency', async () => {
    const { despues, entrada } = await borrar();
    expect(nodo(despues)).toMatchObject({ name: 'Payment gateway' });
    expect(nodo(despues)).not.toHaveProperty('target');
    expect(editedMapsSince(despues, entrada)).toEqual([]);
    const deshecho = undoCatalogChange(despues, entrada);
    expect(mapa(deshecho).nodes).toEqual(mapa(HOTEL).nodes);
    expect(mapa(deshecho).revision).toBe(mapa(despues).revision + 1);
    expect(deshecho.catalog!.find((o) => o.id === PROPERTY_SYSTEM)).toMatchObject({ dependsOnRefs: [PAYMENT_GATEWAY] });
    // The map the change did not rewrite is the very object.
    expect(mapa(deshecho, DOCUMENTS_MAP_ID)).toBe(mapa(despues, DOCUMENTS_MAP_ID));
  });

  it('after «replace with», puts back the target', async () => {
    const { despues, entrada } = await borrar({ replaceWith: PROPERTY_SYSTEM });
    expect(nodo(despues)).toMatchObject({ target: { object: PROPERTY_SYSTEM } });
    expect(mapa(undoCatalogChange(despues, entrada)).nodes).toEqual(mapa(HOTEL).nodes);
  });

  it('a map edited since is named, and never written over; an edit to another map stays', async () => {
    const { despues, entrada } = await borrar();
    // The canvas keeps the revision until a save.
    const editado = conMapa(despues, APPLICATIONS_MAP_ID, movido);
    expect(editedMapsSince(editado, entrada).map((m) => m.name)).toEqual(['Applications']);
    expect(mapa(undoCatalogChange(editado, entrada))).toBe(mapa(editado));

    const otro = conMapa(despues, DOCUMENTS_MAP_ID, movido);
    expect(editedMapsSince(otro, entrada)).toEqual([]);
    const deshecho = undoCatalogChange(otro, entrada);
    expect(mapa(deshecho, DOCUMENTS_MAP_ID)).toBe(mapa(otro, DOCUMENTS_MAP_ID));
    expect(mapa(deshecho).nodes).toEqual(mapa(HOTEL).nodes);
  });

  it('a revision alone, as a save gives, is not an edit; a copy with the same content neither', async () => {
    const { despues, entrada } = await borrar();
    const guardado = conMapa(despues, APPLICATIONS_MAP_ID, (m) => ({ ...m, revision: m.revision + 1, nodes: [...m.nodes] }));
    expect(editedMapsSince(guardado, entrada)).toEqual([]);
    expect(mapa(undoCatalogChange(guardado, entrada)).revision).toBe(mapa(guardado).revision + 1);
  });

  it('a map deleted since stays deleted', async () => {
    const { despues, entrada } = await borrar();
    const sinEl = withMaps(despues, despues.maps!.filter((m) => m.id !== APPLICATIONS_MAP_ID));
    expect(undoCatalogChange(sinEl, entrada).maps!.map((m) => m.id)).toEqual([DOCUMENTS_MAP_ID]);
  });

  it('with text being typed on a map, no map is put back, so that it is not drawn over the text', async () => {
    const { despues, entrada } = await borrar();
    const campo = {};
    marcarBorradorDeMapa(campo, true);
    try {
      const deshecho = undoCatalogChange(despues, entrada);
      expect(mapa(deshecho)).toBe(mapa(despues));
      expect(deshecho.catalog!.map((o) => o.id)).toContain(PAYMENT_GATEWAY);
    } finally { marcarBorradorDeMapa(campo, false); }
    expect(mapa(undoCatalogChange(despues, entrada)).nodes).toEqual(mapa(HOTEL).nodes);
  });

  it('takes back the refusal it was shown with, and no other message', () => {
    const dicho = undoRefusal('refused');
    expect(withoutUndoRefusal(dicho)).toBeNull();
    expect(withoutUndoRefusal('the disk is full')).toBe('the disk is full');
    expect(withoutUndoRefusal(null)).toBeNull();
  });

  it('the refusal says one map or several, in both languages', () => {
    expect(en.catalogo.deshacerMapaEditado(['A'])).toMatch(/^The map A was /);
    expect(en.catalogo.deshacerMapaEditado(['A', 'B'])).toMatch(/^The maps A, B were /);
    expect(es.catalogo.deshacerMapaEditado(['A'])).toMatch(/^El mapa A se editó /);
    expect(es.catalogo.deshacerMapaEditado(['A', 'B'])).toMatch(/^Los mapas A, B se editaron /);
  });
});
