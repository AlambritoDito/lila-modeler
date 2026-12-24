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
const desmontar: Array<() => void> = [];
let hotel: ProjectDocument;
beforeAll(async () => { hotel = await sipocHotelRepository(); });
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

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
  const actual = { documento, revision: {} };
  const exportar = vi.fn<(tipo: 'csv' | 'xlsx', datos: string | Uint8Array, proceso: string) => Promise<string | null>>(async () => null);
  const ir = vi.fn<(destino: DestinoFicha) => void>();
  const ficha = vi.fn<(objeto: { type: string; id: string }) => void>();
  const panel = vi.fn<(slug: string, bpmnProcess: string) => void>();
  const abierta = { poner: (_: boolean): void => {} };
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    const [objeto, setObjeto] = useState<{ type: string; id: string } | null>(null);
    abierta.poner = setAbierto;
    const leer = async () => ({ documento: actual.documento, enLienzo });
    return <>
      {abierto && <SipocView leer={leer} revision={actual.revision} mostrarIds={false} inicial={inicial} onExportar={exportar} onIr={ir}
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
    /** The repository changes under the view, as after a canvas or catalog edit. */
    async cambiar(nuevo: ProjectDocument): Promise<void> {
      actual.documento = nuevo;
      actual.revision = {};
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
      for (const [id, marca] of [[PERSON_SUPPLIER, F.tipoAjeno('person')], [UNIT_MISSING, F.noEnCatalogo]] as const) {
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
    await pulsar(boton(F.alPanel, columna('customers')));
    expect(panel).toHaveBeenCalledWith('archive', 'Vacio');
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

  it('after a CSV says what the file does not hold, and says why a file was not saved', async () => {
    const vista = await montar(hotel);
    const aviso = (): string => texto(dialogo().querySelector('.sipoc-aviso'));
    await pulsar(boton(F.exportarCsv));
    expect(aviso()).toBe(F.csvSinResumen(0, `${tablasDe(await deLaHoja(hotel, 'check-in'))[0]!.name}: 0`));
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    expect(aviso()).toBe('');
    vista.exportar.mockResolvedValueOnce('disk full');
    await pulsar(boton(F.exportarCsv));
    expect(aviso()).toBe(F.errorExportar('disk full'));
  });
});

it('reads in Spanish', async () => {
  setLocale('es');
  await montar(hotel);
  expect([...tablas()[0]!.querySelectorAll('h4')].map((h) => h.firstChild!.textContent))
    .toEqual(['Proveedores', 'Entradas', 'Proceso', 'Salidas', 'Clientes']);
  expect(texto(dialogo())).toContain(ES.sipoc.sinRelacion);
  expect(texto(dialogo())).toContain('Externo (por Travel agency)');
});
