// @vitest-environment jsdom
/**
 * Positions, persons, risk scales, risks and controls in the tables view (#881): the nine type
 * tabs, the editors of the new cell kinds, the read-only cells, copy and paste back, the personal
 * data line and the export → import round trip. The harness is #809's (`TablesView.catalogo.test.tsx`).
 */
import {
  applyCatalogEdits, CATALOG_TABLE_TYPES, catalogTable, KPI_TOKENS, planCatalogImport, readCatalogSheets,
  type CatalogEdit, type CatalogEditsResult, type CatalogObject, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hotelTables } from '../../../packages/engine/test/project/fixtures/hotel-tables.js';
import { nextCatalogUndo, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { setLocale } from './i18n';
import { TablesView } from './TablesView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desmontar: Array<() => void> = [];
beforeEach(() => {
  setLocale('en');
  localStorage.clear();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); localStorage.clear(); });

const base = hotelTables();
const id = (type: string): string => base.catalog!.find((o) => o.type === type)!.id;
const ROLE = base.catalog!.find((o) => o.name === 'Auditor')!.id;
const CLERK = base.catalog!.find((o) => o.name === 'Billing clerk')!.id;
const EXTRA: CatalogObject[] = [
  { type: 'position', id: 'position-a', name: 'Front lead', revision: 1, unitRef: id('unit'), roleRefs: [ROLE], head: true },
  { type: 'position', id: 'position-d', name: 'Dangling', revision: 1, roleRefs: ['Night auditor; a', ' role-x '] },
  { type: 'position', id: 'position-r', name: 'Repeated', revision: 1, roleRefs: [ROLE, ROLE] },
  { type: 'position', id: 'position-ro', name: 'Read only', revision: 1, head: 'yes' as unknown as boolean },
  { type: 'person', id: 'person-a', name: 'Ana Rivera', revision: 1, positionRefs: ['position-a'] },
  { type: 'risk-scale', id: 'scale-a', name: 'Three', revision: 1, likelihoodLevels: ['Rare', 'Likely', 'Sure'], impactLevels: ['Low', 'Mid', 'High'], bands: [{ name: 'Low', from: 1 }, { name: 'High', from: 6 }] },
  { type: 'control', id: 'control-a', name: 'Daily check', revision: 1, ownerRef: ROLE, kind: 'detective', method: 'manual', frequency: 'daily', key: true, evidenceRefs: [id('document')] },
  { type: 'risk', id: 'risk-a', name: 'Theft', revision: 1, ownerRef: ROLE, controlRefs: ['control-a'], scaleRef: 'scale-a', inherentLikelihood: 3, inherentImpact: 2, assessedOn: '2026-11-30' },
  { type: 'kpi', id: 'kpi-a', name: 'Check-in time', revision: 1, ownerRef: ROLE, unit: 'min', target: 4, tolerance: 1, direction: 'lower', frequency: 'monthly', source: 'simulated', metric: 'process.cycleTime.mean', scenario: 'as-is.scenario.json' },
  { type: 'product', id: 'product-a', name: 'Hotel stay', revision: 1, ownerRef: ROLE, componentRefs: ['product-b', 'product-c'] },
  { type: 'product', id: 'product-b', name: 'Room night', revision: 1 },
  { type: 'product', id: 'product-c', name: 'Breakfast', revision: 1 },
  { type: 'data-entity', id: 'data-a', name: 'Booking', revision: 1, ownerRef: ROLE, dataFields: [{ name: 'Arrival', description: 'The "first" night' }, { name: '=Nights' }] },
  { type: 'data-entity', id: 'data-b', name: 'Guest', revision: 1, dataFields: [{ name: 'Address: street', unit: 'n' }], relatesTo: [{ ref: 'data-a', label: 'at: desk' }, { ref: 'data-a' }, { ref: 'data-b', n: 1 }] },
  { type: 'data-entity', id: 'data-c', name: 'Odd', revision: 1, dataFields: 'x' },
];
const documento = (): ProjectDocument => ({ ...base, catalog: [...base.catalog!, ...EXTRA] });

