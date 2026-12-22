/**
 * The process card (#928, epic #910): one read view of a process with its roles, systems,
 * documents, inputs, outputs, risks, controls, calls both ways and the figures of its last saved
 * run, each row opening its source. Read-only: nothing is written to the model or the catalog.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K, as `RaciView`. Nothing is computed here: the
 * content is the engine's `processCard` over the document `leer` gives (the canvas process read
 * live, the others as stored) and the export is `processCardWorkbook` of the card shown. It reads
 * no app state, so another interface can mount it with its own `leer` and `onIr`.
 */
import { formatNumber, type BaseTimeUnit } from '@lila-modeler/engine/format';
import {
  processCard, processCardWorkbook, processesOf,
  type CardElementUse, type CardEntry, type CardRun, type ProcessCard as Ficha, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { exactDuration, formatDisplay, formatDisplayDurationWithUnit } from './formatDisplay';
import { useLocale, useStrings } from './i18n';
import { dibujarMas, FILAS_POR_TANDA, unaLinea, USOS_POR_TANDA, USOS_VISIBLES } from './RiskRegister';

/** Where a row of the card leads. The dialog has closed by the time it is asked for. */
export type DestinoFicha =
  /** An element of a process, or with `delProceso` the process with nothing selected. */
  | { readonly tipo: 'elemento'; readonly slug: string; readonly element: string; readonly nombre: string; readonly delProceso: boolean }
  | { readonly tipo: 'proceso'; readonly slug: string }
  | { readonly tipo: 'objeto'; readonly objeto: { readonly type: string; readonly id: string } }
  /** `vigente`: the run is of the model and scenario as they are now, so Results shows it. */
  | { readonly tipo: 'escenario'; readonly slug: string; readonly escenario: string; readonly vigente: boolean };

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** Settings → Advanced: objects and elements show their id too. */
  mostrarIds: boolean;
  /** Saves the XLSX of the card shown, named after the process. */
  onExportar: (datos: Uint8Array, proceso: string) => void;
  onIr: (destino: DestinoFicha) => void;
  onCerrar: () => void;
}

const LISTAS = [
  ['roles', 'role'], ['systems', 'system'], ['documents', 'document'], ['inputs', 'document'],
  ['outputs', 'document'], ['risks', 'risk'], ['controls', 'control'],
] as const;

