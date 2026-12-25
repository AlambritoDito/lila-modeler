// @vitest-environment jsdom
/**
 * The impact view (#1016): `ImpactView` over the synthetic SIPOC Hotel
 * (`packages/engine/test/project/fixtures/sipoc-hotel.ts`, `docs/EXAMPLES_POLICY.md`). What is drawn
 * and saved is checked against the engine's `impactReport` and its exports computed here. The
 * shell's side (⌘K, the live canvas, navigation) is `App.test.tsx`.
 */
import {
  impactReport, impactReportCsv, impactReportWorkbook, impactWithoutPersons, processesOf, readMap, withMaps, withProcesses,
  type CatalogObject, type ImpactReport, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { strFromU8, unzipSync } from 'fflate';
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FRONT_OFFICE } from '../../../packages/engine/test/project/fixtures/hotel.js';
import { BEN_CARTER, FAX_GATEWAY, PROPERTY_SYSTEM } from '../../../packages/engine/test/project/fixtures/insights-hotel.js';
import { leakyHotelRepository } from '../../../packages/engine/test/project/fixtures/insights-leaky.js';
import {
  APPLICATIONS_MAP, APPLICATIONS_MAP_ID, mapKindsHotel, PAYMENT_GATEWAY, PROPERTY_SYSTEM as PMS,
} from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import { ARCHIVE_LOST } from '../../../packages/engine/test/project/fixtures/risk-hotel.js';
import { NIGHT_CLEANING, PERSON_SUPPLIER, sipocHotelRepository } from '../../../packages/engine/test/project/fixtures/sipoc-hotel.js';
import { CatalogPanel } from './CatalogPanel';
import { setLocale } from './i18n';
import { ImpactView, type SujetoImpacto } from './ImpactView';
import { ObjectCard } from './ObjectCard';
import { ProcessCard } from './ProcessCard';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const F = T.impacto;
const desmontar: Array<() => void> = [];
let hotel: ProjectDocument;
beforeAll(async () => { hotel = await sipocHotelRepository(); });
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); setLocale('en'); });

const dialogo = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog.impacto')!;
const leido = (): Promise<void> => vi.waitFor(() => {
  expect(dialogo().querySelector('.impacto-nota, .ficha-cuerpo > [role="alert"]')).not.toBeNull();
}, { timeout: 10_000 });
const texto = (e: Element | null | undefined): string => e?.textContent ?? '';
const seccion = (nombre: string): HTMLElement => dialogo().querySelector<HTMLElement>(`[data-seccion="${nombre}"]`)!;
/** The rows of a group, or of its direct or indirect part. */
const filas = (grupo: string, parte?: 'direct' | 'indirect'): HTMLElement[] =>
  [...seccion(grupo).querySelectorAll<HTMLElement>(`${parte === undefined ? '' : `[data-parte="${parte}"] `}li`)];
const abre = (li: HTMLElement): HTMLButtonElement => li.querySelector('button')!;
const boton = (rotulo: string, raiz: ParentNode = dialogo()): HTMLButtonElement =>
  [...raiz.querySelectorAll('button')].find((b) => b.textContent === rotulo)!;