interface Estado { doc: ProjectDocument; deshacer: CatalogUndoEntry | null; escrituras: number; exportado: (string | Uint8Array)[] }

async function montar(inicial: ProjectDocument, { mostrarIds = false } = {}) {
  const estado: Estado = { doc: inicial, deshacer: null, escrituras: 0, exportado: [] };
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  function Arnes(): React.JSX.Element {
    const [doc, setDoc] = useState(inicial);
    const [deshacer, setDeshacer] = useState<CatalogUndoEntry | null>(null);
    const fijar = (d: ProjectDocument): void => { estado.doc = d; setDoc(d); };
    async function editar(ediciones: readonly CatalogEdit[]): Promise<CatalogEditsResult | null> {
      const antes = estado.doc;
      const r = applyCatalogEdits(antes, ediciones);
      if (r.refusals.length > 0 || !r.changed) return r;
      estado.escrituras += 1;
      fijar(r.document);
      estado.deshacer = nextCatalogUndo(estado.deshacer, antes, r);
      setDeshacer(estado.deshacer);
      return r;
    }
    return <TablesView leer={async () => ({ documento: inicial, enLienzo: 'check-in' })} mostrarIds={mostrarIds}
      catalogo={doc.catalog} onEditarCatalogo={editar} puedeDeshacerCatalogo={deshacer !== null}
      onDeshacerCatalogo={() => {
        if (estado.deshacer === null) return false;
        fijar(undoCatalogChange(estado.doc, estado.deshacer));
        estado.deshacer = null;
        setDeshacer(null);
        return true;
      }}
      onExportar={(_tipo, datos) => { estado.exportado.push(datos); }} onImportar={async () => null}
      onAbrirObjeto={() => {}} onIr={() => {}} onCerrar={() => {}} />;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await turno();
  return estado;
}

const turno = async (): Promise<void> => { await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); }); };
const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.tablas')!;
const tabs = (): HTMLButtonElement[] => [...dialogo().querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const cabeceras = (): string[] => [...dialogo().querySelectorAll('thead th')].map((th) => th.querySelector('.tabla-orden')?.firstChild?.textContent ?? th.textContent!);
const filas = (): HTMLElement[] => [...dialogo().querySelectorAll<HTMLElement>('tbody tr[data-fila]')];
function celda(fila: string, columna: string): HTMLElement {
  const i = cabeceras().indexOf(columna);
  const tr = filas().find((r) => r.querySelector('th')?.textContent === fila);
  if (tr === undefined || i < 0) throw new Error(`no cell ${fila} / ${columna}`);
  return tr.children[i] as HTMLElement;
}
async function pestana(nombre: string): Promise<void> {
  await act(async () => { tabs().find((b) => b.textContent === nombre)!.click(); });
}
async function tecla(el: Element, key: string, extra: KeyboardEventInit = {}): Promise<void> {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })); });
  await turno();
}
async function f2(fila: string, columna: string): Promise<HTMLElement | null> {
  const c = celda(fila, columna);
  await act(async () => { c.focus(); });
  await tecla(c, 'F2');
  return dialogo().querySelector<HTMLElement>('.tabla-editor');
}
const anuncio = (): string => dialogo().querySelector('.tabla-anuncio')!.textContent!.replace(/\u00a0$/, '');
const rechazo = (): string | null => dialogo().querySelector('.tabla-rechazo')?.textContent ?? null;
const listaRechazos = (): string => dialogo().querySelector('.tabla-rechazos')?.textContent ?? dialogo().textContent!;
const objeto = (e: Estado, i: string): CatalogObject => e.doc.catalog!.find((o) => o.id === i)!;
async function portapapeles(tipo: 'copy' | 'paste', texto = ''): Promise<string> {
  let copiado = texto;
  const e = new Event(tipo, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'clipboardData', { value: { getData: () => texto, setData: (_t: string, v: string) => { copiado = v; } } });
  await act(async () => { document.activeElement!.dispatchEvent(e); });
  await turno();
  return copiado;
}
async function elegirTodo(): Promise<void> {
  const primera = filas()[0]!.children[0] as HTMLElement;
  await act(async () => { primera.focus(); });
  await tecla(primera, 'a', { metaKey: true });
}

