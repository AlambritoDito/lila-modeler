/**
 * #810: the value builder of the `Elements` cells and its equivalence with the engine. Each edit is
 * written with the Properties panel's writers (`escribirEdicion` → `escribirNombre`,
 * `escribirDocumentacion`, `reemplazarExtensiones`) on bpmn-moddle — what bpmn-js holds under its
 * `modeling`, as `propiedades.test.ts` does — and the result read back must equal what
 * `annotateElements` (#804) writes from the same XML and the same edit.
 */
import { BpmnModdle, type ModdleElement } from 'bpmn-moddle';
import { describe, expect, it } from 'vitest';
import { annotateElement, annotateElements, readAnnotations, withRaciLetter, type ElementEdit } from '@lila-modeler/engine/bpmn';
import lila from '../../../packages/engine/src/bpmn/lila.moddle.json' with { type: 'json' };
import { CHECK_IN_XML, GHOST_DOC, GHOST_ROLE, hotelTables, KEY_ENCODER, PMS, REG_CARD, TABLES_CATALOG } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { celdaElemento, edicionDeCelda, escribirEdicion, leerElemento } from './tablaElementos';
import { reemplazarExtensiones, type ElementoLienzo, type ElementoModdle, type Escritor } from './PropertiesPanel';

const RECEPTIONIST = 'role-h5rc9p4t1n6s';
const AUDITOR = 'role-h8ad7t0r3x5q';
const SUPERVISOR = 'role-h6sh3f8t2s7v';
const BILLING_XML = hotelTables().processes!.find((p) => p.slug === 'billing')!.model.xml;

function* recorrer(el: ModdleElement): Generator<ModdleElement> {
  if (typeof el.id === 'string') yield el;
  for (const hijo of [...(el.rootElements ?? []), ...(el.flowElements ?? []), ...(el.participants ?? []), ...(el.artifacts ?? [])]) yield* recorrer(hijo);
}

/** A canvas without bpmn-js: what `modeling` writes on the moddle, counting the calls. */
async function lienzo(xml: string) {
  const moddle = BpmnModdle({ lila });
  const { rootElement } = await moddle.fromXML(xml);
  const llamadas = { n: 0 };
  const escritor: Escritor = {
    modeling: {
      updateProperties: (el, props) => { llamadas.n += 1; Object.assign(el.businessObject, props); },
      updateModdleProperties: (_el, objeto, props) => { llamadas.n += 1; Object.assign(objeto, props); },
    },
    bpmnFactory: { create: (tipo, atributos) => moddle.create(tipo, atributos) as ElementoModdle },
  };
  return {
    escritor,
    llamadas,
    elemento: (id: string): ElementoLienzo => {
      for (const el of recorrer(rootElement)) if (el.id === id) return { id, type: el.$type as string, businessObject: el as ElementoModdle };
      throw new Error(`no element ${id}`);
    },
    exportar: async () => (await moddle.toXML(rootElement, { format: true })).xml,
  };
}

async function nombres(xml: string): Promise<Map<string, string>> {
  const { rootElement } = await BpmnModdle({ lila }).fromXML(xml);
  return new Map([...recorrer(rootElement)].map((el) => [el.id as string, typeof el.name === 'string' ? el.name : '']));
}

/** Writes the cell through the panel's writers and through the engine; both must read back the same. */
async function equivalente(xml: string, id: string, key: string, texto: string, catalogo = TABLES_CATALOG) {
  const c = await lienzo(xml);
  const el = c.elemento(id);
  const hecha = edicionDeCelda(leerElemento(el), celdaElemento(key)!, texto, catalogo);
  if ('rechazo' in hecha) throw new Error(JSON.stringify(hecha.rechazo));
  escribirEdicion(c.escritor, el, hecha.edit);
  const propia = await c.exportar();
  const motor = await annotateElements(xml, [{ elementId: id, ...hecha.edit }]);
  expect(motor.refusals).toEqual([]);
  expect(await readAnnotations(propia)).toEqual(await readAnnotations(motor.xml));
  expect(await nombres(propia)).toEqual(await nombres(motor.xml));
  return { propia, edit: hecha.edit, llamadas: c.llamadas.n };
}

