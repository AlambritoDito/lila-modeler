/**
 * #1233: the `VersionsHost` (`versiones/host.ts`) the screens of versions take, built from the app.
 * It keeps no document of its own: it reads the project as a save does, and puts the result of one
 * operation of the engine back as one step, or nothing (RM-09 §§ 3, 5).
 */
import { useEffect, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { processesOf, processSlug, upgradesToVersion3, withProcesses, type ProcessDocument, type ProjectDocument } from '@lila-modeler/engine/project';
import { sinProcesosReemplazados, type CatalogUndoEntry } from './catalogUndo';
import { confirmUpgrade, type UpgradeQuestion } from './catalogUpgrade';
import type { VerboPerdida } from './ids';
import { fechaLocal } from './KpiList';
import type { Modelador } from './Modeler';
import type { projectStore } from './project';
import type { Strings } from './strings.types';
import { SIN_RASTRO } from './useNavegacion';
import { extrasDe, type ExtrasRepositorio } from './useProyecto';
import type { Rastro } from './trail';
import type { Current, VersionOperation, VersionsHost } from './versiones/host';

type Ref<T> = React.MutableRefObject<T>;
type Fijar<T> = React.Dispatch<React.SetStateAction<T>>;

/** What the host takes from `App`, as of the last render. */
export interface VersionesDe {
  readonly S: Strings;
  readonly adapter: ReturnType<typeof projectStore>;
  readonly modelador: Modelador | null;
  readonly projectId: string;
  readonly projectName: string;
  readonly suelto: boolean;
  readonly procesos: ProcessDocument[];
  readonly activo: number;
  readonly currentToken: string;
  readonly marcaCatalogo: string;
  readonly marcaMapas: string;
  readonly carga: number;
  readonly apertura: number;
  readonly avanzado: boolean;
  readonly temaId: string;
  readonly pendingAction: unknown;
  readonly aperturaActual: Ref<number>;
  readonly revisionRef: Ref<number>;
  readonly cargaRef: Ref<number>;
  readonly tokenRef: Ref<string>;
  readonly reparseandoRef: Ref<boolean>;
  readonly ioLock: Ref<object | null>;
  readonly respuestaPerdida: Ref<unknown>;
  readonly respuestaFaltantes: Ref<unknown>;
  readonly respuestaMejora: Ref<unknown>;
  readonly extrasDelRepositorio: Ref<ExtrasRepositorio>;
  readonly idSinLista: Ref<string | undefined>;
  readonly slugsBorrados: Ref<Set<string>>;
  readonly tomarIoLock: () => (() => void) | null;
  readonly confirmarEdicion: () => void;
  readonly snapshotConRevision: () => Promise<{ doc: ProjectDocument; enLienzo: number }>;
  readonly aceptaPerdida: (verbo: VerboPerdida) => Promise<boolean>;
  readonly preguntarMejora: (pregunta: UpgradeQuestion) => Promise<boolean>;
  readonly cargarProceso: (lista: readonly ProcessDocument[], indice: number, conExtras?: ExtrasRepositorio) => Promise<boolean>;
  readonly volverAlProceso: () => void;
  readonly cancelarCorrida: () => void;
  readonly setProcesos: Fijar<ProcessDocument[]>;
  readonly setRastro: Fijar<Rastro>;
  readonly setDeshacerCatalogo: Fijar<CatalogUndoEntry | null>;
  readonly fijarExtras: (siguiente: ExtrasRepositorio) => void;
}

/** A save, an opening, a tab switch or one of their questions is under way. */
export function ocupada(d: Pick<VersionesDe, 'ioLock' | 'respuestaPerdida' | 'respuestaFaltantes' | 'respuestaMejora' | 'pendingAction'>): boolean {
  return d.ioLock.current !== null || d.respuestaPerdida.current !== null || d.respuestaFaltantes.current !== null
    || d.respuestaMejora.current !== null || d.pendingAction !== null;
}

/** How often a waiting call looks again, and how long it waits for the reparse of an edit. */
const PAUSA_MS = 50;
const PAUSAS_DE_REPARSEO = 40;
const pausa = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, PAUSA_MS); });