const PESTANAS = ['Roles', 'Units', 'Systems', 'Documents', 'Positions', 'Persons', 'Risk scales', 'Risks', 'Controls', 'KPIs', 'Products', 'Data entities'];

describe('the twelve type tabs (#881)', () => {
  it('one tab per type before Elements, in both languages, and empty tabs without error on a project without the new types', async () => {
    await montar(base);
    expect(tabs().map((t) => t.textContent)).toEqual([...PESTANAS, T.tablas.elementos]);
    expect(PESTANAS).toHaveLength(CATALOG_TABLE_TYPES.length);
    for (const nombre of PESTANAS.slice(4)) {
      await pestana(nombre);
      expect(dialogo().textContent).toContain(T.tablas.vacio);
      expect(dialogo().querySelector('.catalogo-error')).toBeNull();
    }
    act(() => setLocale('es'));
    expect(tabs().map((t) => t.textContent)).toEqual(['Roles', 'Unidades', 'Sistemas', 'Documentos', 'Puestos', 'Personas', 'Escalas de riesgo', 'Riesgos', 'Controles', 'KPI', 'Productos', 'Entidades de datos', ES.tablas.elementos]);
  });

  it('a KPI reads in the `KPIs` tab (#958, #967)', async () => {
    await montar({ ...base, catalog: [...base.catalog!, { type: 'kpi', id: 'constructor', name: 'Guest satisfaction', revision: 1, unit: '%' }] });
    await pestana('KPIs');
    expect(filas()).toHaveLength(1);
    expect(dialogo().textContent).toContain('Guest satisfaction');
    expect(dialogo().querySelector('.catalogo-error')).toBeNull();
  });
});

describe('copy and paste back of any selection is a no-op, on all twelve types (#881)', () => {
  for (const mostrarIds of [false, true]) {
    it(`Advanced ${mostrarIds ? 'on' : 'off'}, odd and read-only objects included`, async () => {
      const estado = await montar(documento(), { mostrarIds });
      for (const nombre of PESTANAS) {
        await pestana(nombre);
        await elegirTodo();
        const copiado = await portapapeles('copy');
        expect(copiado, nombre).not.toBe('');
        await elegirTodo();
        await portapapeles('paste', copiado);
        expect(dialogo().textContent, nombre).not.toContain(T.tabla.lote.titulo);
        expect(anuncio(), nombre).toBe('');
      }
      expect(estado.escrituras).toBe(0);
    });
  }
});

