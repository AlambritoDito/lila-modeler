// @vitest-environment jsdom
/**
 * The SIPOC view (#1015): `SipocView` over the synthetic SIPOC Hotel
 * (`packages/engine/test/project/fixtures/sipoc-hotel.ts`, `docs/EXAMPLES_POLICY.md`). What is drawn
 * and saved is checked against the engine's `processSipoc` and its exports computed here. The
 * shell's side (File menu, ⌘K, the live canvas, navigation) is `App.test.tsx`.
 */
import {
  processesOf, processSipoc, processSipocCsv, processSipocWorkbook, withProcesses,
  type ProcessSipoc, type ProjectDocument, type SipocTable,
} from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { leakyHotelRepository } from '../../../packages/engine/test/project/fixtures/insights-leaky.js';
import {
  GUEST, NIGHT_CLEANING, PERSON_SUPPLIER, SIPOC_CATALOG, sipocHotelRepository, UNIT_MISSING,
} from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { setLocale } from './i18n';
import { ObjectCard } from './ObjectCard';
import { ProcessCard, type DestinoFicha } from './ProcessCard';
import { SipocView } from './SipocView';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const F = T.sipoc;
/** What `ceder` waits for before the model is read; open unless a test closes it. */
const paso = vi.hoisted(() => ({ abierto: Promise.resolve() as Promise<void> }));
vi.mock('./RiskRegister', async (original) => ({
  ...await original<typeof import('./RiskRegister')>(),
  ceder: () => paso.abierto,
}));
function cerrarPaso(): () => void {
  let abrir = (): void => {};
  paso.abierto = new Promise((r) => { abrir = r; });
  return () => { abrir(); paso.abierto = Promise.resolve(); };
}
const desmontar: Array<() => void> = [];
/** What `leer` waits for. */
let lectura: Promise<void> = Promise.resolve();
let hotel: ProjectDocument;
beforeAll(async () => { hotel = await sipocHotelRepository(); });
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { paso.abierto = lectura = Promise.resolve(); for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.sipoc')!;
const leido = (): Promise<void> => vi.waitFor(() => {
  expect(dialogo().querySelector('.sipoc-tabla, .ficha-cuerpo > [role="alert"]')).not.toBeNull();
}, { timeout: 10_000 });
const texto = (e: Element | null): string => e?.textContent ?? '';
const tablas = (): HTMLElement[] => [...dialogo().querySelectorAll<HTMLElement>('.sipoc-tabla')];
const columna = (nombre: string, tabla = 0): HTMLElement => tablas()[tabla]!.querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
const filas = (nombre: string, tabla = 0): HTMLElement[] => [...columna(nombre, tabla).querySelectorAll<HTMLElement>('.sipoc-filas > li')];
/** The entry of a row: its button, or its plain text when it leads nowhere. */
const entrada = (li: HTMLElement): HTMLElement => li.querySelector<HTMLElement>('.ficha-objeto > button, .ficha-objeto > span:not(.ficha-marca)')!;
const boton = (rotulo: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === rotulo)!;
const casilla = (): HTMLInputElement => dialogo().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const select = (): HTMLSelectElement => dialogo().querySelector('select')!;
const pulsar = async (b: HTMLElement): Promise<void> => { await act(async () => { b.click(); }); };
const conProceso = (documento: ProjectDocument, slug: string, xml: (antes: string) => string): ProjectDocument =>
  withProcesses(documento, processesOf(documento).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: xml(p.model.xml) } } : p)), { repository: true });
const deLaHoja = (documento: ProjectDocument, slug: string): Promise<ProcessSipoc> => {
  const p = processesOf(documento).find((x) => x.slug === slug)!;
  return processSipoc(documento, p.id ?? p.slug, { locale: 'en' });
};
const tablasDe = (s: ProcessSipoc): readonly SipocTable[] => {
  if (!('tables' in s)) throw new Error(s.unreadable);
  return s.tables;
};

