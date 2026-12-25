// @vitest-environment jsdom
/**
 * Safe delete and adopt-with-rewrite in the catalog panel (#675, RM-01 § 3.4): the real panel over
 * the engine's operations (#672), `catalogDelete.ts` and the undo of #93, on a repository of three
 * processes kept as `App.tsx` keeps it (the canvas is `App.test.tsx`'s and `Modeler.abrir.test.tsx`'s).
 */
import {
  adoptReference,
  createCatalogObject,
  formatVersionOf,
  processesOf,
  updateCatalogObject,
  withCatalog,
  withProcesses,
  type CatalogObject,
  type CatalogOperationResult,
  type MapUse,
  type ProcessUse,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogPanel } from './CatalogPanel';
import { attemptDelete } from './catalogDelete';
import { buildIndex, scanProcesses, type CatalogIndexState, type ProcessScan } from './catalogo';
import { confirmUpgrade } from './catalogUpgrade';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { setLocale } from './i18n';
import { APPLICATIONS_MAP_ID, mapKindsHotel } from '../../../packages/engine/test/project/fixtures/map-kinds-hotel.js';
import type { CatalogoPanel } from './SelectorCatalogo';
import { en as T } from './strings.en';
import { es as ES } from './strings.es';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const P = T.catalogo.panel;
const RECEPTIONIST: CatalogObject = { type: 'role', id: 'role-rec', name: 'Receptionist', revision: 1 };
const AGENT: CatalogObject = { type: 'role', id: 'role-agent', name: 'Front desk agent', revision: 1 };
const TEMP: CatalogObject = { type: 'role', id: 'role-temp', name: 'Temp', revision: 1 };
const RISK: CatalogObject = { type: 'goal', id: 'risk-x', name: 'Overbooking', revision: 1 };