describe('celdaElemento', () => {
  it('names the written columns and leaves the rest', () => {
    expect(celdaElemento('name')).toEqual({ campo: 'name' });
    expect(celdaElemento('documentation')).toEqual({ campo: 'documentation' });
    expect(celdaElemento('I.name')).toEqual({ campo: 'raci', letra: 'I', nombres: true });
    expect(celdaElemento('C')).toEqual({ campo: 'raci', letra: 'C', nombres: false });
    expect(celdaElemento('systemRef.name')).toEqual({ campo: 'ref', tipo: 'systemRef', nombres: true });
    expect(celdaElemento('output')).toEqual({ campo: 'ref', tipo: 'output', nombres: false });
    for (const key of ['id', 'type', 'lane', 'riskRef', 'riskRef.name', 'controlRef', 'kpiRef.name', 'calls', 'next', 'attributes', 'process']) expect(celdaElemento(key)).toBeNull();
  });
});

describe('edicionDeCelda', () => {
  const estado = async (xml: string, id: string) => leerElemento((await lienzo(xml)).elemento(id));

  it('builds the RACI list with withRaciLetter and the reference list whole', async () => {
    const greet = await estado(CHECK_IN_XML, 'Task_Greet');
    const i = edicionDeCelda(greet, celdaElemento('I.name')!, AUDITOR, TABLES_CATALOG);
    expect(i).toEqual({ edit: { responsibilities: withRaciLetter(greet.responsibilities, 'I', [AUDITOR]) }, cambia: true });
    const verify = await estado(CHECK_IN_XML, 'Task_Verify');
    expect(edicionDeCelda(verify, celdaElemento('systemRef')!, `${PMS}; ${KEY_ENCODER}`, TABLES_CATALOG))
      .toEqual({ edit: { refs: { systemRef: [PMS, KEY_ENCODER] } }, cambia: true });
    // A JSON array of ids, as `formatIdListCell` writes an id outside the grammar.
    expect(edicionDeCelda(verify, celdaElemento('systemRef.name')!, JSON.stringify([PMS, KEY_ENCODER]), TABLES_CATALOG))
      .toEqual({ edit: { refs: { systemRef: [PMS, KEY_ENCODER] } }, cambia: true });
  });

  it('says when nothing changes', async () => {
    const greet = await estado(CHECK_IN_XML, 'Task_Greet');
    expect(edicionDeCelda(greet, celdaElemento('documentation')!, 'Welcome the guest and ask for the booking reference.', TABLES_CATALOG)).toMatchObject({ cambia: false });
    expect(edicionDeCelda(greet, celdaElemento('R.name')!, RECEPTIONIST, TABLES_CATALOG)).toMatchObject({ cambia: false });
    expect(edicionDeCelda(greet, celdaElemento('name')!, 'Greet guest', TABLES_CATALOG)).toMatchObject({ cambia: false });
    expect(edicionDeCelda(greet, celdaElemento('C')!, '', TABLES_CATALOG)).toMatchObject({ cambia: false });
  });

  it('refuses an added id no object of the type has, a repeated id and a broken list', async () => {
    const greet = await estado(CHECK_IN_XML, 'Task_Greet');
    expect(edicionDeCelda(greet, celdaElemento('C')!, GHOST_ROLE, TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'sin-referencia', id: GHOST_ROLE, tipo: 'role' } });
    expect(edicionDeCelda(greet, celdaElemento('C')!, PMS, TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'sin-referencia', id: PMS, tipo: 'role', encontrado: 'system' } });
    expect(edicionDeCelda(greet, celdaElemento('R')!, `${RECEPTIONIST}; ${RECEPTIONIST}`, TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'repetida', id: RECEPTIONIST, tipo: 'role' } });
    expect(edicionDeCelda(greet, celdaElemento('R')!, '["x", ""]', TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'invalida' } });
    expect(edicionDeCelda(greet, celdaElemento('R')!, `[" ${RECEPTIONIST}", "${RECEPTIONIST} "]`, TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'repetida', id: RECEPTIONIST, tipo: 'role' } });
  });

  it('keeps an id the cell already holds, unchecked, and checks nothing without a catalog', async () => {
    const pago = await estado(CHECK_IN_XML, 'Task_Payment');
    expect(edicionDeCelda(pago, celdaElemento('documentRef.name')!, `${GHOST_DOC}; ${REG_CARD}`, TABLES_CATALOG))
      .toEqual({ edit: { refs: { documentRef: [GHOST_DOC, REG_CARD] } }, cambia: true });
    const greet = await estado(CHECK_IN_XML, 'Task_Greet');
    expect(edicionDeCelda(greet, celdaElemento('C')!, GHOST_ROLE, undefined)).toMatchObject({ cambia: true });
  });

  it('refuses a character XML cannot hold in any typed cell (QA of #804), and keeps tabs and line breaks', async () => {
    const greet = await estado(CHECK_IN_XML, 'Task_Greet');
    expect(edicionDeCelda(greet, celdaElemento('name')!, 'Greet\u0007guest', TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'control', codigo: 'U+0007' } });
    expect(edicionDeCelda(greet, celdaElemento('documentation')!, 'a\u0001b', TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'control', codigo: 'U+0001' } });
    expect(edicionDeCelda(greet, celdaElemento('C')!, `${AUDITOR}\u001f`, undefined)).toEqual({ rechazo: { motivo: 'control', codigo: 'U+001F' } });
    expect(edicionDeCelda(greet, celdaElemento('documentation')!, 'a\tb\r\nc', TABLES_CATALOG)).toMatchObject({ cambia: true });
    expect(edicionDeCelda(greet, celdaElemento('name')!, 'x\ud800', TABLES_CATALOG)).toEqual({ rechazo: { motivo: 'control', codigo: 'U+D800' } });
  });
});