interface Montaje {
  enLienzo?: string;
  inicial?: string;
  /** Renders the object card the view asks for, as the shell does. */
  conFicha?: boolean;
}

async function montar(documento: ProjectDocument, { enLienzo = 'check-in', inicial, conFicha = false }: Montaje = {}) {
  const previo = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(previo, contenedor);
  previo.focus();
  const raiz = createRoot(contenedor);
  const actual: { documento: ProjectDocument | null; revision: object; apertura: number } = { documento, revision: {}, apertura: 0 };
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array, proceso: string) => Promise<string | false | null>>(async () => null);
  const ir = vi.fn<(destino: DestinoFicha) => void>();
  const ficha = vi.fn<(objeto: { type: string; id: string }) => void>();
  const panel = vi.fn<(slug: string, process: { bpmnProcess: string; name: string }, list: 'suppliers' | 'customers') => void>();
  const abierta = { poner: (_: boolean): void => {} };
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    const [objeto, setObjeto] = useState<{ type: string; id: string } | null>(null);
    abierta.poner = setAbierto;
    const leer = async () => {
      await lectura;
      if (actual.documento === null) throw new Error('gone');
      return { documento: actual.documento, enLienzo };
    };
    return <>
      {abierto && <SipocView leer={leer} revision={actual.revision} apertura={actual.apertura} mostrarIds={false} inicial={inicial} onExportar={exportar} onIr={ir}
        onFicha={(o) => { ficha(o); if (conFicha) setObjeto(o); }} onPanelProceso={panel} onCerrar={() => setAbierto(false)} />}
      {objeto !== null && <ObjectCard leer={leer} pedido={objeto} mostrarIds={false} tapada={false} onExportar={async () => null}
        onIr={ir} onCatalogo={() => 'no'} onCerrar={() => setObjeto(null)} />}
    </>;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  await leido();
  return {
    previo, exportar, ir, ficha, panel,
    /** The repository changes under the view, as after an edit, or another one is opened (`apertura`); `null` cannot be read. */
    async cambiar(nuevo: ProjectDocument | null, apertura = actual.apertura): Promise<void> {
      actual.documento = nuevo;
      actual.revision = {};
      actual.apertura = apertura;
      await act(async () => { abierta.poner(true); raiz.render(<Arnes />); });
    },
    async reabrir(): Promise<void> {
      await act(async () => { abierta.poner(true); });
      await leido();
    },
  };
}

async function elegir(slug: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select(), slug);
    select().dispatchEvent(new Event('change', { bubbles: true }));
  });
  await leido();
}

/** What the dialog shows against what the engine says. */
function comparar(sipoc: ProcessSipoc): void {
  const esperadas = tablasDe(sipoc);
  expect(tablas().map((t) => texto(t.querySelector('h3')))).toEqual(esperadas.map((t) => t.name || t.bpmnProcess));
  esperadas.forEach((t, i) => {
    for (const nombre of ['suppliers', 'inputs', 'tasks', 'outputs', 'customers'] as const) {
      expect(filas(nombre, i).map((li) => texto(entrada(li))), nombre)
        .toEqual(t[nombre].map((e) => ('element' in e ? e.name || e.element : e.name ?? e.id)));
      if (t[nombre].length === 0) expect(texto(columna(nombre, i).querySelector('p'))).toBe(F.vacias[nombre]);
    }
  });
}

