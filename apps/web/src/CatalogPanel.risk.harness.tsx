/**
 * Test-only (#773): `CatalogPanel` over the Risk Hotel, keeping the document the way `App.tsx` keeps
 * it, with the engine's operations, and the helpers its tests drive it with.
 */
import {
  adoptReference,
  CatalogError,
  createCatalogObject,
  processesOf,
  updateCatalogObject,
  type CatalogObject,
  type CatalogOperationResult,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect } from 'vitest';
import { CatalogPanel } from './CatalogPanel';
import { attemptDelete } from './catalogDelete';
import { buildIndex, scanProcesses, type ProcessScan } from './catalogo';
import { evaluarRiesgo } from './EvaluacionRiesgo';
import { getLocale, strings } from './i18n';
import { recordCatalogChange, undoCatalogChange, type CatalogUndoEntry } from './catalogUndo';
import { en as T } from './strings.en';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal = function () { this.open = true; };
HTMLDialogElement.prototype.close = function () { this.open = false; };

const P = T.catalogo.panel;
export const desmontar: Array<() => void> = [];
/** The document as the mounted panel holds it. */
export let doc: ProjectDocument;

export async function esperar(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

let poner: (doc: ProjectDocument) => void = () => {};
/** #1045: the project as a reload behind the panel leaves it. */
export async function recargar(doc: ProjectDocument): Promise<void> {
  await act(async () => { poner(doc); });
  await esperar();
}

export async function montar(inicial: ProjectDocument): Promise<HTMLElement> {
  const contenedor = document.createElement('div');
  document.body.append(contenedor);
  const raiz = createRoot(contenedor);
  function Arnes(): React.JSX.Element {
    const [documento, setDocumento] = useState(inicial);
    poner = setDocumento;
    const [entrada, setEntrada] = useState<CatalogUndoEntry | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [escaneos, setEscaneos] = useState<readonly ProcessScan[] | 'pending' | 'unavailable'>('pending');
    doc = documento;
    useEffect(() => {
      void scanProcesses(processesOf(documento).map((p) => ({ slug: p.slug, id: p.id, xml: p.model.xml })), new Map()).then(setEscaneos, () => setEscaneos('unavailable'));
    }, [documento]);
    const aplicar = (resultado: CatalogOperationResult): CatalogObject => {
      setDocumento(resultado.document);
      if (resultado.changed) setEntrada(recordCatalogChange(documento, resultado));
      return resultado.object;
    };
    /** As `App.cambiarCatalogo`: a refusal is shown, and nothing changes. */
    const intentar = async (operar: () => CatalogOperationResult | Promise<CatalogOperationResult>): Promise<CatalogObject | null> => {
      setError(null);
      try { return aplicar(await operar()); } catch (e) { setError(T.catalogo.error((e as Error).message)); return null; }
    };
    return <CatalogPanel
      catalogo={{
        objetos: documento.catalog ?? [],
        conCatalogo: true,
        crear: (type, name, campos) => intentar(() => createCatalogObject(documento, { ...campos, type, name })),
        adoptar: (type, ref) => intentar(() => adoptReference(documento, { type, ref })),
      }}
      indice={typeof escaneos === 'string' ? escaneos : buildIndex(documento.catalog ?? [], escaneos)}
      procesos={processesOf(documento)}
      documento={documento}
      actualizar={async (o, campos, enUso) => {
        let riesgos: readonly string[] | undefined;
        const escrito = await intentar(() => {
          try {
            return updateCatalogObject(documento, { ...campos, id: o.id, type: o.type, baseRevision: o.revision });
          } catch (e) {
            if (e instanceof CatalogError && e.problem.reason === 'scale-in-use') riesgos = e.problem.risks;
            throw e;
          }
        });
        if (riesgos !== undefined && enUso !== undefined) { setError(null); enUso(riesgos); }
        return escrito;
      }}
      evaluar={(riesgo, peticion) => intentar(() => evaluarRiesgo(documento, riesgo, peticion, strings(), getLocale()))}
      eliminar={async (o, como, visto) => {
        try {
          const intento = await attemptDelete(documento, o, como, visto);
          if (intento.state !== 'deleted') return intento;
          aplicar(intento.result);
          return 'deleted';
        } catch (e) { setError(T.catalogo.error((e as Error).message)); return null; }
      }}
      error={error}
      puedeDeshacer={entrada !== null}
      onDeshacer={() => { if (entrada !== null) { setDocumento(undoCatalogChange(documento, entrada)); setEntrada(null); } }}
      onIr={() => {}}
      onCerrar={() => {}}
    />;
  }
  act(() => { raiz.render(<Arnes />); });
  await esperar();
  desmontar.push(() => { act(() => { raiz.unmount(); }); contenedor.remove(); });
  return contenedor;
}

export const objeto = (id: string): CatalogObject => doc.catalog!.find((o) => o.id === id)!;
export const detalle = (d: ParentNode): HTMLElement => d.querySelector<HTMLElement>('section.catalogo-detalle')!;
export const control = <E extends HTMLElement = HTMLInputElement>(d: ParentNode, etiqueta: string): E => {
  const encontrado = d.querySelector<E>(`[aria-label="${etiqueta}"]`);
  if (encontrado === null) throw new Error(`no control «${etiqueta}»`);
  return encontrado;
};
export const boton = (d: ParentNode, texto: string): HTMLButtonElement => {
  const encontrado = [...d.querySelectorAll('button')].find((b) => b.textContent === texto);
  if (encontrado === undefined) throw new Error(`no button «${texto}»`);
  return encontrado;
};
export async function pulsar(el: HTMLElement): Promise<void> {
  await act(async () => { el.click(); });
  await esperar();
}
export async function elegir(d: HTMLElement, nombre: string): Promise<void> {
  const fila = [...d.querySelectorAll<HTMLElement>('.catalogo-objeto')].find((b) => b.querySelector('.nombre')!.textContent === nombre);
  expect(fila, nombre).toBeDefined();
  await pulsar(fila!);
}
/** The labelled field of the details (a `<select>`, a checkbox). */
export const campoDe = <E extends HTMLElement = HTMLSelectElement>(d: ParentNode, etiqueta: string): E =>
  [...detalle(d).querySelectorAll('label.campo')].find((l) => l.querySelector('span')!.textContent === etiqueta)!.querySelector('select, input') as unknown as E;
export async function seleccionar(selector: HTMLSelectElement, valor: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(selector, valor);
    selector.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await esperar();
}
export async function teclear(input: HTMLInputElement, texto: string): Promise<void> {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, texto);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
export async function tecla(el: HTMLElement, key: string): Promise<void> {
  await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  await esperar();
}
export async function deshacer(d: HTMLElement): Promise<void> {
  await pulsar(boton(d, T.catalogo.deshacer));
}
export async function crear(d: HTMLElement, tipo: string, nombre: string): Promise<void> {
  await seleccionar(control<HTMLSelectElement>(d, P.nuevoTipo), tipo);
  await teclear(control(d, P.nuevoNombre), nombre);
  await pulsar(boton(d, P.crear));
}
/** The rows of the group headed `titulo`: `[name, summary]`. */
export const grupo = (d: ParentNode, titulo: string): string[][] =>
  [...[...d.querySelectorAll('.catalogo-lista section')].find((s) => s.querySelector('h3')!.textContent === titulo)!.querySelectorAll('.catalogo-objeto')]
    .map((b) => [b.querySelector('.nombre')!.textContent!, b.querySelector('.resumen')?.textContent ?? '']);