describe('equivalence with annotateElements (#804) for every written column', () => {
  it('name and documentation', async () => {
    await equivalente(CHECK_IN_XML, 'Task_Payment', 'name', 'Charge the stay');
    await equivalente(CHECK_IN_XML, 'Task_Payment', 'documentation', 'Card or cash.\nAsk for a receipt.');
    await equivalente(CHECK_IN_XML, 'Task_Greet', 'documentation', '');
    await equivalente(CHECK_IN_XML, 'Task_Greet', 'documentation', 'Say hello.');
  });

  it('each RACI letter, by the id cell and by the companion', async () => {
    const { propia } = await equivalente(CHECK_IN_XML, 'Task_Greet', 'I.name', AUDITOR);
    expect((await readAnnotations(propia)).Task_Greet).toEqual({
      documentation: 'Welcome the guest and ask for the booking reference.',
      responsibilities: [{ type: 'R', roleRef: RECEPTIONIST }, { type: 'I', roleRef: AUDITOR }],
    });
    await equivalente(CHECK_IN_XML, 'Task_Verify', 'R', `${AUDITOR}; ${RECEPTIONIST}`);
    await equivalente(CHECK_IN_XML, 'Task_Verify', 'A.name', '');
    await equivalente(CHECK_IN_XML, 'Task_Payment', 'C', SUPERVISOR);
    await equivalente(CHECK_IN_XML, 'Start_1', 'R.name', RECEPTIONIST);
  });

  it('systemRef, documentRef, input and output, replaced whole with the other kinds kept', async () => {
    const { propia } = await equivalente(CHECK_IN_XML, 'Task_Verify', 'systemRef.name', JSON.stringify([PMS, KEY_ENCODER]));
    expect((await readAnnotations(propia)).Task_Verify?.refs).toEqual({ systemRef: [PMS, KEY_ENCODER], input: [REG_CARD] });
    await equivalente(CHECK_IN_XML, 'Task_Payment', 'documentRef.name', `${GHOST_DOC}; ${REG_CARD}`);
    await equivalente(CHECK_IN_XML, 'Task_Payment', 'systemRef', '');
    await equivalente(CHECK_IN_XML, 'Task_Greet', 'input', REG_CARD);
    await equivalente(CHECK_IN_XML, 'Task_Verify', 'output', REG_CARD);
  });

  it('Billing: C keeps rol-legacy and adds Auditor', async () => {
    const { propia } = await equivalente(BILLING_XML, 'Task_Invoice', 'C.name', `rol-legacy; ${AUDITOR}`);
    expect((await readAnnotations(propia)).Task_Invoice?.responsibilities?.filter((r) => r.type === 'C').map((r) => r.roleRef)).toEqual(['rol-legacy', AUDITOR]);
  });

  it('a foreign RACI type (Owner) is kept in place through C.name', async () => {
    const xml = await annotateElement(CHECK_IN_XML, 'Task_Greet', { responsibilities: [{ type: 'Owner', roleRef: SUPERVISOR }, { type: 'R', roleRef: RECEPTIONIST }] });
    const { propia } = await equivalente(xml, 'Task_Greet', 'C.name', AUDITOR);
    expect((await readAnnotations(propia)).Task_Greet?.responsibilities).toEqual([
      { type: 'Owner', roleRef: SUPERVISOR }, { type: 'R', roleRef: RECEPTIONIST }, { type: 'C', roleRef: AUDITOR },
    ]);
  });

  it('a foreign extension next to lila:responsibility stays where it is', async () => {
    const xml = CHECK_IN_XML
      .replace('xmlns:lila=', 'xmlns:bizagi="http://www.bizagi.com/bpmn20" xmlns:lila=')
      .replace(`<bpmn:extensionElements><lila:responsibility type="R" roleRef="${RECEPTIONIST}" /></bpmn:extensionElements>`,
        `<bpmn:extensionElements><bizagi:BizagiExtensions><bizagi:BizagiProperty name="x" value="1" /></bizagi:BizagiExtensions><lila:responsibility type="R" roleRef="${RECEPTIONIST}" /><lila:input ref="${REG_CARD}" /></bpmn:extensionElements>`);
    const { propia } = await equivalente(xml, 'Task_Greet', 'R.name', `${RECEPTIONIST}; ${AUDITOR}`);
    const greet = propia.slice(propia.indexOf('id="Task_Greet"'), propia.indexOf('id="Task_Verify"'));
    const orden = [...greet.matchAll(/<(bizagi:BizagiExtensions|lila:responsibility|lila:input)\b/g)].map((m) => m[1]);
    expect(orden).toEqual(['bizagi:BizagiExtensions', 'lila:responsibility', 'lila:responsibility', 'lila:input']);
    expect(propia).toContain('<bizagi:BizagiProperty name="x" value="1"');
  });

  it('a set of edits in sequence equals annotateElements of the whole set', async () => {
    const edits: { id: string; key: string; texto: string }[] = [
      { id: 'Task_Greet', key: 'name', texto: 'Welcome guest' },
      { id: 'Task_Greet', key: 'I.name', texto: AUDITOR },
      { id: 'Task_Verify', key: 'systemRef', texto: `${PMS}; ${KEY_ENCODER}` },
      { id: 'Task_Verify', key: 'A', texto: '' },
      { id: 'Task_Payment', key: 'documentation', texto: 'Card only.' },
      { id: 'Task_Payment', key: 'output', texto: '' },
      { id: 'End_1', key: 'name', texto: '' },
    ];
    const c = await lienzo(CHECK_IN_XML);
    const motor: ElementEdit[] = [];
    for (const { id, key, texto } of edits) {
      const el = c.elemento(id);
      const hecha = edicionDeCelda(leerElemento(el), celdaElemento(key)!, texto, TABLES_CATALOG);
      if ('rechazo' in hecha) throw new Error(key);
      escribirEdicion(c.escritor, el, hecha.edit);
      motor.push({ elementId: id, ...hecha.edit });
    }
    const propia = await c.exportar();
    const esperado = await annotateElements(CHECK_IN_XML, motor);
    expect(await readAnnotations(propia)).toEqual(await readAnnotations(esperado.xml));
    expect(await nombres(propia)).toEqual(await nombres(esperado.xml));
  });

  it('one modeling call per written kind; none when the list is empty and there was nothing', async () => {
    const c = await lienzo(CHECK_IN_XML);
    reemplazarExtensiones(c.escritor, c.elemento('Task_Greet'), 'lila:Output', []);
    expect(c.llamadas.n).toBe(0);
    reemplazarExtensiones(c.escritor, c.elemento('Start_1'), 'lila:Output', [{ ref: ` ${REG_CARD} ` }]);
    expect(c.llamadas.n).toBe(1);
    expect((await readAnnotations(await c.exportar())).Start_1?.refs).toEqual({ output: [REG_CARD] });
  });
});