describe('the editors of the new kinds (#881)', () => {
  it('list: F2+Enter writes nothing on dangling and repeated lists; a pick writes the ids losslessly; ⌘Z', async () => {
    const estado = await montar(documento());
    await pestana('Positions');
    for (const fila of ['Dangling', 'Repeated', 'Front lead']) {
      await f2(fila, 'Roles performed');
      await tecla(dialogo().querySelector('.tabla-editor')!, 'Enter');
      expect(dialogo().querySelector('.tabla-editor')).toBeNull();
    }
    expect(estado.escrituras).toBe(0);
    await f2('Dangling', 'Roles performed');
    const opcion = [...dialogo().querySelectorAll('[role="option"]')].find((o) => o.textContent === 'Billing clerk')!;
    await act(async () => { opcion.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    await tecla(dialogo().querySelector('.tabla-editor')!, 'Tab');
    expect(rechazo()).toBeNull();
    expect(objeto(estado, 'position-d').roleRefs).toEqual(['Night auditor; a', ' role-x ', CLERK]);
    expect(celda('Dangling', 'Roles performed').textContent).toContain('[Night auditor; a]');
    await tecla(document.activeElement!, 'z', { metaKey: true });
    expect(objeto(estado, 'position-d').roleRefs).toEqual(['Night auditor; a', ' role-x ']);
  });

  it('list ids (Advanced): refused with a reason naming the id that names nothing, or repeated', async () => {
    const estado = await montar(documento(), { mostrarIds: true });
    await pestana('Positions');
    const escribir = async (texto: string): Promise<void> => {
      const campo = (await f2('Front lead', 'Roles performed (id)')) as HTMLInputElement;
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(campo, texto); campo.dispatchEvent(new Event('input', { bubbles: true })); });
      await tecla(campo, 'Enter');
    };
    await escribir(`${ROLE}; role-nope`);
    expect(rechazo()).toBe(T.tabla.motivo.sinReferencia('role', 'role-nope'));
    await tecla(dialogo().querySelector('.tabla-editor')!, 'Escape');
    await escribir(`${ROLE}; ${ROLE}`);
    expect(rechazo()).toBe(T.tabla.motivo.repetida('role', ROLE));
    await tecla(dialogo().querySelector('.tabla-editor')!, 'Escape');
    expect(estado.escrituras).toBe(0);
    await escribir(`${ROLE}; ${CLERK}`);
    expect(objeto(estado, 'position-a').roleRefs).toEqual([ROLE, CLERK]);
  });

  it('boolean: a checkbox; F2+Enter writes nothing, Space toggles, ⌘Z; a pasted word is refused', async () => {
    const estado = await montar(documento());
    await pestana('Positions');
    let caja = (await f2('Front lead', 'Heads its unit')) as HTMLInputElement;
    expect([caja.type, caja.checked]).toEqual(['checkbox', true]);
    await tecla(caja, 'Enter');
    expect(estado.escrituras).toBe(0);
    const c = celda('Front lead', 'Heads its unit');
    await act(async () => { c.focus(); });
    await tecla(c, ' ');
    caja = dialogo().querySelector('input.tabla-editor')!;
    expect(caja.checked).toBe(false);
    await tecla(caja, 'Enter');
    expect(objeto(estado, 'position-a')).not.toHaveProperty('head');
    expect(celda('Front lead', 'Heads its unit').textContent).toBe(T.catalogo.panel.no);
    await tecla(document.activeElement!, 'z', { metaKey: true });
    expect(objeto(estado, 'position-a').head).toBe(true);
    await act(async () => { celda('Front lead', 'Heads its unit').focus(); });
    await portapapeles('paste', 'maybe');
    expect(listaRechazos()).toContain(T.tabla.motivo.noEsBooleano);
    expect(estado.escrituras).toBe(1);
  });

  it('enum: a select of translated labels that writes the token; refused paste; clear; the filter matches the label', async () => {
    const estado = await montar(documento());
    await pestana('Controls');
    expect(celda('Daily check', 'Kind').textContent).toBe('Detective');
    let lista = (await f2('Daily check', 'Kind')) as HTMLSelectElement;
    expect([...lista.options].map((o) => o.textContent)).toEqual(['None', 'Preventive', 'Detective', 'Corrective']);
    await tecla(lista, 'Enter');
    expect(estado.escrituras).toBe(0);
    lista = (await f2('Daily check', 'Kind')) as HTMLSelectElement;
    await act(async () => { lista.value = 'preventive'; lista.dispatchEvent(new Event('change', { bubbles: true })); });
    await tecla(lista, 'Enter');
    expect(objeto(estado, 'control-a').kind).toBe('preventive');
    await portapapeles('paste', 'sometimes');
    expect(listaRechazos()).toContain(T.tabla.motivo.noEsOpcion('preventive, detective, corrective'));
    await tecla(celda('Daily check', 'Kind'), 'Escape');
    await tecla(celda('Daily check', 'Kind'), 'Delete');
    expect(objeto(estado, 'control-a')).not.toHaveProperty('kind');
    const filtro = dialogo().querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(filtro, 'daily'); filtro.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(filas()).toHaveLength(1);
  });
});