describe('content', () => {
  it('shows the canvas process first, and the four processes as processSipoc computes them', async () => {
    await montar(hotel);
    expect(select().value).toBe('check-in');
    expect(document.activeElement).toBe(select());
    expect([...select().options].map((o) => o.value)).toEqual(processesOf(hotel).map((p) => p.slug));
    for (const slug of ['check-in', 'billing', 'check-out', 'archive']) {
      await elegir(slug);
      comparar(await deLaHoja(hotel, slug));
    }
    await elegir('check-in');
    expect(['suppliers', 'inputs', 'tasks', 'outputs', 'customers'].map((c) => filas(c).length)).toEqual([4, 1, 4, 1, 2]);
    expect([...tablas()[0]!.querySelectorAll('h4')].map((h) => h.firstChild!.textContent))
      .toEqual(['Suppliers', 'Inputs', 'Process', 'Outputs', 'Customers']);
    expect(texto(dialogo())).toContain(F.sinRelacion);
    // External in words, from what the engine returns.
    expect(filas('suppliers').map((li) => texto(li.querySelector('.sipoc-detalle')))).toContain('Unit · External (from Travel agency)');
    expect(filas('customers').map((li) => texto(li.querySelector('.sipoc-detalle')))).toEqual(['Role · External (from Guests)', 'Unit']);
  });

  it('marks what does not resolve and gives it no link, also when a person has the id', async () => {
    const conPersona = await sipocHotelRepository({ catalog: [...SIPOC_CATALOG, { type: 'person', id: PERSON_SUPPLIER, name: 'Ben Carter', revision: 1 }] });
    for (const documento of [hotel, conPersona]) {
      await montar(documento);
      const fila = (id: string): HTMLElement => filas('suppliers').find((li) => texto(entrada(li)) === id)!;
      for (const [id, marca] of [[PERSON_SUPPLIER, F.tipoAjeno('person')], [UNIT_MISSING, T.fichaProceso.noEnCatalogo]] as const) {
        expect(fila(id).querySelector('button')).toBeNull();
        expect(texto(fila(id).querySelector('.ficha-marca'))).toBe(marca);
      }
      expect(texto(dialogo())).not.toContain('Ben Carter');
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
  });

  it('a project without a catalog shows the typed ids, says they were not looked up and links none of them', async () => {
    const { formatVersion: _v, catalog: _c, maps: _m, ...sinCatalogo } = hotel;
    await montar(sinCatalogo as ProjectDocument);
    expect(texto(dialogo())).toContain(F.sinCatalogo);
    // The panel of such a project has no list to add to: no empty column leads there.
    expect([...dialogo().querySelectorAll('button')].filter((b) => texto(b) === F.alPanel)).toEqual([]);
    expect(columna('suppliers').querySelectorAll('button')).toHaveLength(0);
    // Only the unknown type is still marked: it is no role nor unit whatever the catalog says.
    expect([...dialogo().querySelectorAll('.ficha-marca')].map((m) => texto(m))).toEqual([F.tipoAjeno('person')]);
  });

  it('an empty column, a process without tasks and an unreadable one read differently', async () => {
    const sinTareas = conProceso(hotel, 'archive', (xml) => xml.replace(/<bpmn:process [\s\S]*<\/bpmn:process>/, '<bpmn:process id="Vacio" name="Empty"/>'));
    const { panel } = await montar(sinTareas, { inicial: 'archive' });
    expect(tablas()).toHaveLength(1);
    expect(texto(columna('tasks').querySelector('p'))).toBe(F.vacias.tasks);
    expect(dialogo().querySelector('.ficha-cuerpo > [role="alert"]')).toBeNull();
    // Only suppliers and customers lead to the process panel.
    expect(columna('inputs').querySelector('button')).toBeNull();
    // Each of the two says which list it leads to, after the text it shows.
    expect((['suppliers', 'customers'] as const).map((c) => boton(F.alPanel, columna(c)).getAttribute('aria-label')))
      .toEqual([`${F.alPanelDe('Empty')}: ${F.columnas.suppliers}`, `${F.alPanelDe('Empty')}: ${F.columnas.customers}`]);
    await pulsar(boton(F.alPanel, columna('customers')));
    expect(panel).toHaveBeenCalledWith('archive', { bpmnProcess: 'Vacio', name: 'Empty' }, 'customers');
    expect(dialogo()).toBeNull();
  });

  it('says why an unreadable process has no table', async () => {
    const roto = conProceso(hotel, 'archive', (xml) => xml.replace('id="End_1"', 'id="Start_1"'));
    await montar(roto, { inicial: 'archive' });
    const sipoc = await deLaHoja(roto, 'archive');
    expect(sipoc).toHaveProperty('unreadable');
    expect(tablas()).toHaveLength(0);
    expect(texto(dialogo().querySelector('.ficha-cuerpo > [role="alert"]'))).toContain(F.ilegible(''));
    expect(texto(dialogo())).not.toContain(F.vacias.tasks);
  });

  it('counts in words what is not listed, lists the elements of a document and shows names as they are', async () => {
    const largo = `<img src=x> ${'Very long name '.repeat(40)}`;
    const documento = conProceso(hotel, 'archive', (xml) => xml.replace(
      /(<bpmn:process [^>]*>)/,
      `$1<bpmn:dataObjectReference id="Datos"/><bpmn:task id="constructor" name="${largo.replaceAll('<', '&lt;')}"/>`,
    ));
    await montar(documento, { inicial: 'archive' });
    expect(texto(dialogo())).toContain(F.objetosDeDatos(1));
    expect(dialogo().querySelector('img')).toBeNull();
    expect(filas('tasks').map((li) => texto(entrada(li)))).toContain(largo);
    await elegir('check-in');
    const card = tablasDe(await deLaHoja(documento, 'check-in'))[0]!.inputs[0]!;
    expect(filas('inputs')[0]!.querySelectorAll('.sipoc-usos button')).toHaveLength(card.uses.length);
  });

  it('an unsaved change on the canvas is in the table', async () => {
    const vista = await montar(hotel);
    await vista.cambiar(conProceso(hotel, 'check-in', (xml) => xml.replace('name="Greet guest"', 'name="Welcome the guest"')));
    await vi.waitFor(() => expect(filas('tasks').map((li) => texto(entrada(li)))).toContain('Welcome the guest'));
  });
});

describe('links', () => {
  it('a task goes to the canvas, a named element too, and the view closes', async () => {
    const vista = await montar(hotel);
    const tarea = tablasDe(await deLaHoja(hotel, 'check-in'))[0]!.tasks[0]!;
    await pulsar(entrada(filas('tasks')[0]!));
    expect(vista.ir).toHaveBeenLastCalledWith({ tipo: 'elemento', slug: 'check-in', element: tarea.element, nombre: tarea.name, delProceso: false });
    expect(dialogo()).toBeNull();
    await vista.reabrir();
    await pulsar(filas('inputs')[0]!.querySelector<HTMLButtonElement>('.sipoc-usos button')!);
    expect(vista.ir).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: 'elemento', slug: 'check-in' }));
  });

  it('"Bill the stay" opens the SIPOC of Billing, and back returns to the same row', async () => {
    await montar(hotel);
    await pulsar(boton('Billing', columna('tasks')));
    await leido();
    await vi.waitFor(() => expect(select().value).toBe('billing'));
    comparar(await deLaHoja(hotel, 'billing'));
    expect(document.activeElement).toBe(select());
    await pulsar(boton(T.fichaObjeto.volver));
    await vi.waitFor(() => expect(document.activeElement).toBe(boton('Billing', columna('tasks'))));
    expect(select().value).toBe('check-in');
    expect(boton(T.fichaObjeto.volver)).toBeUndefined();
  });

  it('a unit with the id constructor opens its card, over the view, and there is one modal at a time', async () => {
    const documento = conProceso(hotel, 'archive', (xml) => xml
      .replace(' xmlns:lila=', ' xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lila=')
      .replace(/(<bpmn:process [^>]*>)/, `$1<bpmn:extensionElements><lilasipoc:supplier type="unit" ref="${NIGHT_CLEANING}"/></bpmn:extensionElements>`));
    const { ficha } = await montar(documento, { inicial: 'archive', conFicha: true });
    const enlace = boton('Night cleaning', columna('suppliers'));
    enlace.focus();
    await pulsar(enlace);
    expect(ficha).toHaveBeenCalledWith({ type: 'unit', id: NIGHT_CLEANING });
    await vi.waitFor(() => expect(document.querySelector('dialog.ficha-de-objeto .ficha-identidad h3')?.textContent).toBe('Night cleaning'));
    expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
    await pulsar(boton(T.fichaProceso.cerrar, document.querySelector('dialog.ficha-de-objeto')!));
    expect([...document.querySelectorAll('dialog[open]')]).toEqual([dialogo()]);
    expect(document.activeElement).toBe(enlace);
  });

  it('a rename that re-sorts a column leaves the focus on the same entry', async () => {
    const vista = await montar(hotel);
    const fila = boton('Booking desk', columna('suppliers'));
    fila.focus();
    await vista.cambiar({ ...hotel, catalog: hotel.catalog!.map((o) => (o.name === 'Booking desk' ? { ...o, name: 'Reservations' } : o)) });
    await vi.waitFor(() => expect(boton('Reservations', columna('suppliers'))).toBeDefined());
    expect(document.activeElement).toBe(fila);
    expect(fila.textContent).toBe('Reservations');
  });

  it('Esc closes and gives the focus back', async () => {
    const { previo } = await montar(hotel);
    await act(async () => { select().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(dialogo()).toBeNull();
    expect(document.activeElement).toBe(previo);
  });

  it('from the process card: its button gives the process shown, and the card comes back after', async () => {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    const leer = async () => ({ documento: hotel, enLienzo: 'billing' });
    function Arnes({ conBoton }: { conBoton: boolean }): React.JSX.Element {
      const [sipoc, setSipoc] = useState<string | null>(null);
      return <>
        <ProcessCard leer={leer} mostrarIds={false} onExportar={async () => null} onIr={() => {}} onFicha={() => {}} onCerrar={() => {}}
          onSipoc={conBoton ? setSipoc : undefined} />
        {sipoc !== null && <SipocView leer={leer} mostrarIds={false} inicial={sipoc} onExportar={async () => null} onIr={() => {}}
          onFicha={() => {}} onPanelProceso={() => {}} onCerrar={() => setSipoc(null)} />}
      </>;
    }
    const tarjeta = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.ficha:not(.sipoc)')!;
    await act(async () => { raiz.render(<Arnes conBoton={false} />); });
    expect(boton(F.abrir, tarjeta())).toBeUndefined();
    await act(async () => { raiz.render(<Arnes conBoton />); });
    await vi.waitFor(() => expect(boton(F.abrir, tarjeta()).disabled).toBe(false));
    const abrir = boton(F.abrir, tarjeta());
    abrir.focus();
    await pulsar(abrir);
    await leido();
    expect(select().value).toBe('billing');
    expect([...document.querySelectorAll('dialog[open]')]).toEqual([dialogo()]);
    await pulsar(boton(T.fichaProceso.cerrar));
    expect([...document.querySelectorAll('dialog[open]')]).toEqual([tarjeta()]);
    expect(document.activeElement).toBe(abrir);
  });

  it('draws 200 rows at a time', async () => {
    const tareas = Array.from({ length: 450 }, (_, i) => `<bpmn:task id="T${i}" name="Task ${i}"/>`).join('');
    await montar(conProceso(hotel, 'archive', (xml) => xml.replace(/(<bpmn:process [^>]*>)/, `$1${tareas}`)), { inicial: 'archive' });
    const total = filas('tasks').length;
    expect(total).toBe(200);
    await pulsar(columna('tasks').querySelector<HTMLButtonElement>('.ficha-mas')!);
    expect(filas('tasks')).toHaveLength(400);
    expect(columna('tasks').contains(document.activeElement)).toBe(true);
  });
});