export function useVersiones(de: VersionesDe): VersionsHost {
  const actual = useRef(de);
  actual.current = de;
  const montado = useRef(true);
  useEffect(() => { montado.current = true; return () => { montado.current = false; }; }, []);
  const [, repintar] = useReducer((n: number) => n + 1, 0);
  const [funciones] = useState(() => crearFunciones(actual, montado, repintar));
  return {
    ...funciones,
    revision: JSON.stringify([de.apertura, de.carga, de.projectName, de.currentToken, de.marcaCatalogo, de.marcaMapas]),
    showIds: de.avanzado,
    theme: de.temaId,
  };
}

/** The functions of the host, made once: each reads the app as it is when it runs. */
function crearFunciones(actual: Ref<VersionesDe>, montado: Ref<boolean>, repintar: () => void): Pick<VersionsHost, 'current' | 'read' | 'change' | 'today'> {
  /** An operation of `change` is running: the lock is its own and the project is in step. */
  let operando = false;

  const ocupado = (): boolean => ocupada(actual.current);
  const libre = (pausas: number): boolean => !ocupado() && (!actual.current.reparseandoRef.current || pausas >= PAUSAS_DE_REPARSEO);
  /**
   * Waits its turn, and for the reparse of the last edit and what it seeds (#420). It then renders
   * what is still queued, as the result of a `change` that has just ended, so `actual` is the app as it is.
   */
  async function turno(): Promise<void> {
    await Promise.resolve(); // Never inside the effect that called: a render is flushed below.
    for (let pausas = 0; ; pausas++) {
      if (!montado.current) throw new Error(actual.current.S.app.versionesProyectoCambio);
      if (libre(pausas)) {
        flushSync(repintar);
        if (libre(pausas)) return;
      }
      await pausa();
    }
  }
  /** What a save commits first (#509); the field being typed in keeps the focus. */
  function confirmar(): void {
    const foco = document.activeElement;
    actual.current.confirmarEdicion();
    if (foco instanceof HTMLElement && foco.isConnected && document.activeElement !== foco) foco.focus();
  }

  async function current(): Promise<Current> {
    for (let fallos = 0; ;) {
      if (!operando) await turno();
      if (actual.current.modelador === null) throw new Error(actual.current.S.app.errorModeladorNoListo);
      confirmar();
      try {
        const { doc, enLienzo } = await actual.current.snapshotConRevision();
        // A tab switch or an opening that began meanwhile may have mixed two processes.
        if (!operando && actual.current.ioLock.current !== null) continue;
        return { document: doc, onCanvas: processesOf(doc)[enLienzo]!.slug };
      } catch (e) {
        if (++fallos > 3) throw e;
        await pausa();
      }
    }
  }

  const read: VersionsHost['read'] = async (version, name) =>
    await actual.current.adapter?.readVersionFile?.(actual.current.projectId, version, name) ?? null;

  async function change<R extends { readonly document: ProjectDocument }>(operation: VersionOperation<R>): Promise<R | null> {
    const pedida = actual.current.aperturaActual.current;
    let soltar: (() => void) | null = null;
    while (soltar === null) {
      await turno();
      confirmar();
      if (!ocupado()) soltar = actual.current.tomarIoLock();
      if (soltar === null) await pausa();
    }
    try {
      const { S, modelador, suelto, aperturaActual, extrasDelRepositorio, revisionRef, cargaRef, tokenRef } = actual.current;
      // Asked about one project, it is not applied to another opened while it waited.
      if (aperturaActual.current !== pedida) throw new Error(S.app.versionesProyectoCambio);
      if (suelto) throw new Error(S.app.versionesEnSuelto);
      if (modelador === null) throw new Error(S.app.errorModeladorNoListo);
      const marca = () => [aperturaActual.current, extrasDelRepositorio.current, revisionRef.current, cargaRef.current, tokenRef.current];
      const extrasLeidos = extrasDelRepositorio.current;
      const { doc: antes, enLienzo } = await actual.current.snapshotConRevision();
      const leido = marca();
      leido[1] = extrasLeidos;

      let result: R;
      operando = true;
      try { result = await operation(antes, read); } finally { operando = false; }

      const previos = processesOf(antes);
      const despues = processesOf(result.document);
      // The operations of versions add or rewrite processes; none moves or removes one.
      if (previos.some((p, i) => despues[i]?.slug !== p.slug)) throw new Error(S.app.versionesProyectoCambio);
      const cambiados = new Set(previos.flatMap((p, i) => (despues[i]!.model !== p.model || despues[i]!.scenarios !== p.scenarios ? [i] : [])));
      const nuevo = despues.length > previos.length;
      const alLienzo = nuevo || cambiados.has(enLienzo);

      // Every model rewritten or added is one the canvas can open, or nothing is kept.
      for (const i of [...cambiados, ...(nuevo ? [despues.length - 1] : [])]) {
        try { await modelador.comprobar?.(despues[i]!.model.xml); } catch (e) { throw new Error(S.app.errorAbrirDiagrama(e instanceof Error ? e.message : String(e))); }
      }
      // Replacing or leaving the canvas writes its diagram back: what that loses is asked first.
      if (alLienzo && !await actual.current.aceptaPerdida('guardar')) return null;
      const sube = upgradesToVersion3(antes, result.document);
      if (await confirmUpgrade({ change: { wouldUpgrade: sube } }, __LILA_VERSION__, actual.current.preguntarMejora) === null) return null;
      confirmar();
      if (marca().some((valor, i) => valor !== leido[i])) throw new Error(S.app.versionesProyectoCambio);

      const d = actual.current;
      let lista = despues;
      if (nuevo) {
        // As «New process»: never the folder of a process deleted and not saved (QA of #511).
        const creado = lista.at(-1)!;
        const ocupados = [...(d.adapter?.occupiedSlugs?.() ?? []), ...d.slugsBorrados.current];
        if (ocupados.includes(creado.slug)) {
          const sinLeer = (result.document.problems ?? []).flatMap(({ file }) => /^processes\/([^/]+)\//.exec(file)?.[1] ?? []);
          const slug = processSlug(creado.name, [...previos.map((p) => p.slug), ...ocupados, ...sinLeer]);
          lista = lista.map((p) => (p === creado ? { ...p, slug } : p));
          result = { ...result, document: withProcesses(result.document, lista, { repository: true }) };
        }
      }
      const extras = extrasDe(result.document);

      if (alLienzo) {
        const indice = nuevo ? lista.length - 1 : enLienzo;
        const destino = lista[indice]!;
        // The canvas keeps its diagram, undo and selection if it cannot open this one after all.
        d.volverAlProceso();
        if (!await d.cargarProceso(lista, indice, extras)) throw new Error(S.app.errorAbrirDiagrama(destino.name));
        if (nuevo) d.setRastro(SIN_RASTRO);
      } else {
        if (cambiados.size > 0) d.cancelarCorrida();
        if (d.procesos.length > 0 && (cambiados.size > 0 || sube)) {
          d.setProcesos(d.procesos.map((p, i) => {
            const id = lista[i]!.id;
            return cambiados.has(i) ? lista[i]! : { ...p, ...(id !== undefined ? { id } : {}) };
          }));
        }
        // The project became version 3: the ids are those the versions name (#788).
        if (sube && d.procesos.length === 0) d.idSinLista.current = lista[0]!.id;
        d.fijarExtras(extras);
      }
      // «Undo last catalog change» never brings back a draft that was replaced.
      const tocados = new Set([...cambiados].map((i) => previos[i]!.slug));
      if (tocados.size > 0) d.setDeshacerCatalogo((previa) => sinProcesosReemplazados(previa, tocados));
      return result;
    } finally { soltar(); }
  }

  return { current, read, change, today: () => fechaLocal(new Date()) };
}
