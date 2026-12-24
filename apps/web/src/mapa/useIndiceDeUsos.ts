/**
 * The app's one usage index (#674, #1167; RM-07 §§ 4.4, 20): when the processes are read, and who
 * gets what. It is built while the catalog panel is open or a map with object boxes is shown. The
 * panel is answered as always (`unavailable` when one process cannot be read); a map keeps the
 * readable processes and names the others. Reading is what costs: a moved node or an edited object
 * reads nothing again.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { mapRelations, processSlug, type CatalogObject, type MapDocument, type MapRelations, type ProcessDocument, type ProjectDocument } from '@lila-modeler/engine/project';
import { buildIndex, scanProcesses, type CatalogIndex, type CatalogIndexState, type ProcessScan, type ProcessSource, type ScanCache } from '../catalogo';
import { useStrings } from '../i18n';

/** What the map's views are given: nothing but `leyendo` or `fallo` until there is an answer. */
export type RelacionesDelMapa =
  | { readonly estado: 'leyendo' }
  | { readonly estado: 'fallo' }
  /** `ilegibles`: the names of the processes that could not be read. */
  | { readonly estado: 'listas'; readonly relaciones: MapRelations; readonly ilegibles: readonly string[] };

const LEYENDO: RelacionesDelMapa = { estado: 'leyendo' };
const FALLO: RelacionesDelMapa = { estado: 'fallo' };

/** Whether `mapa` can have a relation or a number: a map without object boxes reads nothing. */
export const usaElIndice = (mapa: MapDocument): boolean => mapa.nodes.some((n) => !('faulty' in n) && n.kind === 'object' && n.target !== undefined);

interface Fuente {
  readonly procesos: readonly ProcessDocument[];
  readonly activo: number;
  readonly nombre: string;
  readonly modelador: { exportar(opciones: { aceptarPerdida: true }): Promise<string> };
}

interface Lectura {
  readonly scans: readonly ProcessScan[];
  readonly ilegibles: readonly { readonly slug: string; readonly name: string; readonly message: string }[];
}

async function leerProcesos({ procesos, activo, nombre, modelador }: Fuente, cache: ScanCache): Promise<Lectura> {
  // The canvas process is read live, as a save reads it; the others as they were left.
  const xml = await modelador.exportar({ aceptarPerdida: true });
  // A one-process project has no list, and its slug is the project's.
  const lista: readonly { slug: string; name: string; id?: string | undefined; model?: { xml: string } }[] = procesos.length > 0 ? procesos : [{ slug: processSlug(nombre), name: nombre }];
  const fuentes = lista.map((p, i) => ({ slug: p.slug, id: p.id, xml: i === (procesos.length > 0 ? activo : 0) || p.model === undefined ? xml : p.model.xml }));
  const sinLeer: ProcessSource[] = [];
  // Reading is only microtasks: a large repository would hold the page for over a second.
  let desde = performance.now();
  const ceder = async (): Promise<void> => {
    if (performance.now() - desde < 50) return;
    await new Promise((r) => setTimeout(r));
    desde = performance.now();
  };
  const scans = await scanProcesses(fuentes, cache, sinLeer, ceder);
  const nombres = new Map(lista.map((p) => [p.slug, p.name]));
  return { scans, ilegibles: sinLeer.map((p) => ({ slug: p.slug, name: nombres.get(p.slug)!, message: '' })) };
}

const relacionesDe = (documento: ProjectDocument, mapa: MapDocument, indice: CatalogIndex, lectura: Lectura): MapRelations =>
  mapRelations(documento, mapa.id, { uses: indice.uses, ...(lectura.ilegibles.length > 0 ? { unreadable: lectura.ilegibles } : {}) });

