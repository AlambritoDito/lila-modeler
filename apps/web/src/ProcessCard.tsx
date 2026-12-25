/**
 * The process card (#928, epic #910): one read view of a process with its roles, systems,
 * documents, inputs, outputs, risks, controls, what it uses and makes, calls both ways and the figures
 * of its last saved run, each row opening its source. Read-only: nothing is written to the model or the catalog.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K, as `RaciView`. Nothing is computed here: the
 * content is the engine's `processCard` over the document `leer` gives (the canvas process read
 * live, the others as stored) and the export is `processCardWorkbook` of the card shown. It reads
 * no app state, so another interface can mount it with its own `leer` and `onIr`.
 */
import { formatNumber, type BaseTimeUnit } from '@lila-modeler/engine/format';
import {
  processCard, processCardWorkbook, processesOf,
  type CardElementUse, type CardEntry, type CardRun, type KpiPlace, type KpiReading, type ProcessCard as Ficha, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { QualitySection, type QualityCards } from './calidad/QualitySection';
import { exactDuration, formatDisplay, formatDisplayDurationWithUnit } from './formatDisplay';
import { useLocale, useStrings } from './i18n';
import { corridaSinLeer, KpiList, lecturasDeProceso, serieDeLectura, texto, type LecturasDeProceso } from './KpiList';
import { dibujarMas, FILAS_POR_TANDA, unaLinea, USOS_POR_TANDA, USOS_VISIBLES } from './RiskRegister';

/** Where a row of the card leads. The dialog has closed by the time it is asked for. */
export type DestinoFicha =
  /** An element of a process, or with `delProceso` the process with nothing selected. */
  | { readonly tipo: 'elemento'; readonly slug: string; readonly element: string; readonly nombre: string; readonly delProceso: boolean }
  | { readonly tipo: 'proceso'; readonly slug: string }
  /** `vigente`: the run is of the model and scenario as they are now, so Results shows it. */
  | { readonly tipo: 'escenario'; readonly slug: string; readonly escenario: string; readonly vigente: boolean };

/** Puts the focus back where it was; a File menu entry is hidden by then, so its menu button takes it. */
export function devolverFoco(previo: HTMLElement | null): void {
  const menu = previo?.closest('details:not([open])');
  (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo)?.focus?.();
  // It may have gone while the dialog was up (an object deleted under it).
  if (document.activeElement === document.body) document.querySelector<HTMLElement>('dialog[open] :is(select, h2[tabindex], input, button:not(:disabled))')?.focus();
}

/** After `cambios`, an open dialog that lost the focus (its row went, its button is now disabled) takes it back on `respaldo`. */
export function useFocoDentro(dialogo: React.RefObject<HTMLDialogElement | null>, respaldo: React.RefObject<HTMLElement | null>, cambios: readonly unknown[]): void {
  useEffect(() => {
    const d = dialogo.current;
    const foco = document.activeElement;
    if (d?.open === true && (!d.contains(foco) || foco?.matches(':disabled') === true)) respaldo.current?.focus();
  }, cambios); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A button under the rows drawn so far, when there are more; it draws `paso` more. */
export function BotonMas({ vistos, total, paso, texto, onMas, filas = ':scope > ul > li' }: {
  vistos: number; total: number; paso: number; texto: (vistos: number, total: number) => string; onMas: (limite: number) => void;
  /** The rows, seen from the button's parent. */
  filas?: string;
}): React.JSX.Element | null {
  if (total <= vistos) return null;
  return <button type="button" className="boton ficha-mas" onClick={(e) => dibujarMas(
    () => onMas(vistos + paso), e.currentTarget.parentElement!, filas, vistos)}>{texto(vistos, total)}</button>;
}

/**
 * For a dialog that may be opened over another one (a card over the catalog panel or the repository
 * summary): the one below is closed while this is up, so there is never a second modal, and the
 * function returned shows it again, as it was. Call it before the effect that opens this dialog.
 */
export function useAnfitrion(): () => void {
  // Read on the first render, before this dialog exists.
  const [anfitrion] = useState(() => document.querySelector<HTMLDialogElement>('dialog[open]'));
  useEffect(() => { if (anfitrion?.open === true) anfitrion.close(); }, [anfitrion]);
  return () => { if (anfitrion?.isConnected === true && !anfitrion.open) anfitrion.showModal(); };
}

/**
 * #1016: whether a dialog mounted now may offer the impact report: not one opened over a report (or
 * over what a report opened), where the shell's one report is already in use, under it.
 */
export function useSinInforme(): boolean {
  const [sin] = useState(() => document.querySelector('dialog.impacto:not([data-cerrado])') === null);
  return sin;
}

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** A new value when the repository changed: the card reads it again. */
  revision?: unknown;
  /** Settings → Advanced: objects and elements show their id too. */
  mostrarIds: boolean;
  /** The slug of the process to show first; the one on the canvas without it. */
  inicial?: string | undefined;
  /** Saves the XLSX of the card shown, named after the process. */
  onExportar: (datos: Uint8Array, proceso: string) => Promise<string | null> | void;
  onIr: (destino: DestinoFicha) => void;
  /** The object card, over this one; the card stays and comes back when that closes. */
  onFicha: (objeto: { readonly type: string; readonly id: string }) => void;
  /** #972: the KPI detail on the series of a row, over this card. */
  onKpi?: ((kpi: string, lugar: KpiPlace | null) => void) | undefined;
  /** #1015: the SIPOC of the process shown, over this card; no button without it. */
  onSipoc?: ((slug: string) => void) | undefined;
  /** #1016: the impact report of the process shown, over this card; no button without it. */
  onImpacto?: ((slug: string) => void) | undefined;
  /** Which opened document this is: the card of another one is never shown. */
  apertura?: number | undefined;
  /** #1307: the quality records of the process, beside the card. Without it there is no section. */
  quality?: QualityCards | undefined;
  onCerrar: () => void;
}

const LISTAS = [
  ['roles', 'role'], ['systems', 'system'], ['documents', 'document'], ['inputs', 'document'],
  ['outputs', 'document'], ['risks', 'risk'], ['controls', 'control'],
] as const;

export function ProcessCard({ leer, revision, mostrarIds, inicial, onExportar, onIr, onFicha, onKpi, onSipoc, onImpacto, apertura = 0, quality, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.fichaProceso;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLSelectElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const restaurar = useAnfitrion();
  const sinInforme = useSinInforme();
  const [leido, setLeido] = useState<{ readonly documento: ProjectDocument; readonly enLienzo: string; readonly revision: unknown } | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [calculada, setCalculada] = useState<{ readonly ficha: Ficha; readonly kpis: LecturasDeProceso | string | null; readonly revision: unknown; readonly apertura: number } | null>(null);
  const ficha = calculada !== null && calculada.apertura === apertura ? calculada.ficha : null;
  // Never export a card older than the repository: off until it has been read again.
  const vieja = calculada !== null && calculada.revision !== revision;
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  /** By list, the rows drawn once more were asked for; by `list/id`, the uses of one row. */
  const [limites, setLimites] = useState<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
  }, []);

  useEffect(() => {
    let vigente = true;
    leer().then((l) => {
      if (!vigente) return;
      setLeido({ ...l, revision });
      setSlug((antes) => (antes !== null && processesOf(l.documento).some((p) => p.slug === antes) ? antes : inicial ?? l.enLienzo));
    }, (e: unknown) => { if (vigente) setError(unaLinea(e)); });
    return () => { vigente = false; };
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (leido === null || slug === null) return undefined;
    let vigente = true;
    setError(null);
    const proceso = processesOf(leido.documento).find((p) => p.slug === slug);
    if (proceso === undefined) return undefined;
    Promise.all([
      processCard(leido.documento, proceso.id ?? proceso.slug),
      // The KPIs that cannot be read say so in their section: the rest of the card stays.
      lecturasDeProceso(leido.documento, proceso.slug, locale, () => vigente).catch((e: unknown) => unaLinea(e)),
    ]).then(([f, kpis]) => { if (vigente) setCalculada({ ficha: f, kpis, revision: leido.revision, apertura }); }, (e: unknown) => { if (vigente) setError(unaLinea(e)); });
    return () => { vigente = false; };
  }, [leido, slug, locale]);

  useFocoDentro(dialogo, primero, [ficha]);

  function cerrar(): void {
    dialogo.current?.close();
    restaurar();
    devolverFoco(previo.current);
    onCerrar();
  }

  function ir(destino: DestinoFicha): void {
    cerrar();
    onIr(destino);
  }

  async function exportar(f: Ficha): Promise<void> {
    setAviso(null);
    try {
      const { bytes, report } = processCardWorkbook(f, locale);
      const fallo = await onExportar(bytes, f.name);
      const perdidas = report.lossy.length + report.tooLong.length;
      // Said in the dialog: the app's own notice is behind it.
      if (typeof fallo === 'string') setAviso(F.errorExportar(fallo));
      else if (perdidas > 0) setAviso(F.incompleto(perdidas));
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

  function mas(clave: string, vistos: number, total: number, paso: number, texto: (vistos: number, total: number) => string): React.JSX.Element {
    return <BotonMas vistos={vistos} total={total} paso={paso} texto={texto} onMas={(n) => setLimites(new Map(limites).set(clave, n))} />;
  }

  /** A section: its heading, how many rows it has and the rows, or «None». */
  function seccion<T>(clave: keyof typeof F.secciones | 'uses' | 'makes', filas: readonly T[], fila: (f: T, i: number) => React.JSX.Element): React.JSX.Element {
    // RM-08: the two headings are the words of the relations.
    const titulo = clave === 'uses' || clave === 'makes' ? S.catalogo.panel.relaciones[`${clave}:product`] : F.secciones[clave];
    const vistas = limites.get(clave) ?? FILAS_POR_TANDA;
    return (
      <section key={clave} className="ficha-seccion" data-seccion={clave} aria-labelledby={`${base}-${clave}`}>
        <h3 id={`${base}-${clave}`}>{titulo}{filas.length > 0 && <span className="ficha-conteo">{filas.length}</span>}</h3>
        {filas.length === 0 ? <p className="catalogo-vacio">{F.ninguno}</p> : <ul className="ficha-filas">{filas.slice(0, vistas).map(fila)}</ul>}
        {mas(clave, vistas, filas.length, FILAS_POR_TANDA, F.mas)}
      </section>
    );
  }

  /** An object and where the process uses it. */
  function filaObjeto(f: Ficha, lista: string, type: string, entry: CardEntry): React.JSX.Element {
    // What is used or made has two types, so one id may be two rows, and each says its type.
    const mixta = lista === 'uses' || lista === 'makes';
    const fila = mixta ? JSON.stringify([type, entry.id]) : entry.id;
    const clave = `${lista}/${fila}`;
    const vistos = limites.get(clave) ?? USOS_VISIBLES;
    const nombre = entry.name ?? entry.id;
    const tipos = S.catalogo.panel.tipo;
    const unico: CardElementUse | undefined = entry.uses.length === 1 ? entry.uses[0] : undefined;
    let objeto: React.JSX.Element;
    if (entry.resolved) objeto = (
      <button type="button" className="catalogo-uso" title={S.fichaObjeto.abrirFicha(nombre)} onClick={() => onFicha({ type, id: entry.id })}>{conId(nombre, entry.id)}</button>
    );
    // Nothing in the catalog to open: the row leads to who uses it, one target per use.
    else if (unico !== undefined) objeto = enlace(entry.id, destinoDe(f, unico).titulo, destinoDe(f, unico).destino);
    else objeto = <span>{entry.id}</span>;
    return (
      <li key={fila}>
        <div className="ficha-objeto">
          {objeto}
          {mixta && type !== '' && <span className="ficha-campo">{Object.hasOwn(tipos, type) ? tipos[type as keyof typeof tipos] : type}</span>}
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

  /** #972: the KPIs of the process: its readings, then the linked ids that are no KPI. */
  function seccionKpis(f: Ficha, kpis: LecturasDeProceso | string | null): React.JSX.Element | null {
    if (kpis === null) return null;
    const K = S.tableroKpi;
    const titulo = (n: number): React.JSX.Element => <h3 id={`${base}-kpis`}>{F.secciones.kpis}{n > 0 && <span className="ficha-conteo">{n}</span>}</h3>;
    const marco = (n: number, contenido: React.ReactNode): React.JSX.Element => (
      <section className="ficha-seccion ficha-kpis" data-seccion="kpis" aria-labelledby={`${base}-kpis`}>{titulo(n)}{contenido}</section>
    );
    if (typeof kpis === 'string') return marco(0, <p className="ficha-aviso">{K.error(kpis)}</p>);
    const objetos = new Map((kpis.documento.catalog ?? []).filter((o) => o.type === 'kpi').map((o) => [o.id, o]));
    const { readings, sinObjeto, ilegible } = kpis;
    const vistas = limites.get('kpis') ?? FILAS_POR_TANDA;
    const total = readings.length + sinObjeto.length;
    const sinLeer = corridaSinLeer(kpis.documento, f.slug);
    const { elementos } = kpis;
    function lugar(r: KpiReading): React.ReactNode {
      const element = r.at?.element;
      const nombre = element === undefined ? undefined : elementos?.get(element);
      // Deleted, with values left: said, and no link.
      if (element !== undefined && elementos !== undefined && nombre === undefined) return <span className="no-resuelto">{texto(K.elementoAusente(element))}</span>;
      const d = destinoDe(f, element === undefined ? { element: '', elementName: '', processLevel: true } : { element, elementName: nombre ?? '' });
      return enlace(element === undefined ? d.texto : conId(d.texto, element), d.titulo, d.destino);
    }
    return marco(total, <>
      {ilegible && <p className="ficha-aviso">{K.procesoSinLeer}</p>}
      {total === 0 ? !ilegible && <p className="catalogo-vacio">{F.ninguno}</p> : <>
        {readings.length > 0 && <KpiList
          readings={readings.slice(0, vistas)}
          kpis={objetos}
          lugar={lugar}
          sinLeer={sinLeer}
          mostrarIds={mostrarIds}
          onAbrir={(r, kpi) => onKpi?.(kpi.id, serieDeLectura(kpis.documento, kpis.today, r, kpi))}
        />}
        {sinObjeto.length > 0 && <ul className="ficha-filas">{sinObjeto.map((entry) => filaObjeto(f, 'kpis', 'kpi', entry))}</ul>}
        {mas('kpis', vistas, readings.length, FILAS_POR_TANDA, F.mas)}
      </>}
    </>);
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
          <select ref={primero} value={slug ?? ''} onChange={(e) => { if (e.target.value === slug) return; setSlug(e.target.value); setCalculada(null); setAviso(null); setLimites(new Map()); }}>
            {procesos.map((p) => <option key={p.slug} value={p.slug}>{p.name || p.slug}</option>)}
          </select>
        </label>
        <div className="ficha-acciones">
          {onSipoc !== undefined && <button type="button" className="boton" disabled={slug === null} onClick={() => { if (slug !== null) onSipoc(slug); }}>{S.sipoc.abrir}</button>}
          {onImpacto !== undefined && sinInforme && <button type="button" className="boton" disabled={slug === null} onClick={() => { if (slug !== null) onImpacto(slug); }}>{S.impacto.abrir}</button>}
          <button type="button" className="boton" disabled={ficha === null || vieja} onClick={() => { if (ficha !== null) void exportar(ficha); }}>{F.exportarXlsx}</button>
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
          {seccionKpis(ficha, calculada!.kpis)}
          {quality !== undefined && <QualitySection key={apertura} {...quality} subject={{ process: ficha.slug }} onLeave={cerrar} />}
          {LISTAS.map(([lista, type]) => {
            const entries = ficha[lista];
            // No list is not an empty one: the model was not read.
            return entries === undefined ? null : seccion(lista, entries, (entry) => filaObjeto(ficha, lista, type, entry));
          })}
          {(['uses', 'makes'] as const).map((lista) => {
            const entries = ficha[lista];
            // The engine gives these two only when they have an entry.
            return entries === undefined ? null : seccion(lista, entries, (entry) => filaObjeto(ficha, lista, entry.type, entry));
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