export function ProcessCard({ leer, mostrarIds, onExportar, onIr, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.fichaProceso;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLSelectElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [leido, setLeido] = useState<{ readonly documento: ProjectDocument; readonly enLienzo: string } | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  /** By list, the rows drawn once more were asked for; by `list/id`, the uses of one row. */
  const [limites, setLimites] = useState<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
    let vigente = true;
    leer().then((l) => { if (vigente) { setLeido(l); setSlug(l.enLienzo); } }, (e: unknown) => { if (vigente) setError(unaLinea(e)); });
    return () => { vigente = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (leido === null || slug === null) return undefined;
    let vigente = true;
    setFicha(null); setError(null); setAviso(null); setLimites(new Map());
    const proceso = processesOf(leido.documento).find((p) => p.slug === slug)!;
    processCard(leido.documento, proceso.id ?? proceso.slug)
      .then((f) => { if (vigente) setFicha(f); }, (e: unknown) => { if (vigente) setError(unaLinea(e)); });
    return () => { vigente = false; };
  }, [leido, slug]);

  /** Closes and puts the focus back where it was; a File menu entry is hidden by now, so its menu button takes it. */
  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }

  function ir(destino: DestinoFicha): void {
    cerrar();
    onIr(destino);
  }

  function exportar(f: Ficha): void {
    setAviso(null);
    try {
      const { bytes, report } = processCardWorkbook(f, locale);
      onExportar(bytes, f.name);
      const perdidas = report.lossy.length + report.tooLong.length;
      if (perdidas > 0) setAviso(F.incompleto(perdidas));
    } catch (e) {
      setAviso(F.errorExportar(unaLinea(e)));
    }
  }

  const conId = (nombre: string, id: string): React.JSX.Element => <>{nombre}{mostrarIds && nombre !== id && <span className="registro-id">{id}</span>}</>;

  function enlace(contenido: React.ReactNode, titulo: string, destino: DestinoFicha): React.JSX.Element {
    return <button type="button" className="catalogo-uso" title={titulo} onClick={() => ir(destino)}>{contenido}</button>;
  }

  /** The way to an element of `proceso`; the process itself reads as such and selects nothing. */
  function destinoDe(proceso: { slug: string; name: string }, use: { element: string; elementName: string; processLevel?: boolean }): { texto: string; titulo: string; destino: DestinoFicha } {
    const texto = use.processLevel === true ? S.registroRiesgos.elProceso : use.elementName || use.element;
    return {
      texto,
      titulo: F.irA(texto, proceso.name),
      destino: { tipo: 'elemento', slug: proceso.slug, element: use.element, nombre: texto, delProceso: use.processLevel === true },
    };
  }

  /** A button under the rows drawn so far, when there are more. */
  function mas(clave: string, vistos: number, total: number, paso: number, texto: (vistos: number, total: number) => string): React.JSX.Element | null {
    if (total <= vistos) return null;
    return <button type="button" className="boton ficha-mas" onClick={(e) => dibujarMas(
      () => setLimites(new Map(limites).set(clave, vistos + paso)), e.currentTarget.parentElement!, ':scope > ul > li', vistos)}>{texto(vistos, total)}</button>;
  }

  /** A section: its heading, how many rows it has and the rows, or «None». */
  function seccion<T>(clave: keyof typeof F.secciones, filas: readonly T[], fila: (f: T, i: number) => React.JSX.Element): React.JSX.Element {
    const vistas = limites.get(clave) ?? FILAS_POR_TANDA;
    return (
      <section key={clave} className="ficha-seccion" data-seccion={clave} aria-labelledby={`${base}-${clave}`}>
        <h3 id={`${base}-${clave}`}>{F.secciones[clave]}{filas.length > 0 && <span className="ficha-conteo">{filas.length}</span>}</h3>
        {filas.length === 0 ? <p className="catalogo-vacio">{F.ninguno}</p> : <ul className="ficha-filas">{filas.slice(0, vistas).map(fila)}</ul>}
        {mas(clave, vistas, filas.length, FILAS_POR_TANDA, F.mas)}
      </section>
    );
  }

  /** An object and where the process uses it. */
  function filaObjeto(f: Ficha, lista: string, type: string, entry: CardEntry): React.JSX.Element {
    const clave = `${lista}/${entry.id}`;
    const vistos = limites.get(clave) ?? USOS_VISIBLES;
    const nombre = entry.name ?? entry.id;
    const unico: CardElementUse | undefined = entry.uses.length === 1 ? entry.uses[0] : undefined;
    let objeto: React.JSX.Element;
    if (entry.resolved) objeto = enlace(conId(nombre, entry.id), F.abrirObjeto(nombre), { tipo: 'objeto', objeto: { type, id: entry.id } });
    // Nothing in the catalog to open: the row leads to who uses it, one target per use.
    else if (unico !== undefined) objeto = enlace(entry.id, destinoDe(f, unico).titulo, destinoDe(f, unico).destino);
    else objeto = <span>{entry.id}</span>;
    return (
      <li key={entry.id}>
        <div className="ficha-objeto">
          {objeto}
          {!entry.resolved && f.checked && <span className="ficha-marca">{F.noEnCatalogo}</span>}
        </div>
        <div className="ficha-usos">
          <ul>
            {entry.uses.slice(0, vistos).map((use) => {
              const d = destinoDe(f, use);
              return (
                <li key={use.element}>
                  {enlace(use.processLevel ? d.texto : conId(d.texto, use.element), d.titulo, d.destino)}
                  {use.raci !== undefined && <span className="ficha-raci">{use.raci.join(', ')}</span>}
                </li>
              );
            })}
          </ul>
          {mas(clave, vistos, entry.uses.length, USOS_POR_TANDA, S.registroRiesgos.masUsos)}
        </div>
      </li>
    );
  }

  function ultimaCorrida(f: Ficha, run: CardRun | null): React.JSX.Element {
    const titulo = <h3 id={`${base}-corrida`}>{F.ultimaCorrida}{run !== null && <span className="ficha-sello">{F.simulado}</span>}</h3>;
    if (run === null) {
      return <section className="ficha-seccion ficha-corrida" data-seccion="lastRun" aria-labelledby={`${base}-corrida`}>{titulo}<p className="catalogo-vacio">{F.sinSimular}</p></section>;
    }
    const scenarios = processesOf(leido!.documento).find((p) => p.slug === f.slug)?.scenarios ?? {};
    const propio = Object.hasOwn(scenarios, run.scenarioName) ? (scenarios[run.scenarioName] as { name?: unknown }).name : undefined;
    const escenario = typeof propio === 'string' ? propio : run.scenarioName;
    const fecha = run.savedAt === undefined ? F.fechaDesconocida
      : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(run.savedAt));
    const n = run.figures;
    const unidad = run.baseTimeUnit as BaseTimeUnit;
    const cifra = (etiqueta: string, valor: number | undefined, tiempo = false): React.JSX.Element => (
      <div key={etiqueta}>
        <dt>{etiqueta}</dt>
        {valor === undefined ? <dd>—</dd> : <dd title={tiempo ? exactDuration(valor, unidad) : formatNumber(valor)}>
          {tiempo ? formatDisplayDurationWithUnit(valor, unidad) : formatDisplay(valor)}
        </dd>}
      </div>
    );
    const conMoneda = (etiqueta: string): string => (run.currency === undefined ? etiqueta : `${etiqueta} (${run.currency})`);
    const C = F.cifras;
    return (
      <section className="ficha-seccion ficha-corrida" data-seccion="lastRun" aria-labelledby={`${base}-corrida`}>
        {titulo}
        <p className="ficha-escenario">
          <span>{F.escenario}</span>
          {enlace(escenario, F.abrirEscenario(escenario), { tipo: 'escenario', slug: f.slug, escenario: run.scenarioName, vigente: !run.modelChanged && !run.scenarioChanged })}
          <span className="ficha-fecha">{fecha}</span>
        </p>
        {run.modelChanged && <p className="ficha-aviso">{F.modeloCambio}</p>}
        {run.scenarioChanged && <p className="ficha-aviso">{F.escenarioCambio}</p>}
        {run.cancelled && <p className="ficha-aviso">{F.detenida}</p>}
        <dl className="ficha-cifras">
          {cifra(C.started, n.started)}
          {cifra(C.completed, n.completed)}
          {cifra(C.inFlight, n.inFlight)}
          {cifra(F.replicaciones, n.replications)}
          {cifra(C.cycleMean, n.cycleTime?.mean, true)}
          {cifra(C.cycleP50, n.cycleTime?.p50, true)}
          {cifra(C.cycleP90, n.cycleTime?.p90, true)}
          {cifra(C.waitMean, n.waitTime?.mean, true)}
          {cifra(C.throughput, n.throughputPerHour)}
          {cifra(conMoneda(C.costPerCase), n.costPerCase)}
          {cifra(conMoneda(C.totalCost), n.totalCost)}
        </dl>
      </section>
    );
  }

  const procesos = leido === null ? [] : processesOf(leido.documento);

  return (
    <dialog
      ref={dialogo}
      className="catalogo ficha"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{F.titulo}</h2>
        <label className="ficha-proceso">
          {F.proceso}
          {/* Never `disabled` while it reads: the focus is here from the first moment. */}
          <select ref={primero} value={slug ?? ''} onChange={(e) => setSlug(e.target.value)}>
            {procesos.map((p) => <option key={p.slug} value={p.slug}>{p.name || p.slug}</option>)}
          </select>
        </label>
        <div className="ficha-acciones">
          <button type="button" className="boton" disabled={ficha === null} onClick={() => ficha !== null && exportar(ficha)}>{F.exportarXlsx}</button>
          <button type="button" className="boton" onClick={cerrar}>{F.cerrar}</button>
        </div>
      </header>
      <div className="ficha-cuerpo">
        {aviso !== null && <p className="catalogo-error" role="alert">{aviso}</p>}
        {error !== null && <p className="catalogo-error" role="alert">{F.error(error)}</p>}
        {error === null && ficha === null && <p className="catalogo-vacio" role="status">{F.pendiente}</p>}
        {ficha !== null && <>
          {ficha.unreadable !== undefined && <p className="catalogo-error" role="status">{F.ilegible(unaLinea(ficha.unreadable))}</p>}
          {ultimaCorrida(ficha, ficha.lastRun)}
          {LISTAS.map(([lista, type]) => {
            const entries = ficha[lista];
            // No list is not an empty one: the model was not read.
            return entries === undefined ? null : seccion(lista, entries, (entry) => filaObjeto(ficha, lista, type, entry));
          })}
          {seccion('calls', ficha.calls, (call, i) => {
            const d = destinoDe(ficha, call);
            return (
              <li key={i}>
                <div className="ficha-objeto">{conId(d.texto, call.element)}</div>
                <div className="ficha-llamada">
                  <span aria-hidden="true">→</span>
                  {call.target !== undefined
                    ? enlace(call.target.name, F.abrirProceso(call.target.name), { tipo: 'proceso', slug: call.target.slug })
                    : <>{enlace(call.calledElement || d.texto, d.titulo, d.destino)}<span className="ficha-marca">{F.sinProceso}</span></>}
                </div>
              </li>
            );
          })}
          {seccion('calledBy', ficha.calledBy, (caller) => {
            const d = destinoDe({ slug: caller.slug, name: caller.processName }, caller);
            return (
              <li key={`${caller.slug}/${caller.element}`}>
                <div className="ficha-objeto">{caller.processName}</div>
                <div>{enlace(conId(d.texto, caller.element), d.titulo, d.destino)}</div>
              </li>
            );
          })}
        </>}
      </div>
    </dialog>
  );
}