export function useIndiceDeUsos(de: {
  readonly catalogoAbierto: boolean;
  /** The repository as the map canvas shows it (processes and catalog), and the map shown. */
  readonly documento: ProjectDocument | undefined;
  readonly mapa: MapDocument | undefined;
  readonly catalogo: readonly CatalogObject[] | undefined;
  readonly modelador: Fuente['modelador'] | null;
  readonly procesos: readonly ProcessDocument[];
  readonly activo: number;
  /** The canvas process's: an edit re-reads that process only (the cache keeps the rest). */
  readonly revision: number;
  readonly projectName: string;
  /** Changes when another project is opened or this one is closed. */
  readonly proyecto: number;
}): {
  /** For the catalog panel. */
  readonly indiceCatalogo: CatalogIndexState;
  /** For the views of the map shown; `undefined` when there is none or it has no object box. */
  readonly relaciones: RelacionesDelMapa | undefined;
  /**
   * For an export of `mapa` as `documento` holds it: waits for the processes to be read. `undefined`
   * for a map without object boxes. Rejects, in words to show, when they cannot be read or the
   * project was closed meanwhile.
   */
  paraExportar(documento: ProjectDocument, mapa: MapDocument): Promise<MapRelations | undefined>;
} {
  const { catalogoAbierto, documento, mapa, catalogo, modelador, procesos, activo, revision, projectName, proyecto } = de;
  const S = useStrings();
  const delMapa = documento !== undefined && mapa !== undefined && usaElIndice(mapa);
  const necesario = modelador !== null && (catalogoAbierto || delMapa);
  // The name is read only for a project without a list of processes (its slug).
  const nombre = procesos.length > 0 ? '' : projectName;
  const fuente = useMemo(
    (): Fuente | null => (modelador === null ? null : { procesos, activo, nombre, modelador }),
    // `revision` and `proyecto`: the canvas process was edited, or is another one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [modelador, procesos, activo, revision, nombre, proyecto],
  );
  const cache = useRef<ScanCache>(new Map());
  const enCurso = useRef<{ fuente: Fuente; lectura: Promise<Lectura> } | null>(null);
  /** One read per source, whoever asks for it. */
  const leer = (f: Fuente): Promise<Lectura> => {
    if (enCurso.current?.fuente !== f) {
      const lectura = leerProcesos(f, cache.current);
      enCurso.current = { fuente: f, lectura };
      lectura.catch(() => { if (enCurso.current?.lectura === lectura) enCurso.current = null; });
    }
    return enCurso.current.lectura;
  };
  const ahora = useRef({ fuente, proyecto });
  ahora.current = { fuente, proyecto };

  const [leido, setLeido] = useState<{ fuente: Fuente; lectura: Lectura | 'fallo' } | null>(null);
  useEffect(() => {
    // Not needed: the next time counts again, the canvas may have changed in between.
    if (!necesario) { enCurso.current = null; setLeido(null); return undefined; }
    let vigente = true;
    const poner = (lectura: Lectura | 'fallo'): void => { if (vigente) setLeido({ fuente: fuente!, lectura }); };
    leer(fuente!).then(poner, () => poner('fallo'));
    return () => { vigente = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [necesario, fuente]);

  // Nobody is told anything of processes that are no longer these: old numbers joined with the new
  // catalog would be wrong, and missing is not zero (§ 4.4).
  const alDia = necesario && leido !== null && leido.fuente === fuente ? leido.lectura : undefined;
  const paraElMapa = delMapa ? alDia : undefined;
  const lectura = paraElMapa === 'fallo' ? undefined : paraElMapa;
  const indice = useMemo(() => (lectura === undefined ? undefined : buildIndex(catalogo ?? [], lectura.scans)), [lectura, catalogo]);
  const scansAlDia = alDia === undefined || alDia === 'fallo' || alDia.ilegibles.length > 0 ? undefined : alDia.scans;
  const indiceDelPanel = useMemo(
    () => (!catalogoAbierto || scansAlDia === undefined ? undefined : scansAlDia === lectura?.scans ? indice : buildIndex(catalogo ?? [], scansAlDia)),
    [catalogoAbierto, scansAlDia, lectura, indice, catalogo],
  );
  const indiceCatalogo: CatalogIndexState = !catalogoAbierto || alDia === undefined ? 'pending' : indiceDelPanel ?? 'unavailable';
  // #811: RM-01 § 9.3 is measured up to here: the usage index committed after a change.
  useEffect(() => { if (typeof indiceCatalogo !== 'string') performance.mark('lila:catalog-index'); }, [indiceCatalogo]);

  // The same object while nothing it says changed: a moved node redraws no list and no number.
  const previa = useRef<{ firma: string; valor: RelacionesDelMapa } | null>(null);
  const relaciones = useMemo((): RelacionesDelMapa | undefined => {
    if (!delMapa) return undefined;
    if (paraElMapa === 'fallo') return FALLO;
    if (lectura === undefined || indice === undefined) return LEYENDO;
    let calculadas: MapRelations;
    try { calculadas = relacionesDe(documento!, mapa!, indice, lectura); } catch { return undefined; }
    const ilegibles = lectura.ilegibles.map((p) => p.name);
    const firma = JSON.stringify([mapa!.id, calculadas.relations, [...calculadas.processes], calculadas.notListed, ilegibles]);
    if (previa.current?.firma !== firma) previa.current = { firma, valor: { estado: 'listas', relaciones: calculadas, ilegibles } };
    return previa.current.valor;
  }, [delMapa, paraElMapa, lectura, indice, documento, mapa]);

  async function paraExportar(doc: ProjectDocument, deMapa: MapDocument): Promise<MapRelations | undefined> {
    if (!usaElIndice(deMapa)) return undefined;
    const { fuente: f, proyecto: antes } = ahora.current;
    const E = S.mapas.relaciones;
    let leida: Lectura;
    try {
      leida = await leer(f!);
    } catch (e) {
      throw new Error(E.noExportado(e instanceof Error ? e.message : String(e)));
    }
    if (ahora.current.proyecto !== antes) throw new Error(E.noExportado(E.proyectoCambiado));
    return relacionesDe(doc, deMapa, buildIndex(doc.catalog ?? [], leida.scans), leida);
  }

  return { indiceCatalogo, relaciones, paraExportar };
}