const xml = (task: string, extensions: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" id="D_${task}" targetNamespace="urn:test">
  <bpmn:process id="Process_${task}">
    <bpmn:task id="${task}" name="${task}"><bpmn:extensionElements>${extensions}</bpmn:extensionElements></bpmn:task>
  </bpmn:process>
</bpmn:definitions>`;
const proceso = (slug: string, name: string, task: string, extensions: string) => ({
  slug, name, model: { id: `Process_${task}`, name: 'model.bpmn', xml: xml(task, extensions), revision: 0 }, scenarios: {}, scenarioRevisions: {}, runs: [],
});
const R = '<lila:responsibility type="R" roleRef="role-rec" />';
const PROCESOS = [
  proceso('check-in', 'Check-in', 'Task_Welcome', `${R}<lila:systemRef ref="POS" />`),
  proceso('billing', 'Billing', 'Task_Charge', `${R}<lila:systemRef ref="POS" />`),
  proceso('check-out', 'Check-out', 'Task_Farewell', `${R}<lila:systemRef ref="cashdesk" />`),
];
const repositorio = (catalogo: CatalogObject[], version3 = true): ProjectDocument => {
  const doc = withProcesses({ ...PROCESOS[0]!, version: 1, id: 'hotel', name: 'Hotel' }, PROCESOS);
  return version3 ? withCatalog(doc, catalogo) : doc;
};
const V3 = repositorio([RECEPTIONIST, AGENT, TEMP, RISK]);
const xmlDe = (doc: ProjectDocument): string[] => processesOf(doc).map((p) => p.model.xml);
const revisiones = (doc: ProjectDocument): number[] => processesOf(doc).map((p) => p.model.revision);

interface Montado {
  dialogo: () => HTMLDialogElement;
  doc: () => ProjectDocument;
  ir: ReturnType<typeof vi.fn<(uso: ProcessUse) => void>>;
  /** Waits for the usage index, read again after every change as the app reads it. */
  indexado: () => Promise<void>;
  /** #1045: the project as a reload behind the panel leaves it. */
  recargar: (doc: ProjectDocument) => void;
}

/** Mounts the panel over a whole repository: every operation gets the document with its processes, as #675 needs. */
function montar(inicial: ProjectDocument, opciones: { preguntar?: (q: { appVersion: string }) => Promise<boolean>; adopcion?: { type: 'system'; id: string }; mapas?: boolean; mapa?: (uso: MapUse) => void } = {}): Montado {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  const ir = vi.fn<(uso: ProcessUse) => void>();
  let ultimo = inicial;
  let poner: (doc: ProjectDocument) => void = () => {};
  let pendiente: Promise<unknown> = Promise.resolve();
  function Arnes(): React.JSX.Element | null {
    const [doc, setDoc] = useState(inicial);
    poner = setDoc;
    const [leidos, setLeidos] = useState<readonly ProcessScan[] | 'pending'>('pending');
    const [entrada, setEntrada] = useState<CatalogUndoEntry | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [abierto, setAbierto] = useState(true);
    useEffect(() => {
      let vigente = true;
      pendiente = scanProcesses(processesOf(doc).map((p) => ({ slug: p.slug, xml: p.model.xml })), new Map()).then((e) => { if (vigente) act(() => setLeidos(e)); });
      return () => { vigente = false; };
    }, [doc]);
    async function cambiar(operar: (d: ProjectDocument) => CatalogOperationResult | Promise<CatalogOperationResult>): Promise<CatalogObject | null> {
      setError(null);
      try {
        const resultado = await confirmUpgrade(await operar(doc), '1.0.2', opciones.preguntar ?? nunca);
        if (resultado === null) return null;
        setDoc(resultado.document);
        setEntrada(recordCatalogChange(doc, resultado));
        return resultado.object;
      } catch (e) {
        setError(T.catalogo.error(e instanceof Error ? e.message : String(e)));
        return null;
      }
    }
    const catalogo: CatalogoPanel = {
      objetos: doc.catalog ?? [],
      conCatalogo: formatVersionOf(doc) === 3,
      crear: (tipo, nombre) => cambiar((d) => createCatalogObject(d, { type: tipo, name: nombre })),
      adoptar: (tipo, id) => cambiar((d) => adoptReference(d, { type: tipo, ref: id })),
    };
    const indice: CatalogIndexState = typeof leidos === 'string' ? leidos : buildIndex(doc.catalog ?? [], leidos);
    ultimo = doc;
    if (!abierto) return null;
    return <CatalogPanel
      catalogo={catalogo}
      indice={indice}
      procesos={PROCESOS}
      documento={opciones.mapas === true ? doc : undefined}
      error={error}
      adopcion={opciones.adopcion}
      actualizar={(objeto, campos) => cambiar((d) => updateCatalogObject(d, { ...campos, id: objeto.id, type: objeto.type, baseRevision: objeto.revision }))}
      eliminar={async (objeto, como, visto) => {
        let usos: Awaited<ReturnType<typeof attemptDelete>> | undefined;
        const borrado = await cambiar(async (d) => {
          usos = await attemptDelete(d, objeto, como, visto);
          if (usos.state !== 'deleted') return { document: d, object: objeto, changed: false, change: { created: [], updated: [], deleted: [], processes: [], wouldUpgrade: false } };
          return usos.result;
        });
        return usos === undefined ? null : usos.state !== 'deleted' ? usos : borrado === null ? null : 'deleted';
      }}
      puedeDeshacer={entrada !== null}
      onDeshacer={() => { if (entrada !== null) { setDoc(undoCatalogChange(doc, entrada)); setEntrada(null); } }}
      onIr={ir}
      {...(opciones.mapa === undefined ? {} : { documento: doc, onMapa: opciones.mapa })}
      onCerrar={() => setAbierto(false)}
    />;
  }
  act(() => { raiz.render(<Arnes />); });
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return {
    dialogo: () => contenedor.querySelector('dialog.catalogo')!,
    doc: () => ultimo,
    ir,
    recargar: (doc) => { act(() => { poner(doc); }); },
    indexado: async () => { await act(async () => { await pendiente; }); },
  };
}

const desmontar: Array<() => void> = [];
const nunca = vi.fn().mockRejectedValue(new Error('no question expected'));
beforeEach(() => {
  setLocale('en');
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { for (const d of desmontar.splice(0)) d(); document.body.replaceChildren(); });

const boton = (raiz: ParentNode, texto: string): HTMLButtonElement => {
  const encontrado = [...raiz.querySelectorAll('button')].find((b) => b.textContent === texto);
  if (encontrado === undefined) throw new Error(`no button «${texto}»`);
  return encontrado;
};
const porEtiqueta = <E extends HTMLElement = HTMLButtonElement>(raiz: ParentNode, etiqueta: string): E => {
  const encontrado = raiz.querySelector<E>(`[aria-label="${etiqueta}"]`);
  if (encontrado === null) throw new Error(`no control «${etiqueta}»`);
  return encontrado;
};
async function pulsar(b: HTMLElement): Promise<void> {
  await act(async () => { b.click(); });
  // The operation is asynchronous (it reads every process): let it land.
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
}
async function elegir(d: HTMLElement, nombre: string): Promise<void> {
  await pulsar([...d.querySelectorAll<HTMLButtonElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre)!);
}
const nombres = (d: HTMLElement): string[] => [...d.querySelectorAll('.catalogo-objeto .nombre')].map((n) => n.textContent!);
const rechazo = (d: HTMLElement): HTMLElement | null => d.querySelector<HTMLElement>('.catalogo-en-uso');
const usosDelRechazo = (d: HTMLElement): HTMLButtonElement[] => [...rechazo(d)!.querySelectorAll<HTMLButtonElement>('.catalogo-uso')];
function teclear(input: HTMLInputElement, texto: string): void {
  act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function tecla(el: HTMLElement, key: string): Promise<void> {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
}
const USO = (procesoNombre: string, tarea: string): string => P.usoProceso(procesoNombre, tarea, P.relaciones['responsibility:R']);

describe('catalog panel: safe delete (#675)', () => {
  it('deleting an unused role removes it; «Undo last catalog change» brings it back', async () => {
    const { dialogo, doc, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Temp');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Temp')));
    expect(nombres(dialogo())).not.toContain('Temp');
    expect(doc().catalog!.map((o) => o.id)).not.toContain('role-temp');
    expect(rechazo(dialogo())).toBeNull();
    // Nothing is selected any more, and the focus is not lost with the button that went away.
    expect(dialogo().textContent).toContain(P.elige);
    expect(document.activeElement).toBe(porEtiqueta(dialogo(), P.buscar));
    expect(xmlDe(doc())).toEqual(xmlDe(V3));

    await pulsar(boton(dialogo(), T.catalogo.deshacer));
    expect(nombres(dialogo())).toContain('Temp');
    expect(doc().catalog).toEqual(V3.catalog);
  });

  it('deleting «Receptionist», used in three processes, is refused: it lists the three uses and each one goes to its task', async () => {
    const { dialogo, doc, ir, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));

    expect(doc()).toBe(V3); // Refused: nothing changed, and there is nothing to undo.
    expect(boton(dialogo(), T.catalogo.deshacer).disabled).toBe(true);
    expect(nombres(dialogo())).toContain('Receptionist');
    const grupo = rechazo(dialogo())!;
    expect(grupo.getAttribute('role')).toBe('group');
    expect(grupo.getAttribute('aria-label')).toBe(P.enUsoGrupo('Receptionist'));
    expect(grupo.querySelector('[role="alert"]')!.textContent).toBe(P.enUso('Receptionist', 3));
    expect(usosDelRechazo(dialogo()).map((b) => b.textContent)).toEqual([USO('Check-in', 'Task_Welcome'), USO('Billing', 'Task_Charge'), USO('Check-out', 'Task_Farewell')]);
    // The two ways out and Cancel; no forced delete. Replacing waits for an object to be picked.
    expect([...grupo.querySelectorAll('.acciones button')].map((b) => b.textContent)).toEqual([P.reemplazarYBorrar, P.quitarYBorrar, T.app.cancelar]);
    expect(boton(grupo, P.reemplazarYBorrar).disabled).toBe(true);
    // The focus is in the refusal, on «Replace with».
    expect(document.activeElement).toBe(porEtiqueta(grupo, P.reemplazarPor));

    await pulsar(usosDelRechazo(dialogo())[1]!);
    expect(ir).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ slug: 'billing', element: 'Task_Charge', relation: 'responsibility:R' }));
  });

  it('#1045: a use added behind the refusal is listed and asked about before «remove references» touches it', async () => {
    const { dialogo, doc, recargar, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));
    const lista = processesOf(V3);
    const otro = { ...proceso('archive', 'Archive', 'Task_File', R), id: 'process-aaaaaaaaaaaa' };
    // The same content read again is no change; the use of the new process is.
    const cambiado = withProcesses(V3, [...lista.slice(0, 2), otro]);
    recargar(cambiado);
    await indexado();
    await pulsar(boton(rechazo(dialogo())!, P.quitarYBorrar));
    expect(doc()).toBe(cambiado);
    expect([...rechazo(dialogo())!.querySelectorAll('[role="alert"]')].map((a) => a.textContent)).toEqual([T.app.confirmarCambio, P.enUso('Receptionist', 3)]);
    expect(usosDelRechazo(dialogo()).at(-1)!.textContent).toContain('Task_File');
    // Off the button just pressed: a held Enter confirms nothing.
    expect(document.activeElement).toBe(rechazo(dialogo()));

    recargar(structuredClone(cambiado));
    await indexado();
    await pulsar(boton(rechazo(dialogo())!, P.quitarYBorrar));
    expect(doc().catalog!.map((o) => o.id)).not.toContain('role-rec');
    expect(xmlDe(doc()).join()).not.toContain('role-rec');
  });

  /** The refusal for «Receptionist» on screen, with the replacement picked when there is one. */
  async function rechazado(reemplazo?: string): Promise<Montado> {
    const m = montar(V3);
    await m.indexado();
    await elegir(m.dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(m.dialogo(), P.borrarDe('Receptionist')));
    if (reemplazo !== undefined) {
      const selector = porEtiqueta<HTMLInputElement>(rechazo(m.dialogo())!, P.reemplazarPor);
      teclear(selector, reemplazo);
      await tecla(selector, 'Enter');
    }
    return m;
  }
  const conCatalogo = (cambiar: (o: CatalogObject) => CatalogObject | null): ProjectDocument => ({ ...V3, catalog: V3.catalog!.flatMap((o) => cambiar(o) ?? []) });
  const renombrado = (id: string, name: string): ProjectDocument => conCatalogo((o) => (o.id === id ? { ...o, name, revision: o.revision + 1 } : o));
  const avisado = (d: HTMLElement): string | null | undefined => rechazo(d)!.querySelector('[role="alert"]')?.textContent;

  it('#1045: the object renamed behind the refusal: its name stays as asked, and the new one is asked about before it goes', async () => {
    const { dialogo, doc, recargar, indexado } = await rechazado();
    const cambiado = renombrado('role-rec', 'Night manager');
    recargar(cambiado);
    await indexado();
    expect(rechazo(dialogo())!.textContent).toContain(P.enUso('Receptionist', 3));
    await pulsar(boton(rechazo(dialogo())!, P.quitarYBorrar));
    expect(doc()).toBe(cambiado);
    expect(avisado(dialogo())).toBe(T.app.confirmarCambio);
    expect(rechazo(dialogo())!.textContent).toContain(P.enUso('Night manager', 3));
    await pulsar(boton(rechazo(dialogo())!, P.quitarYBorrar));
    expect(nombres(dialogo())).not.toContain('Night manager');
  });

  it('#1045: no longer used, it goes without asking again; renamed too, it does not', async () => {
    const sinUsos = (doc: ProjectDocument): ProjectDocument => withProcesses(doc, processesOf(doc).map((p) => ({ ...p, model: { ...p.model, xml: p.model.xml.replaceAll(R, '') } })));
    const igual = await rechazado();
    igual.recargar(sinUsos(V3));
    await igual.indexado();
    await pulsar(boton(rechazo(igual.dialogo())!, P.quitarYBorrar));
    expect(nombres(igual.dialogo())).not.toContain('Receptionist');

    const otro = await rechazado();
    otro.recargar(sinUsos(renombrado('role-rec', 'Night manager')));
    await otro.indexado();
    await pulsar(boton(rechazo(otro.dialogo())!, P.quitarYBorrar));
    expect(avisado(otro.dialogo())).toBe(T.app.confirmarCambio);
    await pulsar(boton(rechazo(otro.dialogo())!, P.borrarDe('Night manager')));
    expect(nombres(otro.dialogo())).not.toContain('Night manager');
  });

  it('#1045: another project with the same ids: the delete says the object is gone and touches nothing', async () => {
    const { dialogo, doc, recargar, indexado } = await rechazado();
    const otro = { ...V3, id: 'another-hotel' };
    recargar(otro);
    await indexado();
    await pulsar(boton(rechazo(dialogo())!, P.quitarYBorrar));
    expect(doc()).toBe(otro);
    expect(rechazo(dialogo())).toBeNull();
    expect(dialogo().querySelector('.catalogo-borrador')!.textContent).toBe(T.app.confirmarPerdido('Receptionist'));
    expect(document.activeElement).toBe(porEtiqueta(dialogo(), P.buscar));
  });

  it('#1045: the object removed behind the refusal is said, and the focus stays in the panel', async () => {
    const { dialogo, recargar, indexado } = await rechazado();
    recargar(conCatalogo((o) => (o.id === 'role-rec' ? null : o)));
    await indexado();
    expect(rechazo(dialogo())).toBeNull();
    expect(dialogo().querySelector('.catalogo-borrador')!.textContent).toBe(T.app.confirmarPerdido('Receptionist'));
    expect(document.activeElement).toBe(porEtiqueta(dialogo(), P.buscar));
  });

  it('#1045: the replacement renamed is asked about again, under its new name; removed, another has to be picked', async () => {
    const m = await rechazado('front');
    const campo = (): HTMLInputElement => porEtiqueta<HTMLInputElement>(rechazo(m.dialogo())!, P.reemplazarPor);
    const cambiado = renombrado('role-agent', 'Shredder');
    m.recargar(cambiado);
    await m.indexado();
    await pulsar(boton(rechazo(m.dialogo())!, P.reemplazarYBorrar));
    expect(m.doc()).toBe(cambiado);
    expect(avisado(m.dialogo())).toBe(T.app.confirmarCambio);
    expect(campo().value).toBe('Shredder');

    const sin = conCatalogo((o) => (o.id === 'role-agent' ? null : o));
    m.recargar(sin);
    await m.indexado();
    await pulsar(boton(rechazo(m.dialogo())!, P.reemplazarYBorrar));
    expect(m.doc()).toBe(sin);
    expect(avisado(m.dialogo())).toBe(T.app.confirmarCambio);
    expect(campo().value).toBe('');
    expect(boton(rechazo(m.dialogo())!, P.reemplazarYBorrar).disabled).toBe(true);

    // Choosing it is the user's own part of the statement: no question follows, also for one made here.
    teclear(campo(), 'Concierge');
    await tecla(campo(), 'Enter');
    await m.indexado();
    await pulsar(boton(rechazo(m.dialogo())!, P.reemplazarYBorrar));
    expect(nombres(m.dialogo())).toEqual(expect.arrayContaining(['Concierge']));
    expect(nombres(m.dialogo())).not.toContain('Receptionist');
  });

  it('Cancel leaves the object and closes the refusal; so does selecting another object', async () => {
    const { dialogo, doc, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));
    await pulsar(boton(rechazo(dialogo())!, T.app.cancelar));
    expect(rechazo(dialogo())).toBeNull();
    expect(doc()).toBe(V3);

    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));
    expect(rechazo(dialogo())).not.toBeNull();
    await elegir(dialogo(), 'Temp');
    expect(rechazo(dialogo())).toBeNull();
    await elegir(dialogo(), 'Receptionist');
    expect(rechazo(dialogo())).toBeNull();
  });

  it('«Replace with» «Front desk agent» rewrites the three references and deletes the object; the undo restores it and the three references', async () => {
    const { dialogo, doc, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));

    // With the keyboard: type in the picker, Enter picks the row, the button is then enabled.
    const selector = porEtiqueta<HTMLInputElement>(rechazo(dialogo())!, P.reemplazarPor);
    teclear(selector, 'front');
    // The object being deleted is not offered as its own replacement.
    teclear(selector, '');
    expect([...rechazo(dialogo())!.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(['Front desk agent', 'Temp']);
    teclear(selector, 'front');
    await tecla(selector, 'Enter');
    expect(selector.value).toBe('Front desk agent');
    expect(boton(rechazo(dialogo())!, P.reemplazarYBorrar).disabled).toBe(false);
    await pulsar(boton(rechazo(dialogo())!, P.reemplazarYBorrar));
    await indexado();

    expect(nombres(dialogo())).not.toContain('Receptionist');
    expect(doc().catalog!.map((o) => o.id)).toEqual(['role-agent', 'role-temp', 'risk-x']);
    expect(xmlDe(doc()).every((x) => x.includes('roleRef="role-agent"') && !x.includes('role-rec'))).toBe(true);
    expect(revisiones(doc())).toEqual([1, 1, 1]);
    expect([...dialogo().querySelectorAll('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === 'Front desk agent')!.querySelector('.conteo')!.textContent).toBe(P.usos(3));

    await pulsar(boton(dialogo(), T.catalogo.deshacer));
    await indexado();
    expect(doc().catalog).toEqual(V3.catalog);
    expect(xmlDe(doc())).toEqual(xmlDe(V3));
    expect([...dialogo().querySelectorAll('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === 'Receptionist')!.querySelector('.conteo')!.textContent).toBe(P.usos(3));
    expect(boton(dialogo(), T.catalogo.deshacer).disabled).toBe(true);
  });

  it('«Replace with» on a unit does not offer the units under it: its children would end up in a cycle', async () => {
    const unit = (id: string, name: string, parentRef?: string): CatalogObject => ({ type: 'unit', id, name, revision: 1, ...(parentRef !== undefined ? { parentRef } : {}) });
    const { dialogo, indexado } = montar(repositorio([unit('unit-u', 'Unit U'), unit('unit-c', 'Unit C', 'unit-u'), unit('unit-g', 'Unit G', 'unit-c'), unit('unit-o', 'Unit O')]));
    await indexado();
    await elegir(dialogo(), 'Unit U');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Unit U')));
    const selector = porEtiqueta<HTMLInputElement>(rechazo(dialogo())!, P.reemplazarPor);
    teclear(selector, 'unit');
    teclear(selector, '');
    expect([...rechazo(dialogo())!.querySelectorAll('[role="option"]')].map((o) => o.textContent)).toEqual(['Unit O']);
  });

  it('«Replace with» a role created on the spot («Concierge»)', async () => {
    const { dialogo, doc, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));
    const selector = porEtiqueta<HTMLInputElement>(rechazo(dialogo())!, P.reemplazarPor);
    teclear(selector, 'Concierge');
    await pulsar([...rechazo(dialogo())!.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === T.catalogo.crear('Concierge'))!);
    const concierge = doc().catalog!.find((o) => o.name === 'Concierge')!;
    expect(selector.value).toBe('Concierge');
    await pulsar(boton(rechazo(dialogo())!, P.reemplazarYBorrar));
    expect(doc().catalog!.map((o) => o.name)).not.toContain('Receptionist');
    expect(xmlDe(doc()).every((x) => x.includes(`roleRef="${concierge.id}"`))).toBe(true);
    // One level: the undo takes back the delete, not the create before it.
    await pulsar(boton(dialogo(), T.catalogo.deshacer));
    expect(doc().catalog!.map((o) => o.name).sort()).toEqual(['Concierge', 'Front desk agent', 'Overbooking', 'Receptionist', 'Temp']);
    expect(xmlDe(doc())).toEqual(xmlDe(V3));
  });

  it('«Remove references and delete» removes the three responsibilities; the undo restores them', async () => {
    const { dialogo, doc, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));
    await pulsar(boton(rechazo(dialogo())!, P.quitarYBorrar));
    await indexado();
    expect(doc().catalog!.map((o) => o.id)).not.toContain('role-rec');
    expect(xmlDe(doc()).some((x) => x.includes('lila:responsibility'))).toBe(false);
    expect(xmlDe(doc()).every((x) => x.includes('lila:systemRef'))).toBe(true);

    await pulsar(boton(dialogo(), T.catalogo.deshacer));
    expect(doc().catalog).toEqual(V3.catalog);
    expect(xmlDe(doc())).toEqual(xmlDe(V3));
  });

  it('an object of a type this build does not know has no Delete', async () => {
    const { dialogo, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Overbooking');
    expect(dialogo().querySelector(`[aria-label="${P.borrarDe('Overbooking')}"]`)).toBeNull();
  });

  it('reads in Spanish', async () => {
    setLocale('es');
    const E = ES.catalogo.panel;
    const { dialogo, indexado } = montar(V3);
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), E.borrarDe('Receptionist')));
    expect(rechazo(dialogo())!.textContent).toContain(E.enUso('Receptionist', 3));
    expect([...rechazo(dialogo())!.querySelectorAll('.acciones button')].map((b) => b.textContent)).toEqual([E.reemplazarYBorrar, E.quitarYBorrar, ES.app.cancelar]);
  });
});

describe('catalog panel: adopt an unresolved value (#675)', () => {
  const seccion = (d: HTMLElement): HTMLElement => [...d.querySelectorAll<HTMLElement>('.catalogo-lista section')].find((s) => s.querySelector('h3')!.textContent === P.sinResolver)!;
  const revision = (d: HTMLElement): HTMLElement | null => d.querySelector<HTMLElement>('.catalogo-adopcion');

  it('each unresolved value has one «Adopt», on its first reference', async () => {
    const { dialogo, indexado } = montar(V3);
    await indexado();
    expect([...seccion(dialogo()).querySelectorAll('.catalogo-uso')]).toHaveLength(3);
    expect([...seccion(dialogo()).querySelectorAll('button.adoptar')].map((b) => b.getAttribute('aria-label'))).toEqual([
      P.adoptarFila('POS', P.tipo.system), P.adoptarFila('cashdesk', P.tipo.system),
    ]);
  });

  it('adopting hand-typed «POS» lists the places first, then rewrites every systemRef="POS" across processes; the undo restores them and removes the object', async () => {
    const { dialogo, doc, ir, indexado } = montar(V3);
    await indexado();
    await pulsar(porEtiqueta(dialogo(), P.adoptarFila('POS', P.tipo.system)));
    const r = revision(dialogo())!;
    expect(r.getAttribute('aria-label')).toBe(P.adoptarTitulo('POS', P.tipo.system));
    expect(r.textContent).toContain(P.adoptarReescribe('POS'));
    expect([...r.querySelectorAll('.catalogo-uso')].map((b) => b.textContent)).toEqual([
      P.usoProceso('Check-in', 'Task_Welcome', P.relaciones.systemRef), P.usoProceso('Billing', 'Task_Charge', P.relaciones.systemRef),
    ]);
    expect(doc()).toBe(V3); // Nothing yet: the list is shown before anything changes.
    expect(document.activeElement).toBe(boton(r, P.adoptarConfirmar));

    await pulsar(boton(r, P.adoptarConfirmar));
    await indexado();
    const pos = doc().catalog!.find((o) => o.type === 'system')!;
    expect(pos).toMatchObject({ name: 'POS', revision: 1 });
    expect(pos.id).not.toBe('POS');
    expect(xmlDe(doc()).map((x) => x.includes(`<lila:systemRef ref="${pos.id}" />`))).toEqual([true, true, false]);
    expect(xmlDe(doc()).join('')).not.toContain('ref="POS"');
    expect(revisiones(doc())).toEqual([1, 1, 0]);
    // The new object is shown, with its two uses; the value is no longer unresolved.
    expect(revision(dialogo())).toBeNull();
    expect(dialogo().querySelector('section.catalogo-detalle')!.getAttribute('aria-label')).toBe(P.detalle('POS'));
    expect([...seccion(dialogo()).querySelectorAll('button.adoptar')].map((b) => b.getAttribute('aria-label'))).toEqual([P.adoptarFila('cashdesk', P.tipo.system)]);

    await pulsar(boton(dialogo(), T.catalogo.deshacer));
    expect(doc().catalog).toEqual(V3.catalog);
    expect(xmlDe(doc())).toEqual(xmlDe(V3));
    expect(ir).not.toHaveBeenCalled();
  });

  it('a value that can be an id keeps it: the review says no process is rewritten, and none is', async () => {
    const { dialogo, doc, indexado } = montar(V3);
    await indexado();
    await pulsar(porEtiqueta(dialogo(), P.adoptarFila('cashdesk', P.tipo.system)));
    expect(revision(dialogo())!.textContent).toContain(P.adoptarConserva('cashdesk'));
    await pulsar(boton(revision(dialogo())!, P.adoptarConfirmar));
    expect(doc().catalog!.find((o) => o.type === 'system')).toMatchObject({ id: 'cashdesk', name: 'cashdesk' });
    expect(xmlDe(doc())).toEqual(xmlDe(V3));
  });

  it('Cancel adopts nothing; a place of the list goes to its task', async () => {
    const { dialogo, doc, ir, indexado } = montar(V3);
    await indexado();
    await pulsar(porEtiqueta(dialogo(), P.adoptarFila('POS', P.tipo.system)));
    await pulsar(revision(dialogo())!.querySelectorAll<HTMLButtonElement>('.catalogo-uso')[1]!);
    expect(ir).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ slug: 'billing', element: 'Task_Charge', relation: 'systemRef' }));
    const otro = montar(V3);
    await otro.indexado();
    await pulsar(porEtiqueta(otro.dialogo(), P.adoptarFila('POS', P.tipo.system)));
    await pulsar(boton(revision(otro.dialogo())!, T.app.cancelar));
    expect(revision(otro.dialogo())).toBeNull();
    expect(otro.doc()).toBe(V3);
    expect(doc()).toBe(V3);
  });

  it('opened by a picker on a value to adopt, in a version 2 project: the review waits for the index, and adopting asks the version 3 question once', async () => {
    const preguntar = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const V2 = repositorio([], false);
    const { dialogo, doc, indexado } = montar(V2, { preguntar, adopcion: { type: 'system', id: 'POS' } });
    const r = revision(dialogo())!;
    // Not confirmed blind: the button waits for the references to be read.
    expect(r.textContent).toContain(P.pendiente);
    expect(boton(r, P.adoptarConfirmar).disabled).toBe(true);
    await indexado();
    expect(boton(revision(dialogo())!, P.adoptarConfirmar).disabled).toBe(false);
    expect(revision(dialogo())!.querySelectorAll('.catalogo-uso')).toHaveLength(2);

    await pulsar(boton(revision(dialogo())!, P.adoptarConfirmar));
    expect(preguntar).toHaveBeenCalledTimes(1);
    expect(doc()).toBe(V2); // Cancelled: nothing changed, the review is still there.
    expect(revision(dialogo())).not.toBeNull();

    await pulsar(boton(revision(dialogo())!, P.adoptarConfirmar));
    expect(preguntar).toHaveBeenCalledTimes(2);
    expect(formatVersionOf(doc())).toBe(3);
    expect(doc().catalog!.map((o) => o.name)).toEqual(['POS']);
    expect(xmlDe(doc()).join('')).not.toContain('ref="POS"');
  });
});

describe('catalog panel: an object a map shows (#1157)', () => {
  it('is refused with the node worded as «map <map id>/<node id>», which is not a button', async () => {
    const node = { id: 'node-a', kind: 'object', x: 0, y: 0, width: 180, height: 72, target: { type: 'system', object: 'system-pos' } };
    const doc = { ...repositorio([{ type: 'system', id: 'system-pos', name: 'Till', revision: 1 }]), maps: [{ formatVersion: 1, id: 'map-apps00000001', name: 'Apps', revision: 1, nodes: [node], links: [] }] } as ProjectDocument;
    const { dialogo, indexado } = montar(doc);
    await indexado();
    await elegir(dialogo(), 'Till');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Till')));
    expect(rechazo(dialogo())!.querySelector('li')!.textContent).toBe('map map-apps00000001/node-a');
    expect(usosDelRechazo(dialogo())).toHaveLength(0);
    expect(rechazo(dialogo())!.textContent).toContain(P.enUso('Till', 1));
  });
});

describe('catalog panel: quality records (#1308)', () => {
  const PHOTO: CatalogObject = {
    type: 'document', id: 'document-photo', name: 'Photo', revision: 1,
    attachment: { file: `attachments/${'a'.repeat(64)}.png`, name: 'photo.png', mediaType: 'image/png', size: 3, sha256: 'a'.repeat(64) },
  };
  const ACTION = { formatVersion: 1, type: 'quality-action', id: 'quality-action-a', name: 'A', state: 'open', evidenceRefs: [PHOTO.id], ownerRef: TEMP.id } as const;
  const con = (mas: Partial<ProjectDocument> = {}): ProjectDocument => ({ ...repositorio([RECEPTIONIST, TEMP, PHOTO]), quality: { formatVersion: 1, enabled: true }, qualityRecords: [ACTION], ...mas });
  const avisos = (d: HTMLElement): string[] => [...rechazo(d)!.querySelectorAll('[role="alert"]')].map((a) => a.textContent!);

  it('the photo: the text of § 5.3; Cancel keeps it and its file, the confirmation deletes it, and the undo brings both back', async () => {
    const inicial = con();
    const { dialogo, doc, indexado } = montar(inicial);
    await indexado();
    await elegir(dialogo(), 'Photo');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Photo')));
    expect(avisos(dialogo())).toEqual(['document/document-photo: nothing was changed. It is evidence of 1 quality records. Its file will leave the project unless another document uses it.']);
    // The question has the focus, not the button that deletes: a held Enter answers nothing.
    expect(document.activeElement).toBe(rechazo(dialogo()));
    await pulsar(boton(rechazo(dialogo())!, T.app.cancelar));
    expect(rechazo(dialogo())).toBeNull();
    expect(doc()).toBe(inicial);

    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Photo')));
    await pulsar(boton(rechazo(dialogo())!, P.borrarDe('Photo')));
    expect(doc().catalog!.map((o) => o.id)).not.toContain(PHOTO.id);
    expect(doc().qualityRecords).toEqual([ACTION]);
    await pulsar(boton(dialogo(), T.catalogo.deshacer));
    expect(doc().catalog).toContainEqual(PHOTO);
    expect(doc().qualityRecords).toEqual([ACTION]);
  });

  it('the number and the excluded file, in English and Spanish, with the switch off too; none when 0', async () => {
    for (const [idioma, textos] of [['en', T], ['es', ES]] as const) {
      setLocale(idioma);
      const { dialogo, doc, indexado } = montar(con({ quality: { formatVersion: 1, enabled: false }, problems: [{ file: 'records/quality-audit/x.json', message: 'x' }] }));
      await indexado();
      await elegir(dialogo(), 'Temp');
      await pulsar(porEtiqueta(dialogo(), textos.catalogo.panel.borrarDe('Temp')));
      expect(avisos(dialogo())).toEqual(idioma === 'en'
        ? ['Named by 1 quality record.', '1 file of quality records could not be read and may name it.']
        : ['Lo nombra 1 registro de calidad.', '1 archivo de registros de calidad no se pudo leer y podría nombrarlo.']);
      await pulsar(boton(rechazo(dialogo())!, textos.catalogo.panel.borrarDe('Temp')));
      expect(doc().catalog!.map((o) => o.id)).not.toContain(TEMP.id);
      for (const d of desmontar.splice(0)) d();
      document.body.replaceChildren();
    }
    setLocale('en');
    // Nothing names the receptionist: the refusal for its uses says nothing of records.
    const { dialogo, indexado } = montar(con());
    await indexado();
    await elegir(dialogo(), 'Receptionist');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Receptionist')));
    expect(avisos(dialogo())).toEqual([P.enUso('Receptionist', 3)]);
  });

  it('a double click on «Delete» does not answer a question about records', async () => {
    const { dialogo, doc, indexado } = montar(con());
    await indexado();
    await elegir(dialogo(), 'Temp');
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Temp')));
    const confirmar = (): HTMLButtonElement => boton(rechazo(dialogo())!, P.borrarDe('Temp'));
    await act(async () => { confirmar().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 })); });
    await act(async () => { await new Promise((listo) => { setTimeout(listo, 0); }); });
    expect(doc().catalog!.map((o) => o.id)).toContain(TEMP.id);
    await pulsar(confirmar());
    expect(doc().catalog!.map((o) => o.id)).not.toContain(TEMP.id);
  });

  it('a document that is only evidence: no process or catalog object uses it, and records name it', async () => {
    const { dialogo, indexado } = montar(con());
    await indexado();
    await elegir(dialogo(), 'Photo');
    expect(dialogo().textContent).toContain(P.sinUsos);
    expect(P.sinUsos).toBe('No process or catalog object uses it');
    expect(ES.catalogo.panel.sinUsos).toBe('Ningún proceso ni objeto del catálogo lo usa');
  });

  it('a document only a map shows: the map is a use, named where the refusal names it', async () => {
    const node = { id: 'node-photo', kind: 'object', x: 0, y: 0, width: 160, height: 60, target: { type: 'document', object: PHOTO.id } };
    const maps = [{ formatVersion: 1, id: 'map-a', name: 'Map', nodes: [node], links: [] }] as unknown as NonNullable<ProjectDocument['maps']>;
    const { dialogo, indexado } = montar(con({ maps, qualityRecords: [] }), { mapas: true });
    await indexado();
    await elegir(dialogo(), 'Photo');
    expect(dialogo().textContent).not.toContain(P.sinUsos);
    expect([...dialogo().querySelectorAll('.catalogo-usos li')].map((li) => li.textContent)).toContain(P.usoMapa('map-a', 'node-photo'));
    expect([...dialogo().querySelectorAll('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === 'Photo')!.querySelector('.conteo')!.textContent).toBe(P.usos(1));
    await pulsar(porEtiqueta(dialogo(), P.borrarDe('Photo')));
    expect(rechazo(dialogo())!.textContent).toContain(P.usoMapa('map-a', 'node-photo'));
  });
});

describe('#1164: objects the maps show', () => {
  const elegir = (m: Montado, nombre: string): void => {
    act(() => { [...m.dialogo().querySelectorAll<HTMLButtonElement>('button.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre)!.click(); });
  };
  const filas = (m: Montado, rotulo: string): string[] => {
    const lista = [...m.dialogo().querySelectorAll('ul.catalogo-usos')].find((ul) => (ul.getAttribute('aria-label')
      ?? document.getElementById(ul.getAttribute('aria-labelledby')!)?.textContent) === rotulo);
    return [...(lista?.querySelectorAll('li') ?? [])].map((li) => li.textContent!);
  };

  it('the refusal names each node `<map> › <node>`, and «On maps» is apart from the uses; a row closes the panel and opens the map', async () => {
    const mapa = vi.fn<(uso: MapUse) => void>();
    const m = montar(mapKindsHotel(), { mapa });
    await m.indexado();
    elegir(m, 'Payment gateway');
    expect(filas(m, P.dondeSeUsa)).toHaveLength(1);
    expect(filas(m, T.arbolProcesos.enMapas)).toEqual(['Applications › Payment gateway']);
    await act(async () => { boton(m.dialogo(), P.borrar).click(); });
    await vi.waitFor(() => expect(filas(m, P.enUsoLista)).toHaveLength(2));
    expect(filas(m, P.enUsoLista)[1]).toBe('Applications › Payment gateway');
    expect(filas(m, P.enUsoLista)[0]).toContain('Property system');
    const fila = [...m.dialogo().querySelectorAll<HTMLButtonElement>('ul.catalogo-usos button')].filter((b) => b.textContent === 'Applications › Payment gateway').at(-1)!;
    await act(async () => { fila.click(); });
    expect(mapa).toHaveBeenCalledWith({ map: APPLICATIONS_MAP_ID, node: 'node-pay000000001' });
    expect(m.doc().catalog!.some((o) => o.name === 'Payment gateway')).toBe(true);
  });

  it('an object on no map has no «On maps»', async () => {
    const m = montar(mapKindsHotel(), { mapa: vi.fn() });
    await m.indexado();
    elegir(m, 'Receptionist');
    expect(m.dialogo().textContent).not.toContain(T.arbolProcesos.enMapas);
  });
});