describe('export', () => {
  const PERSONAS = new RegExp(`${PERSON_SUPPLIER}|person-h|Ben Carter|Dana Kowal`);
  const guardado = (llamada: readonly unknown[]): string => {
    const datos = llamada[1] as string | Uint8Array;
    return typeof datos === 'string' ? datos : Object.values(unzipSync(datos)).map((entry) => strFromU8(entry)).join('\n');
  };

  it('saves the bytes of the engine, without persons while the box is off, which is every time', async () => {
    const leaky = await leakyHotelRepository();
    const conPartes = conProceso(leaky, 'check-in', (xml) => xml
      .replace(' xmlns:lila=', ' xmlns:lilasipoc="https://lila-modeler.org/schema/bpmn/sipoc/1" xmlns:lila=')
      .replace(/(<bpmn:process [^>]*>\s*<bpmn:extensionElements>)/, `$1<lilasipoc:supplier type="person" ref="${PERSON_SUPPLIER}"/><lilasipoc:customer type="role" ref="${GUEST}"/>`));
    for (const documento of [hotel, conPartes]) {
      const vista = await montar(documento);
      const sipoc = await deLaHoja(documento, 'check-in');
      for (const includePersons of [false, true]) {
        expect(casilla().checked).toBe(includePersons);
        vista.exportar.mockClear();
        await pulsar(boton(T.fichaProceso.exportarXlsx));
        await pulsar(boton(F.exportarCsv));
        expect(vista.exportar.mock.calls).toEqual([
          ['xlsx', processSipocWorkbook(sipoc, { locale: 'en', includePersons }).bytes, processesOf(documento).find((p) => p.slug === 'check-in')!.name],
          ['csv', processSipocCsv(sipoc, { locale: 'en', includePersons }).text, processesOf(documento).find((p) => p.slug === 'check-in')!.name],
        ]);
        for (const llamada of vista.exportar.mock.calls) {
          if (includePersons) expect(guardado(llamada)).toMatch(PERSONAS);
          else expect(guardado(llamada)).not.toMatch(PERSONAS);
        }
        if (!includePersons) await pulsar(casilla());
      }
      await pulsar(boton(T.fichaProceso.cerrar));
      await vista.reabrir();
      expect(casilla().checked).toBe(false);
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
  });

  const aviso = (): string => texto(dialogo().querySelector('.sipoc-aviso'));

  it('after a CSV says what the file leaves out, only when it leaves something out', async () => {
    // A data object in check-in and a document named outside any process.
    const conResto = conProceso(hotel, 'check-in', (xml) => xml
      .replace(/(<bpmn:process [^>]*>\s*<bpmn:extensionElements>[\s\S]*?<\/bpmn:extensionElements>)/, '$1<bpmn:dataObjectReference id="Datos"/>')
      .replace('</bpmn:definitions>', '<bpmn:collaboration id="C"><bpmn:extensionElements><lila:input ref="x"/></bpmn:extensionElements></bpmn:collaboration></bpmn:definitions>'));
    await montar(hotel);
    await pulsar(boton(F.exportarCsv));
    expect(aviso()).toBe('');
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();

    const vista = await montar(conResto);
    const sipoc = await deLaHoja(conResto, 'check-in');
    const nombre = tablasDe(sipoc)[0]!.name;
    await pulsar(boton(F.exportarCsv));
    expect(aviso()).toBe(F.csvOmite(`${F.csvFuera(1)}; ${F.csvDatos(`${nombre} (1)`)}`));
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    expect(aviso()).toBe('');
    vista.exportar.mockResolvedValueOnce('disk full');
    await pulsar(boton(F.exportarCsv));
    expect(aviso()).toBe(F.errorExportar('disk full'));
  });

  it('a double click, or a click while a file is being saved, saves one file', async () => {
    const vista = await montar(hotel);
    const xlsx = boton(T.fichaProceso.exportarXlsx);
    for (const detail of [1, 2]) await act(async () => { xlsx.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });
    expect(vista.exportar).toHaveBeenCalledTimes(1);
    let guardar = (_: string | null): void => {};
    vista.exportar.mockImplementationOnce(() => new Promise((r) => { guardar = r; }));
    await pulsar(xlsx);
    await pulsar(boton(F.exportarCsv));
    expect(vista.exportar).toHaveBeenCalledTimes(2);
    await act(async () => guardar(null));
    await pulsar(xlsx);
    expect(vista.exportar).toHaveBeenCalledTimes(3);
  });

  it('the notice of an export that ends under another process or document is not shown', async () => {
    const vista = await montar(hotel);
    for (const cambio of [() => elegir('billing'), () => vista.cambiar(hotel, 1)]) {
      let guardar = (_: string | null): void => {};
      vista.exportar.mockImplementationOnce(() => new Promise((r) => { guardar = r; }));
      await pulsar(boton(F.exportarCsv));
      await cambio();
      await leido();
      await act(async () => guardar('disk full'));
      expect(aviso()).toBe('');
    }
  });
});

describe('when what is shown changes', () => {
  const marcar = async (): Promise<void> => { await pulsar(casilla()); expect(casilla().checked).toBe(true); };

  it('by the selector, the box is off again', async () => {
    await montar(hotel);
    await marcar();
    await elegir('billing');
    expect(casilla().checked).toBe(false);
  });

  it('by a new apertura or a process that goes, the box, the notice, the rows asked for and the way back are reset', async () => {
    const tareas = Array.from({ length: 250 }, (_, i) => `<bpmn:task id="X${i}" name="Task ${i}"/>`).join('');
    const conTareas = (documento: ProjectDocument, slug: string): ProjectDocument =>
      conProceso(documento, slug, (xml) => xml.replace('</bpmn:process>', `${tareas}</bpmn:process>`));
    const largo = conTareas(conTareas(hotel, 'billing'), 'check-in');
    const sinBilling = withProcesses(largo, processesOf(largo).filter((p) => p.slug !== 'billing'), { repository: true });
    for (const [nuevo, apertura, slug] of [[largo, 1, 'check-in'], [sinBilling, 0, 'check-in']] as const) {
      const vista = await montar(largo);
      // The call comes after the added tasks, in the second batch.
      await pulsar(columna('tasks').querySelector<HTMLButtonElement>('.ficha-mas')!);
      await pulsar(boton('Billing', columna('tasks')));
      await vi.waitFor(() => expect(filas('tasks')).toHaveLength(200));
      await pulsar(columna('tasks').querySelector<HTMLButtonElement>('.ficha-mas')!);
      await marcar();
      vista.exportar.mockResolvedValueOnce('disk full');
      await pulsar(boton(F.exportarCsv));
      expect(texto(dialogo().querySelector('.sipoc-aviso'))).not.toBe('');
      await vista.cambiar(nuevo, apertura);
      await vi.waitFor(() => expect(select().value).toBe(slug));
      await leido();
      expect(casilla().checked).toBe(false);
      expect(texto(dialogo().querySelector('.sipoc-aviso'))).toBe('');
      expect(boton(T.fichaObjeto.volver)).toBeUndefined();
      // The rows asked for are those of the table shown before.
      expect(filas('tasks')).toHaveLength(200);
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
  });

  it('never shows the table of the process before while the one asked for is read', async () => {
    await montar(hotel);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select(), 'billing');
      select().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(tablas()).toHaveLength(0);
    expect(boton(T.fichaProceso.exportarXlsx).disabled).toBe(true);
    await leido();
  });

  it('nor that of another document, also once it has been read and its table has not', async () => {
    const vista = await montar(hotel);
    // Not even its list of processes while the new one is still being read.
    let leida = (): void => {};
    lectura = new Promise((r) => { leida = r; });
    const soltar = cerrarPaso();
    await vista.cambiar(conProceso(hotel, 'check-in', (xml) => xml.replace('name="Greet guest"', 'name="Other document"')), 1);
    expect(select().options).toHaveLength(0);
    expect(tablas()).toHaveLength(0);
    await act(async () => leida());
    expect(select().options).toHaveLength(4);
    expect(tablas()).toHaveLength(0);
    await act(async () => soltar());
    await vi.waitFor(() => expect(filas('tasks').map((li) => texto(entrada(li)))).toContain('Other document'));
  });

  it('does not export a table older than the repository', async () => {
    const vista = await montar(hotel);
    const soltar = cerrarPaso();
    await vista.cambiar(hotel);
    expect(tablas()).toHaveLength(1);
    expect(boton(T.fichaProceso.exportarXlsx).disabled).toBe(true);
    expect(boton(F.exportarCsv).disabled).toBe(true);
    await act(async () => soltar());
    await vi.waitFor(() => expect(boton(F.exportarCsv).disabled).toBe(false));
  });

  it('a repository that cannot be read leaves neither the old table nor its processes under the error', async () => {
    const vista = await montar(hotel);
    await vista.cambiar(null);
    expect(texto(dialogo().querySelector('[role="alert"]'))).toBe(F.error('gone'));
    expect(tablas()).toHaveLength(0);
    expect(select().options).toHaveLength(0);
    expect(boton(F.exportarCsv).disabled).toBe(true);
  });

  it('back draws again the rows that had been asked for', async () => {
    const tareas = Array.from({ length: 250 }, (_, i) => `<bpmn:task id="X${i}" name="Task ${i}"/>`).join('');
    await montar(conProceso(hotel, 'check-in', (xml) => xml.replace(/(<bpmn:process [^>]*>)/, `$1${tareas}`)));
    await pulsar(columna('tasks').querySelector<HTMLButtonElement>('.ficha-mas')!);
    const antes = filas('tasks').length;
    expect(antes).toBeGreaterThan(200);
    await pulsar(boton('Billing', columna('tasks')));
    await vi.waitFor(() => expect(select().value).toBe('billing'));
    await leido();
    await pulsar(boton(T.fichaObjeto.volver));
    await vi.waitFor(() => expect(filas('tasks')).toHaveLength(antes));
  });

  it('a process that calls itself keeps no way back, and a later change moves no focus', async () => {
    const propio = conProceso(hotel, 'archive', (xml) => xml.replace(/(<bpmn:process id="([^"]*)"[^>]*>)/, '$1<bpmn:callActivity id="Again" name="Again" calledElement="$2"/>'));
    const vista = await montar(propio, { inicial: 'archive' });
    await pulsar(columna('tasks').querySelector<HTMLButtonElement>('.sipoc-llamada button')!);
    expect(boton(T.fichaObjeto.volver)).toBeUndefined();
    expect(document.activeElement).toBe(select());
    const cerrar = boton(T.fichaProceso.cerrar);
    cerrar.focus();
    await vista.cambiar(propio);
    await vi.waitFor(() => expect(boton(F.exportarCsv).disabled).toBe(false));
    expect(document.activeElement).toBe(cerrar);
  });
});

it('reads in Spanish', async () => {
  setLocale('es');
  await montar(hotel);
  expect([...tablas()[0]!.querySelectorAll('h4')].map((h) => h.firstChild!.textContent))
    .toEqual(['Proveedores', 'Entradas', 'Proceso', 'Salidas', 'Clientes']);
  expect(texto(dialogo())).toContain(ES.sipoc.sinRelacion);
  expect(texto(dialogo())).toContain('Unidad · Externa (por Travel agency)');
  expect(texto(dialogo())).toContain('Rol · Externo (por Guests)');
});