describe('read-only cells (#881)', () => {
  it('the assessment of a risk points to the risk form; typing, paste, fill and clear leave it alone', async () => {
    const estado = await montar(documento(), { mostrarIds: true });
    await pestana('Risks');
    for (const columna of ['Scale', 'Scale (id)', 'Inherent likelihood', 'Inherent impact', 'Residual likelihood', 'Residual impact', 'Assessed on']) {
      expect(celda('Theft', columna).getAttribute('aria-readonly'), columna).toBe('true');
      expect(celda('Theft', columna).title, columna).toBe(T.tabla.evaluacionEnFormulario);
    }
    expect(await f2('Theft', 'Inherent impact')).toBeNull();
    expect(anuncio()).toBe(T.tabla.evaluacionEnFormulario);
    await portapapeles('paste', '1');
    expect(listaRechazos()).toContain(T.tabla.evaluacionEnFormulario);
    await tecla(celda('Theft', 'Inherent impact'), 'Escape');
    await tecla(celda('Theft', 'Inherent impact'), 'Delete');
    expect(estado.escrituras).toBe(0);
    expect(anuncio()).toBe(T.tabla.lote.intactas(1));
  });

  it('JSON lists read as words and say which form edits them; a read-only object says why', async () => {
    await montar(documento());
    await pestana('Risk scales');
    expect(celda('Three', 'Likelihood levels').textContent).toBe('Rare; Likely; Sure');
    expect(celda('Three', 'Bands').textContent).toBe('Low from 1; High from 6');
    expect(celda('Three', 'Bands').title).toBe(T.tabla.escalaEnFormulario);
    await pestana('Roles');
    expect(celda('Auditor', 'Resource pools').title).toBe(T.tabla.poolsEnFormulario);
    await pestana('Positions');
    expect(celda('Read only', 'Name').title).toBe(T.catalogo.panel.soloLecturaCampo('position', 'position-ro'));
    expect(celda('Read only', 'Roles performed').title).toBe(T.catalogo.panel.soloLecturaCampo('position', 'position-ro'));
    expect(celda('Front lead', 'Name').getAttribute('aria-readonly')).toBeNull();
  });
});

describe('export (#881)', () => {
  it('the persons tab and an export of persons show the personal data line', async () => {
    await montar(documento());
    await pestana('Persons');
    expect(dialogo().textContent).toContain(T.catalogo.panel.datosPersonales);
    await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === T.tablas.exportarXlsx)!.click(); });
    expect(dialogo().textContent).toContain(T.tablas.exportadoConPersonas(T.catalogo.panel.datosPersonales));
  });

  it('every type, exported with Advanced on, imports back as a no-op', async () => {
    const doc = documento();
    const estado = await montar(doc, { mostrarIds: true });
    for (const nombre of PESTANAS) {
      await pestana(nombre);
      for (const boton of [T.tablas.exportarXlsx, T.tablas.exportarCsv]) {
        await act(async () => { [...dialogo().querySelectorAll('button')].find((b) => b.textContent === boton)!.click(); });
      }
    }
    estado.exportado.forEach((datos, i) => {
      const type = CATALOG_TABLE_TYPES[Math.floor(i / 2)]!;
      const csv = typeof datos === 'string';
      const hojas = readCatalogSheets(`x.${csv ? 'csv' : 'xlsx'}`, csv ? new TextEncoder().encode(datos) : datos);
      const plan = planCatalogImport(doc, hojas, csv ? { format: 'csv', type } : { format: 'xlsx' });
      expect([plan.refused, plan.companionEdits, plan.rows.filter((r) => r.action !== 'nothing')], `${type} ${csv ? 'csv' : 'xlsx'}`).toEqual([[], [], []]);
    });
    expect(estado.exportado).toHaveLength(2 * PESTANAS.length);
  });
});