const pulsar = async (b: HTMLElement): Promise<void> => { await act(async () => { b.click(); }); };
const escape = async (e: HTMLElement): Promise<void> => {
  await act(async () => { e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
};
const abiertos = (): number => document.querySelectorAll('dialog[open]').length;
const items = (): HTMLElement[] => [...dialogo().querySelectorAll<HTMLElement>('[role="treeitem"]')];
const tecla = async (key: string): Promise<void> => {
  await act(async () => { (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
};

const idDe = (d: ProjectDocument, slug: string): string => processesOf(d).find((p) => p.slug === slug)!.id!;
const conProceso = (documento: ProjectDocument, slug: string, xml: (antes: string) => string): ProjectDocument =>
  withProcesses(documento, processesOf(documento).map((p) => (p.slug === slug ? { ...p, model: { ...p.model, xml: xml(p.model.xml) } } : p)), { repository: true });
const informeDe = async (d: ProjectDocument, s: SujetoImpacto): Promise<ImpactReport> =>
  impactWithoutPersons(await impactReport(d, s, { locale: 'en' }), d, 'en');

type Exportar = (tipo: 'csv' | 'xlsx', datos: string | Uint8Array, nombre: string) => Promise<string | false | null>;

async function montar(documento: ProjectDocument, sujeto: SujetoImpacto, { esperar = true, leer }: { esperar?: boolean; leer?: () => Promise<{ documento: ProjectDocument }> } = {}) {
  const previo = document.createElement('button');
  const contenedor = document.createElement('div');
  document.body.append(previo, contenedor);
  previo.focus();
  const raiz = createRoot(contenedor);
  const actual = {
    documento, revision: {}, sujeto, apertura: 0,
    leer: leer ?? (async (): Promise<{ documento: ProjectDocument }> => ({ documento: actual.documento })),
  };
  const espias = {
    exportar: vi.fn<Exportar>(async () => null), ir: vi.fn(), mapa: vi.fn(), ficha: vi.fn(), proceso: vi.fn(), catalogo: vi.fn(), cerrar: vi.fn(),
  };
  const abierta = { poner: (_: boolean): void => {} };
  function Arnes(): React.JSX.Element | null {
    const [abierto, setAbierto] = useState(true);
    abierta.poner = setAbierto;
    return abierto ? <ImpactView leer={() => actual.leer()} revision={actual.revision} apertura={actual.apertura} sujeto={actual.sujeto} mostrarIds={false}
      onExportar={espias.exportar} onIr={espias.ir} onMapa={espias.mapa} onFicha={espias.ficha} onFichaProceso={espias.proceso} onCatalogo={espias.catalogo}
      onCerrar={() => { espias.cerrar(); setAbierto(false); }} /> : null;
  }
  await act(async () => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  if (esperar) await leido();
  const pintar = async (): Promise<void> => { await act(async () => { raiz.render(<Arnes />); }); };
  return {
    previo, ...espias, actual, pintar,
    async cambiar(nuevo: ProjectDocument): Promise<void> {
      actual.documento = nuevo;
      actual.revision = {};
      await pintar();
    },
    async reabrir(): Promise<void> {
      await act(async () => { abierta.poner(true); });
      await leido();
    },
  };
}

/** Every subject of the fixture: the objects but positions and persons, and the processes. */
const sujetos = (d: ProjectDocument): SujetoImpacto[] => [
  ...(d.catalog ?? []).filter((o) => o.type !== 'person' && o.type !== 'position').map((o) => ({ type: o.type as string, id: o.id })),
  ...processesOf(d).map((p) => ({ type: 'process', id: p.id! })),
];

describe('list (RM-06 § 6.4)', () => {
  it('shows the rows of impactReport for every subject of the fixture', async () => {
    const todos = sujetos(hotel);
    expect(todos.filter((s) => s.type === 'process')).toHaveLength(4);
    for (const sujeto of todos) {
      const r = await informeDe(hotel, sujeto);
      const montaje = await montar(hotel, sujeto);
      const donde = `${sujeto.type}/${sujeto.id}`;
      expect(texto(dialogo().querySelector('h2')), donde).toBe(F.tituloDe(r.subject.name));
      if (r.objects.length + r.elements.length + r.processes.length + r.maps.length === 0) {
        expect(texto(dialogo().querySelector('.impacto-nada')), donde).toBe(F.nada(r.processesRead));
      } else {
        const nombres = {
          objects: r.objects.map((o) => [o.distance, o.name] as const),
          elements: r.elements.map((e) => [e.distance, e.processLevel ? T.registroRiesgos.elProceso : e.elementName || e.element] as const),
          processes: r.processes.map((p) => [p.distance, p.name] as const),
          maps: r.maps.map((m) => [m.distance, `${m.mapName} › ${m.nodeName}`] as const),
        };
        for (const [grupo, esperados] of Object.entries(nombres)) {
          for (const parte of ['direct', 'indirect'] as const) {
            const de = esperados.filter(([d]) => (d === 1) === (parte === 'direct')).map(([, n]) => n);
            expect(filas(grupo, parte).map((li) => texto(abre(li))), `${donde} ${grupo} ${parte}`).toEqual(de);
          }
        }
      }
      await pulsar(boton(T.fichaProceso.cerrar));
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
      montaje.cerrar.mockClear();
    }
  }, 60_000);

  it('Front office: counts by group and reach, reasons in words, persons never', async () => {
    await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    const cuenta = (g: string): number[] => [filas(g).length, filas(g, 'direct').length];
    expect([cuenta('objects'), cuenta('elements'), cuenta('processes'), cuenta('maps')]).toEqual([[8, 2], [4, 0], [2, 0], [2, 0]]);
    expect(texto(seccion('objects').querySelector('h3'))).toBe(`${F.grupos.objects}8`);
    expect(texto(dialogo())).toContain(F.sinPersonas);
    expect(filas('objects', 'direct').map((li) => texto(li.querySelector('.impacto-motivo'))).every((m) => m.startsWith('through Front office, its '))).toBe(true);
    expect(filas('objects', 'direct').map((li) => texto(li.querySelector('.impacto-motivo')))).toEqual(['through Front office, its parent unit', 'through Front office, its unit']);
    expect(filas('elements').map((li) => texto(li.querySelector('.impacto-motivo'))).join('|')).toContain('2 steps away');
    expect(dialogo().querySelector('input')).toBeNull();
  });

  it('Archive with billing calling back: both calls are under Cycles', async () => {
    const d = conProceso(hotel, 'archive', (xml) => xml.replace('</bpmn:process>', '<bpmn:callActivity id="Call_Back" calledElement="Process_Billing" /></bpmn:process>'));
    await montar(d, { type: 'process', id: idDe(d, 'archive') });
    expect(filas('cycles').map(texto)).toEqual(['Billing calls Archive (Call_Archive)', 'Archive calls Billing (Call_Back)']);
    await pulsar(boton(F.arbol));
    const cortados = items().filter((li) => li.dataset['tipo'] === 'cycle');
    expect(cortados.map((li) => texto(li.querySelector('.ficha-marca')))).toEqual([F.cortado('Archive')]);
    expect(cortados[0]!.hasAttribute('aria-expanded')).toBe(false);
  });

  it('an unreadable process is said before the lists, and Fax gateway says both things', async () => {
    const roto = conProceso(hotel, 'archive', (xml) => xml.replace('<bpmn:endEvent id="End_1">', '<bpmn:endEvent id="Start_1">'));
    await montar(roto, { type: 'system', id: PROPERTY_SYSTEM });
    const aviso = seccion('unreadable');
    expect(texto(aviso)).toContain(F.parcial(1));
    expect(texto(aviso)).toContain('Archive');
    expect(texto(aviso)).toContain('Start_1');
    expect(aviso.compareDocumentPosition(seccion('objects')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
    await montar(roto, { type: 'system', id: FAX_GATEWAY });
    expect(texto(dialogo().querySelector('.impacto-nada'))).toBe('Nothing found in 3 processes.');
    expect(texto(seccion('unreadable'))).toContain('1 process could not be read');
    expect(dialogo().querySelector('[data-seccion="objects"]')).toBeNull();
  });

  it('counts the unresolved calls, and the ambiguous ones, before the lists', async () => {
    await montar(hotel, { type: 'unit', id: NIGHT_CLEANING });
    expect(texto(dialogo().querySelector('.impacto-limite'))).toBe(F.sinResolver(1));
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
    // Archive declares the id of Billing too: who calls it could also call Billing.
    const doble = conProceso(hotel, 'archive', (xml) => xml.replace('<bpmn:process id="Process_Archive"', '<bpmn:process id="Process_Billing" isExecutable="false" /><bpmn:process id="Process_Archive"'));
    const sujeto = { type: 'process', id: idDe(doble, 'archive') };
    const { ambiguousCalls } = await informeDe(doble, sujeto);
    expect(ambiguousCalls).toBeGreaterThan(0);
    await montar(doble, sujeto);
    expect(texto(dialogo().querySelector('.ficha-cuerpo'))).toContain(F.ambiguas(ambiguousCalls));
  });

  it('unit `constructor` finds nothing; risk `constructor` finds 1 task, 4 processes and 5 map nodes', async () => {
    await montar(hotel, { type: 'unit', id: NIGHT_CLEANING });
    expect(texto(dialogo().querySelector('.impacto-nada'))).toBe('Nothing found in 4 processes.');
    for (const d of desmontar.splice(0)) d();
    document.body.replaceChildren();
    await montar(hotel, { type: 'risk', id: ARCHIVE_LOST });
    expect([filas('elements').length, filas('processes').length, filas('maps').length]).toEqual([1, 4, 5]);
  });

  it('draws 200 rows at a time and always says the total', async () => {
    const catalog: CatalogObject[] = [
      { type: 'unit', id: 'u', name: 'U', revision: 1 },
      ...Array.from({ length: 450 }, (_, i): CatalogObject => ({ type: 'role', id: `r${i}`, name: `Role ${String(i).padStart(3, '0')}`, revision: 1, unitRef: 'u' })),
    ];
    await montar({ ...hotel, catalog }, { type: 'unit', id: 'u' });
    expect(filas('objects')).toHaveLength(200);
    expect(texto(seccion('objects').querySelector('h3'))).toBe(`${F.grupos.objects}450`);
    await pulsar(boton(T.fichaProceso.mas(200, 450)));
    expect(filas('objects')).toHaveLength(400);
    expect(document.activeElement).toBe(abre(filas('objects')[200]!));
    await pulsar(boton(F.arbol));
    expect(items()).toHaveLength(200);
    expect(texto(dialogo())).toContain(F.filasDelArbol(1, 200, 451));
    await act(async () => { items()[0]!.focus(); });
    await tecla('End');
    expect(items().length).toBeLessThanOrEqual(200);
    expect(texto(document.activeElement)).toContain('Role 449');
    expect(document.activeElement!.getAttribute('aria-setsize')).toBe('450');
    expect(document.activeElement!.getAttribute('aria-posinset')).toBe('450');
    await tecla('Home');
    expect(texto(document.activeElement)).toContain('U');
    await pulsar(boton(F.siguientes));
    expect(texto(dialogo())).toContain(F.filasDelArbol(201, 400, 451));
    await pulsar(boton(F.anteriores));
    expect(texto(dialogo())).toContain(F.filasDelArbol(1, 200, 451));
  });
});

describe('rows open their source', () => {
  it('names an element row after its process too: «The process» or a task name repeats from one to another', async () => {
    const sujeto = { type: 'unit', id: FRONT_OFFICE };
    await montar(hotel, sujeto);
    const r = await informeDe(hotel, sujeto);
    const nombres = filas('elements').map((li) => abre(li).getAttribute('aria-label'));
    expect(nombres).toContain(T.fichaProceso.irA(T.registroRiesgos.elProceso, 'Check-in'));
    expect(new Set(nombres).size).toBe(r.elements.length);
  });

  it('a task goes to the canvas and a map node to its map, closing the view', async () => {
    const m = await montar(hotel, { type: 'system', id: PROPERTY_SYSTEM });
    await pulsar(abre(filas('elements')[0]!));
    expect(m.ir).toHaveBeenCalledWith({ tipo: 'elemento', slug: 'check-in', element: 'Task_Verify', nombre: 'Verify booking', delProceso: false });
    expect(dialogo()).toBeNull();
    await m.reabrir();
    const r = await informeDe(hotel, { type: 'system', id: PROPERTY_SYSTEM });
    await pulsar(abre(filas('maps')[0]!));
    expect(m.mapa).toHaveBeenCalledWith(r.maps[0]!.map, r.maps[0]!.node);
    expect(dialogo()).toBeNull();
  });

  it('a process asks for its card and an object for its card, over the view; without a card, the catalog panel', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    await pulsar(abre(filas('processes')[0]!));
    expect(m.proceso).toHaveBeenCalledWith(expect.any(String), true);
    const conFicha = filas('objects').find((li) => abre(li).title.startsWith(T.fichaObjeto.abrirFicha('')))!;
    await pulsar(abre(conFicha));
    expect(m.ficha).toHaveBeenCalledWith(expect.objectContaining({ id: expect.any(String) }), true);
    expect(dialogo()).not.toBeNull();
    const sinFicha = filas('objects').find((li) => abre(li).title.endsWith(' in the catalog'))!;
    await pulsar(abre(sinFicha));
    expect(m.catalogo).toHaveBeenCalledTimes(1);
    expect(dialogo()).toBeNull();
  });
});

describe('export (RM-06 § 6.8)', () => {
  it('saves the bytes of the engine', async () => {
    const sujeto = { type: 'unit', id: FRONT_OFFICE };
    const m = await montar(hotel, sujeto);
    const r = await informeDe(hotel, sujeto);
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    await pulsar(boton(T.sipoc.exportarCsv));
    expect(m.exportar.mock.calls[0]).toEqual(['xlsx', impactReportWorkbook(r, { locale: 'en' }).bytes, 'Front office']);
    expect(m.exportar.mock.calls[1]).toEqual(['csv', impactReportCsv(r, { locale: 'en' }).text, 'Front office']);
  });

  it('says nothing when the person cancels the save dialog', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    m.exportar.mockResolvedValueOnce(false);
    await pulsar(boton(T.sipoc.exportarCsv));
    expect(m.exportar).toHaveBeenCalledTimes(1);
    expect(texto(dialogo().querySelector('.impacto-aviso'))).toBe('');
  });

  it('says why a file was not saved, and is off until a changed repository is read again', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    m.exportar.mockResolvedValueOnce('disk full');
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    expect(texto(dialogo().querySelector('.impacto-aviso'))).toBe(F.errorExportar('disk full'));
    const nuevo = { ...hotel, catalog: hotel.catalog!.map((o) => (o.id === FRONT_OFFICE ? { ...o, name: 'Front desk' } : o)) };
    await m.cambiar(nuevo);
    await vi.waitFor(() => expect(texto(dialogo().querySelector('h2'))).toBe(F.tituloDe('Front desk')));
    expect(boton(T.fichaProceso.exportarXlsx).disabled).toBe(false);
  });

  for (const persona of [BEN_CARTER, PERSON_SUPPLIER]) {
    it(`no person's name or id on screen or in the files (leaky hotel, ${persona})`, async () => {
      const d = await leakyHotelRepository(persona);
      const nombres = (d.catalog ?? []).flatMap((o) => (o.type === 'person' ? [o.name, o.id] : []));
      expect(nombres).toContain(persona);
      for (const sujeto of sujetos(d)) {
        const m = await montar(d, sujeto);
        const visto = [dialogo().innerHTML];
        if (boton(F.arbol) !== undefined && dialogo().querySelector('.impacto-nada') === null) {
          await pulsar(boton(F.arbol));
          visto.push(dialogo().innerHTML);
        }
        await pulsar(boton(T.fichaProceso.exportarXlsx));
        await pulsar(boton(T.sipoc.exportarCsv));
        const [xlsx, csv] = m.exportar.mock.calls.map((c) => c[1]);
        visto.push(csv as string, ...Object.values(unzipSync(xlsx as Uint8Array)).map((b) => strFromU8(b)));
        for (const nombre of [...nombres, 'person-ben-carter', 'Ben Carter']) {
          expect(visto.filter((t) => t.includes(nombre)), `${sujeto.type}/${sujeto.id} ${nombre}`).toEqual([]);
        }
        for (const x of desmontar.splice(0)) x();
        document.body.replaceChildren();
      }
    }, 60_000);
  }
});

describe('tree by keyboard', () => {
  it('has the roles of a tree and moves with the arrows, Home and End', async () => {
    await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    await pulsar(boton(F.arbol));
    expect(boton(F.arbol).getAttribute('aria-pressed')).toBe('true');
    expect(dialogo().querySelector('[role="tree"]')!.getAttribute('aria-labelledby')).toBe(dialogo().querySelector('h2')!.id);
    const total = items().length;
    expect(items().filter((li) => li.tabIndex === 0)).toEqual([items()[0]]);
    expect(items()[0]!.getAttribute('aria-level')).toBe('1');
    expect(texto(dialogo().querySelector('[role="tree"]'))).toContain(F.masVias(1));
    await act(async () => { items()[0]!.focus(); });
    await tecla('ArrowDown');
    expect(document.activeElement).toBe(items()[1]);
    await tecla('ArrowUp');
    expect(document.activeElement).toBe(items()[0]);
    await tecla('End');
    expect(document.activeElement).toBe(items()[total - 1]);
    await tecla('Home');
    expect(document.activeElement).toBe(items()[0]);
    await tecla('ArrowLeft');
    expect(items()).toHaveLength(1);
    expect(items()[0]!.getAttribute('aria-expanded')).toBe('false');
    await tecla('ArrowRight');
    expect(items()).toHaveLength(total);
    await tecla('ArrowRight');
    expect(document.activeElement).toBe(items()[1]);
    // To the parent from a leaf.
    await tecla('End');
    await tecla('ArrowLeft');
    expect(Number(document.activeElement!.getAttribute('aria-level'))).toBeLessThan(Number(items()[total - 1]!.getAttribute('aria-level')));
    expect(dialogo().querySelectorAll('[role="treeitem"] button:not([tabindex="-1"])')).toHaveLength(0);
  });

  it('Enter opens the item', async () => {
    const m = await montar(hotel, { type: 'system', id: PROPERTY_SYSTEM });
    await pulsar(boton(F.arbol));
    const tarea = items().find((li) => li.dataset['tipo'] === 'element')!;
    await act(async () => { tarea.focus(); });
    await tecla('Enter');
    expect(m.ir).toHaveBeenCalledWith(expect.objectContaining({ element: 'Task_Verify' }));
  });
});

describe('dialog, focus and languages', () => {
  it('Esc closes and returns the focus to what opened it; Spanish', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    expect(abiertos()).toBe(1);
    act(() => { setLocale('es'); });
    await vi.waitFor(() => expect(texto(dialogo().querySelector('h2'))).toBe(ES.impacto.tituloDe('Front office')));
    expect(texto(dialogo())).toContain(ES.impacto.sinPersonas);
    expect(texto(seccion('objects'))).toContain('por Front office, su unidad superior');
    await escape(dialogo());
    expect(m.cerrar).toHaveBeenCalled();
    expect(document.activeElement).toBe(m.previo);
  });

  it('closing while it computes stops the work', async () => {
    let soltar!: (l: { documento: ProjectDocument }) => void;
    const lenta = new Promise<{ documento: ProjectDocument }>((r) => { soltar = r; });
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE }, { esperar: false, leer: () => lenta });
    expect(texto(dialogo())).toContain(F.pendiente);
    await pulsar(boton(T.fichaProceso.cerrar));
    // A document that would throw if it were read.
    const trampa = new Proxy(hotel, { get: () => { throw new Error('read after close'); } });
    await act(async () => { soltar({ documento: trampa }); await new Promise((r) => setTimeout(r, 20)); });
    expect(m.cerrar).toHaveBeenCalled();
    expect(dialogo()).toBeNull();
  });

  it('a subject that is not in the repository says why', async () => {
    await montar(hotel, { type: 'system', id: 'nothing' });
    expect(texto(dialogo().querySelector('[role="alert"]'))).toContain(F.error(''));
  });
});

describe('the buttons of the other dialogs', () => {
  async function pintar(que: (cerrar: () => void, abrir: () => void) => React.JSX.Element): Promise<void> {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    function Arnes(): React.JSX.Element {
      const [impacto, setImpacto] = useState(false);
      return <>
        {que(() => setImpacto(false), () => setImpacto(true))}
        {impacto && <ImpactView leer={async () => ({ documento: hotel })} sujeto={{ type: 'system', id: PROPERTY_SYSTEM }} mostrarIds={false}
          onExportar={async () => null} onIr={() => {}} onMapa={() => {}} onFicha={() => {}} onFichaProceso={() => {}} onCatalogo={() => {}} onCerrar={() => setImpacto(false)} />}
      </>;
    }
    await act(async () => { raiz.render(<Arnes />); });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  }

  /** Presses «Impact» in `anfitrion`, checks there is one modal, and Esc gives the focus back to the button. */
  async function idaYVuelta(anfitrion: () => HTMLDialogElement): Promise<void> {
    await vi.waitFor(() => expect(boton(F.abrir, anfitrion())?.disabled).toBe(false));
    // The object card focuses its heading when its content arrives.
    if (anfitrion().classList.contains('ficha-de-objeto')) await vi.waitFor(() => expect(anfitrion().querySelector('.ficha-seccion')).not.toBeNull());
    const b = boton(F.abrir, anfitrion());
    b.focus();
    await pulsar(b);
    await leido();
    expect(abiertos()).toBe(1);
    expect(dialogo().open).toBe(true);
    await escape(dialogo());
    expect(abiertos()).toBe(1);
    expect(anfitrion().open).toBe(true);
    expect(document.activeElement).toBe(b);
  }

  it('the object card', async () => {
    const pedido = { type: 'system', id: PROPERTY_SYSTEM };
    await pintar((_, abrir) => <ObjectCard leer={async () => ({ documento: hotel })} pedido={pedido} mostrarIds={false} tapada={false}
      onExportar={async () => null} onIr={() => {}} onCatalogo={() => 'no'} onImpacto={abrir} onCerrar={() => {}} />);
    await idaYVuelta(() => document.querySelector<HTMLDialogElement>('dialog.ficha-de-objeto')!);
  });

  it('the process card, and without the prop there is no button', async () => {
    await pintar((_, abrir) => <ProcessCard leer={async () => ({ documento: hotel, enLienzo: 'check-in' })} mostrarIds={false}
      onExportar={() => {}} onIr={() => {}} onFicha={() => {}} onImpacto={abrir} onCerrar={() => {}} />);
    await idaYVuelta(() => document.querySelector<HTMLDialogElement>('dialog.ficha:not(.impacto)')!);
    for (const x of desmontar.splice(0)) x();
    document.body.replaceChildren();
    await pintar(() => <ProcessCard leer={async () => ({ documento: hotel, enLienzo: 'check-in' })} mostrarIds={false}
      onExportar={() => {}} onIr={() => {}} onFicha={() => {}} onCerrar={() => {}} />);
    expect(boton(F.abrir, document.body)).toBeUndefined();
  });

  it('the catalog panel keeps what was typed, and offers nothing for a person or a position', async () => {
    const onImpacto = vi.fn<(o: CatalogObject) => void>();
    const panel = (abrir: (o: CatalogObject) => void, objeto: string): React.JSX.Element => <CatalogPanel
      catalogo={{ conCatalogo: true, objetos: hotel.catalog!, crear: async () => null, adoptar: async () => null }} indice="pending" procesos={[]} objeto={objeto}
      actualizar={async () => null} eliminar={async () => null} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onImpacto={abrir} onCerrar={() => {}} />;
    await pintar((_, abrir) => panel((o) => { onImpacto(o); abrir(); }, `system/${PROPERTY_SYSTEM}`));
    const anfitrion = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog:not(.impacto)')!;
    const nuevo = anfitrion().querySelector<HTMLInputElement>('input:not([type="search"])')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nuevo, 'Half typed');
      nuevo.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await idaYVuelta(anfitrion);
    expect(onImpacto).toHaveBeenCalledWith(expect.objectContaining({ id: PROPERTY_SYSTEM }));
    expect(anfitrion().querySelector<HTMLInputElement>('input:not([type="search"])')!.value).toBe('Half typed');
    for (const tipo of ['person', 'position']) {
      for (const x of desmontar.splice(0)) x();
      document.body.replaceChildren();
      const o = hotel.catalog!.find((c) => c.type === tipo)!;
      await pintar(() => panel(() => {}, `${tipo}/${o.id}`));
      expect(boton(F.abrir, document.body), tipo).toBeUndefined();
    }
  });

  for (const [nombre, anfitrion] of [['a card', 'ficha'], ['the catalog panel', 'catalogo']] as const) {
    it(`opened over ${nombre}, a row that opens a card closes the view first and says so`, async () => {
      const abajo = document.createElement('dialog');
      abajo.className = anfitrion;
      abajo.open = true;
      document.body.append(abajo);
      const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
      await pulsar(abre(filas('processes')[0]!));
      expect(m.proceso).toHaveBeenCalledWith(expect.any(String), false);
      expect(m.cerrar).toHaveBeenCalledTimes(1);
      expect(dialogo()).toBeNull();
      await m.reabrir();
      await pulsar(abre(filas('objects').find((li) => abre(li).title.startsWith(T.fichaObjeto.abrirFicha('')))!));
      expect(m.ficha).toHaveBeenCalledWith(expect.anything(), false);
      expect(dialogo()).toBeNull();
    });
  }

  it('the panel asked to leave for a row says what is pending, and leaves when asked again', async () => {
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const salir: { current: (() => Promise<boolean>) | null } = { current: null };
    const cerrado = vi.fn();
    const escala: CatalogObject = { type: 'risk-scale', id: 'risk-scale-s', name: 'Scale S', revision: 1, ...T.catalogo.escalaPorDefecto };
    await act(async () => {
      raiz.render(<CatalogPanel catalogo={{ conCatalogo: true, objetos: [escala], crear: async () => null, adoptar: async () => null }} indice="pending" procesos={[]} objeto="risk-scale/risk-scale-s"
        actualizar={async () => null} eliminar={async () => null} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onCerrar={cerrado} salir={salir} />);
    });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    const nuevo = contenedor.querySelector<HTMLInputElement>(`input[aria-label="${T.catalogo.panel.escala.nuevoProbabilidad}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(nuevo, 'Sixth');
      nuevo.dispatchEvent(new Event('input', { bubbles: true }));
    });
    let salio: boolean | undefined;
    // As a card that was over it leaves it: closed.
    contenedor.querySelector('dialog')!.close();
    await act(async () => { salio = await salir.current!(); });
    expect([salio, cerrado.mock.calls.length, contenedor.querySelector('dialog')!.open]).toEqual([false, 0, true]);
    expect(texto(contenedor)).toContain(T.catalogo.panel.sinGuardar(T.catalogo.panel.escala.probabilidad, 'Scale S'));
    await act(async () => { salio = await salir.current!(); });
    expect([salio, cerrado.mock.calls.length]).toEqual([true, 1]);
  });

  it('a card or panel opened over a report offers no other one', async () => {
    await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    const raiz = createRoot(contenedor);
    const pedido = { type: 'system', id: PROPERTY_SYSTEM };
    await act(async () => {
      raiz.render(<>
        <ObjectCard leer={async () => ({ documento: hotel })} pedido={pedido} mostrarIds={false} tapada={false} onExportar={async () => null}
          onIr={() => {}} onCatalogo={() => 'no'} onImpacto={() => {}} onCerrar={() => {}} />
        <ProcessCard leer={async () => ({ documento: hotel, enLienzo: 'check-in' })} mostrarIds={false} onExportar={() => {}} onIr={() => {}} onFicha={() => {}} onImpacto={() => {}} onCerrar={() => {}} />
        <CatalogPanel catalogo={{ conCatalogo: true, objetos: hotel.catalog!, crear: async () => null, adoptar: async () => null }} indice="pending" procesos={[]} objeto={`system/${PROPERTY_SYSTEM}`}
          actualizar={async () => null} eliminar={async () => null} puedeDeshacer={false} onDeshacer={() => {}} onIr={() => {}} onImpacto={() => {}} onCerrar={() => {}} />
      </>);
    });
    desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
    await vi.waitFor(() => expect(contenedor.querySelector('.ficha-seccion')).not.toBeNull());
    expect([...contenedor.querySelectorAll('button')].filter((b) => b.textContent === F.abrir)).toEqual([]);
  });

});

describe('nothing of another report, document or read stays', () => {
  const muchos = (): ProjectDocument => ({
    ...hotel,
    catalog: [
      { type: 'unit', id: 'u', name: 'U', revision: 1 }, { type: 'unit', id: 'v', name: 'V', revision: 1 },
      ...['u', 'v'].flatMap((u) => Array.from({ length: 450 }, (_, i): CatalogObject => ({ type: 'role', id: `${u}${i}`, name: `Role ${u} ${String(i).padStart(3, '0')}`, revision: 1, unitRef: u }))),
    ],
  });

  it('a new subject starts with 200 rows, everything open and the root current', async () => {
    const m = await montar(muchos(), { type: 'unit', id: 'u' });
    await pulsar(boton(T.fichaProceso.mas(200, 450)));
    await pulsar(boton(F.arbol));
    await act(async () => { items()[0]!.focus(); });
    await tecla('ArrowLeft');
    expect(items()).toHaveLength(1);
    m.actual.sujeto = { type: 'unit', id: 'v' };
    await m.pintar();
    await vi.waitFor(() => expect(texto(dialogo().querySelector('h2'))).toBe(F.tituloDe('V')));
    expect(items()).toHaveLength(200);
    expect(items()[0]!.tabIndex).toBe(0);
    await pulsar(boton(F.lista));
    expect(filas('objects')).toHaveLength(200);
  });

  it('an export that fails late is not said under another report', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    let fallar!: (motivo: string) => void;
    m.exportar.mockImplementationOnce(() => new Promise((r) => { fallar = r; }));
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    m.actual.sujeto = { type: 'system', id: PROPERTY_SYSTEM };
    await m.pintar();
    await vi.waitFor(() => expect(texto(dialogo().querySelector('h2'))).toBe(F.tituloDe('Property system')));
    await act(async () => { fallar('disk full'); });
    expect(texto(dialogo().querySelector('.impacto-aviso'))).toBe('');
  });

  it('the rows of another opened document are not shown while the new one is read', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    m.actual.leer = () => new Promise(() => {});
    m.actual.apertura = 1;
    await m.pintar();
    expect(dialogo().querySelector('[data-seccion="objects"]')).toBeNull();
    expect(texto(dialogo())).toContain(F.pendiente);
  });

  it('both exports are off while a changed repository is read, and a failed read leaves no rows', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    let fallar!: (e: Error) => void;
    m.actual.leer = () => new Promise((_, no) => { fallar = no; });
    await m.cambiar(hotel);
    expect([boton(T.fichaProceso.exportarXlsx).disabled, boton(T.sipoc.exportarCsv).disabled]).toEqual([true, true]);
    await act(async () => { fallar(new Error('gone')); });
    expect(texto(dialogo().querySelector('[role="alert"]'))).toBe(F.error('gone'));
    expect(dialogo().querySelector('[data-seccion="objects"]')).toBeNull();
    expect(boton(T.sipoc.exportarCsv).disabled).toBe(true);
  });

  it('a double click, or a second one while a file is saved, saves one file', async () => {
    const m = await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    let guardado!: (r: null) => void;
    m.exportar.mockImplementationOnce(() => new Promise((r) => { guardado = r; }));
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    await pulsar(boton(T.sipoc.exportarCsv));
    expect(m.exportar).toHaveBeenCalledTimes(1);
    await act(async () => { guardado(null); });
    await act(async () => { boton(T.sipoc.exportarCsv).dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); });
    expect(m.exportar).toHaveBeenCalledTimes(1);
  });

  it('closing while the models are read reads no other one', async () => {
    // Every pause yields: the clock moves 100 ms at each look.
    let ahora = 0;
    const reloj = vi.spyOn(performance, 'now').mockImplementation(() => (ahora += 100));
    const leidos: string[] = [];
    const procesos = processesOf(hotel);
    const vigilado = withProcesses(hotel, procesos.map((p, i) => {
      const { xml } = p.model;
      return { ...p, model: { ...p.model, get xml(): string {
        leidos.push(p.slug);
        if (i === 0 && dialogo() !== null) boton(T.fichaProceso.cerrar).click();
        return xml;
      } } };
    }), { repository: true });
    leidos.length = 0;
    const m = await montar(vigilado, { type: 'unit', id: FRONT_OFFICE }, { esperar: false });
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    reloj.mockRestore();
    expect(m.cerrar).toHaveBeenCalled();
    expect(new Set(leidos)).toEqual(new Set([procesos[0]!.slug]));
  });
});

describe('words and cycles', () => {
  it('a process reached by its elements says them plainly', async () => {
    await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    const motivos = filas('processes').map((li) => texto(li.querySelector('.impacto-motivo')));
    expect(motivos[0]).toContain(`${F.porElProceso}; through its elements: `);
    expect(motivos[1]).toContain('through its element Close the stay');
  });

  it('a process by its slug is the same report', async () => {
    await montar(hotel, { type: 'process', id: 'archive' });
    expect(texto(dialogo().querySelector('h2'))).toBe(F.tituloDe('Archive'));
  });

  it('a unit that is its own parent is found, and cut as going back to itself', async () => {
    await montar({ ...hotel, catalog: [{ type: 'unit', id: 'u', name: 'Loop', revision: 1, parentRef: 'u' }] }, { type: 'unit', id: 'u' });
    expect(dialogo().querySelector('.impacto-nada')).toBeNull();
    expect(filas('cycles').map(texto)).toEqual([F.cicloObjeto.unit('Loop', 'Loop')]);
    expect(filas('objects')).toHaveLength(0);
    expect(texto(seccion('objects'))).toBe(`${F.grupos.objects}0`);
    await pulsar(boton(F.arbol));
    expect(items().map((li) => texto(li.querySelector('.ficha-marca')))).toEqual(['', F.cortadoMismo]);
  });

  it('never shows a person written as the type of a responsibility', async () => {
    const d = conProceso(await leakyHotelRepository(BEN_CARTER), 'check-in', (xml) => xml.replace(/<lila:responsibility type="R"/g, `<lila:responsibility type="${BEN_CARTER}"`));
    const m = await montar(d, { type: 'system', id: PROPERTY_SYSTEM });
    const roles = (d.catalog ?? []).filter((o) => o.type === 'role');
    for (const role of roles) {
      m.actual.sujeto = { type: 'role', id: role.id };
      await m.pintar();
      await leido();
      expect(dialogo().innerHTML).not.toContain(BEN_CARTER);
    }
    expect(roles.length).toBeGreaterThan(0);
  });
});

describe('tree: mouse, browser keys and the last page', () => {
  it('works from what a click or a return leaves focused, and leaves Alt, Ctrl and Meta alone', async () => {
    await montar(hotel, { type: 'unit', id: FRONT_OFFICE });
    await pulsar(boton(F.arbol));
    await act(async () => { items()[2]!.querySelector('button')!.focus(); });
    expect(document.activeElement).toBe(items()[2]);
    expect(items()[2]!.tabIndex).toBe(0);
    await tecla('ArrowDown');
    expect(document.activeElement).toBe(items()[3]);
    for (const tecleada of [{ key: 'Home', ctrlKey: true }, { key: 'ArrowLeft', altKey: true }, { key: 'End', metaKey: true }]) {
      const e = new KeyboardEvent('keydown', { ...tecleada, bubbles: true, cancelable: true });
      await act(async () => { document.activeElement!.dispatchEvent(e); });
      expect(e.defaultPrevented, tecleada.key).toBe(false);
    }
    expect(document.activeElement).toBe(items()[3]);
  });

  it('End shows a full last page', async () => {
    const catalog: CatalogObject[] = [
      { type: 'unit', id: 'u', name: 'U', revision: 1 },
      ...Array.from({ length: 450 }, (_, i): CatalogObject => ({ type: 'role', id: `r${i}`, name: `Role ${String(i).padStart(3, '0')}`, revision: 1, unitRef: 'u' })),
    ];
    await montar({ ...hotel, catalog }, { type: 'unit', id: 'u' });
    await pulsar(boton(F.arbol));
    await act(async () => { items()[0]!.focus(); });
    await tecla('End');
    expect(items()).toHaveLength(200);
    expect(texto(dialogo())).toContain(F.filasDelArbol(252, 451, 451));
    await pulsar(boton(F.anteriores));
    expect(texto(dialogo())).toContain(F.filasDelArbol(201, 400, 451));
  });
});

describe('maps that show an object, and cycles of systems (#1170, RM-07 § 11.3)', () => {
  const pasarela = { type: 'system', id: PAYMENT_GATEWAY };
  const [checkin, propiedad, pago] = ['Applications › Check-in', 'Applications › Property system', 'Applications › Payment gateway'];
  const nodos = (): string[] => items().filter((li) => li.dataset['tipo'] === 'map').map((li) => texto(li.querySelector('button')));

  it('lists the object rows with map, node and object, direct first; a click or Enter asks for that node', async () => {
    const m = await montar(mapKindsHotel(), pasarela);
    // The engine's order is by file (3, 2, 1 steps); the list splits it by reach, as every group (RM-06 § 6.4).
    expect(filas('maps').map((li) => [texto(abre(li)), texto(li.querySelector('.impacto-motivo'))])).toEqual([
      [pago, F.muestra('Payment gateway')],
      [checkin, `${F.muestraProceso('Check-in')}${F.pasos(3)}`],
      [propiedad, `${F.muestra('Property system')}${F.pasos(2)}`],
    ]);
    await pulsar(abre(filas('maps')[2]!));
    expect(m.mapa.mock.calls).toEqual([[APPLICATIONS_MAP_ID, 'node-pms000000001']]);
    expect(dialogo()).toBeNull();
    await m.reabrir();
    await pulsar(boton(F.arbol));
    expect(nodos()).toEqual([checkin, propiedad, pago]);
    await act(async () => { items().find((li) => texto(li).startsWith(pago!))!.focus(); });
    await tecla('Enter');
    expect(m.mapa.mock.calls[1]).toEqual([APPLICATIONS_MAP_ID, 'node-pay000000001']);
    expect(dialogo()).toBeNull();
  });

  it('two systems that depend on each other: both steps by name, in either language', async () => {
    const d = mapKindsHotel();
    const ciclo = { ...d, catalog: d.catalog!.map((o) => (o.id === PAYMENT_GATEWAY ? { ...o, dependsOnRefs: [PMS] } : o)) };
    await montar(ciclo, pasarela);
    expect(filas('cycles').map(texto)).toEqual([
      F.cicloObjeto.system('Payment gateway', 'Property system'), F.cicloObjeto.system('Property system', 'Payment gateway'),
    ]);
    await pulsar(boton(F.arbol));
    expect(items().some((li) => texto(li).includes(F.cortado('Payment gateway')))).toBe(true);
    await act(async () => { setLocale('es'); });
    await leido();
    await pulsar(boton(ES.impacto.lista));
    await vi.waitFor(() => expect(filas('cycles').map(texto)).toContain(ES.impacto.cicloObjeto.system('Property system', 'Payment gateway')));
  });

  it('exports the object rows with the bytes of the engine', async () => {
    const d = mapKindsHotel();
    const m = await montar(d, pasarela);
    const r = await informeDe(d, pasarela);
    expect(r.maps.filter((f) => f.object !== undefined)).toHaveLength(2);
    await pulsar(boton(T.fichaProceso.exportarXlsx));
    await pulsar(boton(T.sipoc.exportarCsv));
    expect(m.exportar.mock.calls[0]).toEqual(['xlsx', impactReportWorkbook(r, { locale: 'en' }).bytes, 'Payment gateway']);
    expect(m.exportar.mock.calls[1]).toEqual(['csv', impactReportCsv(r, { locale: 'en' }).text, 'Payment gateway']);
  });

  it('a system with the id `constructor` (#762) has its map row', async () => {
    const d = mapKindsHotel();
    const mapa = readMap(APPLICATIONS_MAP_ID, APPLICATIONS_MAP.replaceAll(PAYMENT_GATEWAY, 'constructor'));
    if (!('map' in mapa)) throw new Error(mapa.problem);
    const raro = withMaps({ ...d, catalog: d.catalog!.map((o) => ({ ...o, ...(o.id === PAYMENT_GATEWAY ? { id: 'constructor' } : {}), ...(o.id === PMS ? { dependsOnRefs: ['constructor'] } : {}) })) }, [mapa.map]);
    const m = await montar(raro, { type: 'system', id: 'constructor' });
    expect(filas('maps', 'direct').map((li) => texto(abre(li)))).toEqual([pago]);
    await pulsar(abre(filas('maps', 'direct')[0]!));
    expect(m.mapa).toHaveBeenCalledWith(APPLICATIONS_MAP_ID, 'node-pay000000001');
  });
});