describe('the Products tab (#1244)', () => {
  it('has EN and ES headers for every column, and a component that closes a loop is refused in words', async () => {
    const estado = await montar(documento(), { mostrarIds: true });
    await pestana('Products');
    for (const lang of [T, ES]) {
      act(() => setLocale(lang === T ? 'en' : 'es'));
      for (const clave of catalogTable(documento(), 'product').columns) expect(lang.tablas.encabezados as Record<string, string>, clave).toHaveProperty([clave]);
    }
    act(() => setLocale('en'));
    await act(async () => { celda('Room night', T.tablas.encabezados.componentRefs).focus(); });
    await portapapeles('paste', 'product-a');
    expect(estado.escrituras).toBe(0);
    expect(dialogo().textContent).toContain(T.tabla.motivo.cicloComponentes);
    await portapapeles('paste', 'product-c');
    expect(objeto(estado, 'product-b')['componentRefs']).toEqual(['product-c']);
  });
});

describe('the KPIs tab (#967)', () => {
  const KPI: CatalogObject = { type: 'kpi', id: 'constructor', name: 'Guest satisfaction', revision: 1, unit: '%', target: 95, direction: 'higher', frequency: 'yearly', source: 'simulated', metric: 'process.costPerCase' };
  const conKpi = (): ProjectDocument => ({ ...base, catalog: [...base.catalog!, KPI] });

  it('has EN and ES headers for every column and shows the tokens in words', async () => {
    await montar(conKpi(), { mostrarIds: true });
    await pestana('KPIs');
    for (const lang of [T, ES]) {
      act(() => setLocale(lang === T ? 'en' : 'es'));
      const claves = catalogTable(conKpi(), 'kpi').columns;
      const rotulos = lang.tablas.encabezados as Record<string, string>;
      for (const clave of claves) expect(rotulos, clave).toHaveProperty([clave]);
    }
    act(() => setLocale('es'));
    for (const texto of ['Más alto es mejor', 'Anual', 'Simulado', 'Costo por caso', 'Meta', 'Métrica']) expect(dialogo().textContent).toContain(texto);
  });

  it.each(['Direction', 'Frequency', 'Source', 'Metric'])('%s is edited with a picker of the engine’s tokens', async (columna) => {
    const estado = await montar(conKpi());
    await pestana('KPIs');
    const editor = await f2('Guest satisfaction', columna) as HTMLSelectElement;
    const clave = columna.toLowerCase() as 'direction' | 'frequency' | 'source' | 'metric';
    expect([...editor.options].map((o) => o.value)).toEqual(['', ...KPI_TOKENS[clave]]);
    expect(estado.escrituras).toBe(0);
  });

  it.each([
    ['Target', 'soon', ES.kpi.invalido.target], ['Tolerance', '-1', ES.kpi.invalido.tolerance], ['Scenario', 'as-is', ES.kpi.invalido.scenario], ['Unit', 'x'.repeat(33), ES.kpi.invalido.unit],
  ])('a refused %s is worded in the UI language', async (columna, texto, mensaje) => {
    setLocale('es');
    const estado = await montar(conKpi());
    await pestana('KPI');
    const editor = await f2('Guest satisfaction', ES.tablas.encabezados[columna.toLowerCase() as 'target']) as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(editor, texto);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await tecla(editor, 'Enter');
    expect(rechazo()).toContain(mensaje);
    expect(estado.escrituras).toBe(0);
  });
});

describe('external units in the pickers of the tables editor (#1014)', () => {
  it('says it beside the option, and typing still matches the name alone', async () => {
    const unit = id('unit');
    const name = base.catalog!.find((o) => o.id === unit)!.name;
    await montar({ ...documento(), catalog: documento().catalog!.map((o) => (o.id === unit ? { ...o, external: true } : o)) });
    await pestana('Positions');
    await f2('Front lead', 'Unit');
    const opciones = (): string[] => [...dialogo().querySelectorAll('.tabla-opciones [role="option"]')].map((o) => o.textContent!);
    expect(opciones()).toContain(`${name} External`);
    const editor = dialogo().querySelector<HTMLInputElement>('.tabla-editor')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(editor, 'external');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(opciones()).toEqual([T.catalogo.sinResultados]);
  });
});
