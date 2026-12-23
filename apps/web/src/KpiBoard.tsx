/**
 * The KPI board (#968, RM-05): a row per KPI and series with its value, target, status and where it
 * comes from, the counts, the measurements without a KPI and the warnings of both. A modal `<dialog>`
 * as `RiskRegister`.
 *
 * Nothing about KPIs is computed here: the rows are `kpiReadings` over the document `leer` gives (the
 * canvas process read live), the warnings `measurementWarnings` and `kpiWarnings`. The one write,
 * deleting the measurements of a KPI that does not exist, is `onBorrar`'s.
 */
import { annotatableElements } from '@lila-modeler/engine/bpmn';
import {
  kpiReadings, kpiSeriesPlace, kpiWarnings, measurementWarnings, processesOf, processIds, usageOfReadable,
  type CatalogObject, type KpiPlace, type KpiReading, type ProjectDocument, type UsageIndex,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { OrphanAttempt, OrphanStatement } from './catalogDelete';
import { AvisoConfirmacion, sinDobleClic, type Aviso } from './confirmacion';
import { useLocale, useStrings } from './i18n';
import { numero } from './KpiLine';
import { kpiSheet } from './kpiSheets';
import { KpiStatusMark } from './KpiStatusMark';
import { BotonMas, devolverFoco, useFocoDentro } from './ProcessCard';
import { ceder, FILAS_POR_TANDA, unaLinea } from './RiskRegister';

/** The device's calendar date of `instant`: "today", and the date of a simulated value. */
export function fechaLocal(instant: Date | string): string {
  const d = new Date(instant);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A text of the user's: only an unbroken run longer than any word (an id, a URL) may be cut. */
export const texto = (t: string): React.ReactNode => t.split(/(\S{31,})/).map((s, i) => (i % 2 === 1 ? <span key={i} className="kpi-corrido">{s}</span> : s));

/** By process id, the names of the elements of those in `procesos`; no entry when its model cannot be read. */
export async function nombresDeElementos(documento: ProjectDocument, procesos: ReadonlySet<string>, vigente: () => boolean): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
  const elementos = new Map<string, ReadonlyMap<string, string>>();
  for (const p of processesOf(documento)) {
    if (p.id === undefined || !procesos.has(p.id)) continue;
    await ceder();
    if (!vigente()) break;
    try {
      const roots = new Set(processIds(p.model.xml));
      elementos.set(p.id, new Map(Object.entries(await annotatableElements(p.model.xml)).flatMap(([id, e]) => (roots.has(id) ? [] : [[id, e.name] as const]))));
    } catch { /* Unreadable: the board lists it; whether an element is there is not known. */ }
  }
  return elementos;
}

/** A run that could not be read may have been the newest one (as `lila kpi status`). */
export const corridaSinLeer = (documento: ProjectDocument, slug: string | undefined): boolean =>
  slug !== undefined && (documento.problems ?? []).some((p) => /(^|\/)runs\//.test(p.file) && (p.file.startsWith(`processes/${slug}/runs/`) || p.file.startsWith('runs/')));

interface Leido {
  readonly revision: unknown;
  readonly documento: ProjectDocument;
  readonly today: string;
  readonly index: UsageIndex;
  readonly unreadable: readonly { readonly id?: string; readonly name: string }[];
}

interface Filas {
  readonly de: Leido;
  readonly proceso: string;
  readonly readings: readonly KpiReading[];
  /** By process id, the names of its elements; no entry when its model cannot be read. */
  readonly elementos: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

export interface KpiBoardProps {
  /** The repository as it is now. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** A new value when the repository changed: the board reads it again. */
  revision?: unknown;
  /** Which opened document this is: a copy of the project has the same id, a reload keeps the number. */
  apertura: number;
  /** Settings → Advanced: KPIs and elements show their id too. */
  mostrarIds: boolean;
  /** Opens the process and selects `element`, or nothing for the process itself; the board has closed. */
  onIr: (destino: { readonly slug: string; readonly element: string; readonly nombre: string }, delProceso: boolean) => void;
  /** Opens the KPI on the series of the row (#969), over the board. */
  onAbrirKpi: (id: string, lugar: KpiPlace | null) => void;
  /** #971: opens the import of values, over the board; without it there is no button. */
  onImportar?: (() => void) | undefined;
  /** #971: saves an export (the app's save dialog or download); resolves to why it could not. */
  onExportar?: ((tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => Promise<string | null>) | undefined;
  /** Deletes the measurements of a KPI that does not exist, if the repository still holds what `visto` shows. */
  onBorrar: (visto: OrphanStatement) => OrphanAttempt;
  onCerrar: () => void;
}

export function KpiBoard({ leer, revision, apertura, mostrarIds, onIr, onAbrirKpi, onImportar, onExportar, onBorrar, onCerrar }: KpiBoardProps): React.JSX.Element {
  const S = useStrings();
  const K = S.tableroKpi;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [leido, setLeido] = useState<Leido | null>(null);
  const [proceso, setProceso] = useState('');
  const [calculadas, setCalculadas] = useState<Filas | null>(null);
  const [avisos, setAvisos] = useState<{ readonly de: Leido; readonly textos: readonly string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limite, setLimite] = useState(FILAS_POR_TANDA);
  const [limiteAvisos, setLimiteAvisos] = useState(FILAS_POR_TANDA);
  /** The delete being confirmed, and what had to be said instead of going on. */
  const [borrando, setBorrando] = useState<OrphanStatement | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  /** #971: what has to be said of the last export. */
  const [exportado, setExportado] = useState<readonly string[]>([]);
  const exportando = useRef(false);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    titulo.current?.focus();
  }, []);

  // A notice about what was not deleted says nothing of what a later change brought.
  useEffect(() => { setAviso((a) => (a?.fin === true ? null : a)); }, [revision]);

  useEffect(() => {
    let vigente = true;
    void (async () => {
      try {
        setError(null);
        const { documento } = await leer();
        const { index, unreadable } = await usageOfReadable(documento, { locale, pause: ceder });
        if (vigente) setLeido({ revision, documento, today: fechaLocal(new Date()), index, unreadable });
      } catch (e) {
        if (vigente) setError(unaLinea(e));
      }
    })();
    return () => { vigente = false; };
  }, [revision, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  const elegido = leido !== null && processesOf(leido.documento).some((p) => p.id === proceso) ? proceso : '';

  useEffect(() => {
    if (leido === null) return undefined;
    let vigente = true;
    void (async () => {
      try {
        const readings = await kpiReadings(leido.documento, leido.index, { today: leido.today, ...(elegido === '' ? {} : { process: elegido }) });
        const nombrados = new Set(readings.flatMap((r) => [r.place, r.at]).flatMap((p) => (p?.element === undefined ? [] : [p.process])));
        const elementos = await nombresDeElementos(leido.documento, nombrados, () => vigente);
        if (vigente) setCalculadas({ de: leido, proceso: elegido, readings, elementos });
      } catch (e) {
        if (vigente) setError(unaLinea(e));
      }
    })();
    return () => { vigente = false; };
  }, [leido, elegido]);

  useEffect(() => {
    if (leido === null) return undefined;
    let vigente = true;
    void (async () => {
      try {
        const medidas = await measurementWarnings(leido.documento, { locale, pause: ceder });
        const textos = [...kpiWarnings(leido.documento, leido.index, locale), ...medidas].map((w) => w.message);
        if (vigente) setAvisos({ de: leido, textos });
      } catch (e) {
        if (vigente) setError(unaLinea(e));
      }
    })();
    return () => { vigente = false; };
  }, [leido, locale]);

  // Rows of another document never stay up: after a reload, an undo or another project they would act on it.
  const actual = leido !== null && leido.revision === revision ? leido : null;
  const filas = calculadas !== null && calculadas.de === actual && calculadas.proceso === elegido ? calculadas : null;
  const documento = actual?.documento;
  const catalog = documento?.catalog ?? [];
  const kpis = new Map(catalog.filter((o) => o.type === 'kpi').map((o) => [o.id, o]));
  const roles = new Map(catalog.filter((o) => o.type === 'role').map((o) => [o.id, o.name]));
  const procesos = documento === undefined ? [] : processesOf(documento);
  const porId = new Map(procesos.flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const])));
  // An empty file holds nothing to delete, and the engine does not warn about it either.
  const huerfanas = (documento?.measurements ?? []).filter((file) => !kpis.has(file.id) && file.measurements.length > 0);
  const textos = avisos !== null && avisos.de === actual ? avisos.textos : [];

  // Which KPIs a process that cannot be read links to is not known.
  const sinLeerElegido = elegido !== '' && actual?.unreadable.some((p) => p.id === elegido) === true;
  const readings = filas?.readings ?? [];
  const cuenta = { met: 0, near: 0, missed: 0, old: 0, none: 0 };
  for (const r of readings) cuenta[r.old !== null ? 'old' : r.status ?? 'none']++;

  useFocoDentro(dialogo, titulo, [filas, borrando]);

  // #1045: what was being confirmed is gone (its KPI came back, another project): said, not dropped.
  const perdido = borrando !== null && documento !== undefined
    && (borrando.opened !== apertura || !huerfanas.some((f) => f.id === borrando.kpi));
  useEffect(() => {
    if (!perdido) return;
    setBorrando(null);
    setAviso({ texto: K.yaNoEsta, fin: true });
  }, [perdido]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Closes and puts the focus back where it was; a File menu entry is hidden by now, so its menu button takes it. */
  function cerrar(): void {
    dialogo.current?.close();
    devolverFoco(previo.current);
    onCerrar();
  }

  const conId = (nombre: string, id: string): React.JSX.Element => <>{texto(nombre)}{mostrarIds && nombre !== id && <span className="registro-id">{texto(id)}</span>}</>;

  function lugar(r: KpiReading): React.JSX.Element | string {
    // With a process chosen, `at` is the place asked about and `place` where the value was measured.
    const at = r.at ?? r.place;
    if (at === null) return K.completo;
    const entero = r.place === null;
    const p = porId.get(at.process);
    if (p === undefined) return <span className="no-resuelto">{texto(K.procesoAusente(at.process))}</span>;
    const nombres = filas!.elementos.get(at.process);
    const nombre = at.element === undefined ? undefined : nombres?.get(at.element);
    const falta = at.element !== undefined && nombres !== undefined && nombre === undefined;
    const donde = at.element === undefined ? p.name : `${p.name} › ${nombre || at.element}`;
    if (falta) return <span className="no-resuelto">{texto(K.elementoAusente(donde))}</span>;
    const boton = (
      <button type="button" className="catalogo-uso" title={K.irA(donde)} onClick={() => {
        cerrar();
        onIr({ slug: p.slug, element: at.element ?? '', nombre: nombre || at.element || p.name }, at.element === undefined);
      }}>{at.element === undefined ? texto(donde) : conId(donde, at.element)}</button>
    );
    return entero ? <>{K.completoEn} {boton}</> : boton;
  }

  /** The series a row shows: a row of a process without a value names the place asked about, not the series read. */
  const serieDe = (r: KpiReading, kpi: CatalogObject): KpiPlace | null => (r.at === undefined || r.value !== null || kpi['source'] === 'simulated'
    ? r.place
    : kpiSeriesPlace(documento!, { kpi: r.kpi, ...r.at, today: actual!.today }));

  function fila(r: KpiReading, i: number): React.JSX.Element {
    const kpi: CatalogObject = kpis.get(r.kpi)!;
    const { value } = r;
    const owner = typeof kpi['ownerRef'] === 'string' ? kpi['ownerRef'] : undefined;
    const target = typeof kpi['target'] === 'number' ? <>{numero(kpi['target'])}{typeof kpi['unit'] === 'string' && <> {texto(kpi['unit'])}</>}</> : '—';
    const fecha = value === null ? '' : value.date === null ? K.sinFecha : value.source === 'simulated' ? fechaLocal(value.date) : value.date;
    const porque = r.reason === undefined ? '' : (Object.hasOwn(K.motivos, r.reason) ? K.motivos[r.reason as keyof typeof K.motivos] : r.reason);
    const at = r.at ?? r.place;
    const slug = at === null ? undefined : porId.get(at.process)?.slug;
    const sinLeer = kpi['source'] === 'simulated' && corridaSinLeer(documento!, slug);
    // The colon is in the attribute: the stylesheet holds no text of its own.
    const celda = (clase: string | undefined, columna: keyof typeof K.columnas, contenido: React.ReactNode): React.JSX.Element =>
      <td className={clase} data-columna={`${K.columnas[columna]}: `}>{contenido}</td>;
    return (
      <tr key={`${r.kpi} ${i}`}>
        <th scope="row">
          <button type="button" className="catalogo-uso" title={K.abrirKpi(kpi.name)} onClick={() => onAbrirKpi(kpi.id, serieDe(r, kpi))}>{conId(kpi.name, kpi.id)}</button>
        </th>
        {celda(undefined, 'lugar', lugar(r))}
        {celda('kpi-valor', 'valor', <>
          {value === null ? porque : <>{numero(value.value)}{value.unit !== undefined && <> {texto(value.unit)}</>}</>}
          {sinLeer && <span className="kpi-nota">{K.corridaSinLeer}</span>}
        </>)}
        {celda(undefined, 'meta', target)}
        {celda(undefined, 'estado', <>
          <KpiStatusMark status={r.status} hasValue={value !== null} old={r.old} date={fecha} />
          {value !== null && r.status === null && <span className="kpi-nota">{porque}</span>}
        </>)}
        {celda(undefined, 'origen', value === null ? '—' : <>
          {K.fuentes[value.source]}
          {value.origin !== undefined && <span className="kpi-nota">{texto(value.origin)}</span>}
        </>)}
        {celda('registro-fecha', 'fecha', fecha || '—')}
        {celda(undefined, 'responsable', owner === undefined ? '—' : roles.has(owner) ? texto(roles.get(owner)!) : <span className="no-resuelto">{texto(S.catalogo.noEnCatalogo(owner))}</span>)}
      </tr>
    );
  }

  /** #971: the engine's sheet of what the repository holds now; a second click while one is made does nothing. */
  async function exportar(formato: 'xlsx' | 'csv'): Promise<void> {
    if (exportando.current) return;
    exportando.current = true;
    setExportado([]);
    try {
      const { documento: actual } = await leer();
      const hoja = await kpiSheet(actual, formato, locale);
      const fallo = await onExportar!(formato, hoja.data);
      // Said in the dialog: the app's own notice is behind it.
      setExportado(fallo !== null ? [K.errorExportar(fallo)] : [
        ...(hoja.incomplete > 0 ? [K.exportIncompleto(hoja.incomplete)] : []),
        ...(hoja.unread.length > 0 ? [K.exportSinArchivo(hoja.unread.join(', '))] : []),
      ]);
    } catch (e) {
      setExportado([K.errorExportar(unaLinea(e))]);
    } finally {
      exportando.current = false;
    }
  }

  function confirmarBorrado(): void {
    try {
      const hecho = onBorrar(borrando!);
      if (hecho.state === 'asked') {
        setBorrando(hecho.says);
        setAviso({ texto: K.cambiado, fin: false });
        return;
      }
      setBorrando(null);
      setAviso(hecho.state === 'gone' ? { texto: K.yaNoEsta, fin: true } : null);
    } catch (e) {
      setBorrando(null);
      setAviso({ texto: unaLinea(e), fin: true });
    }
  }

  /** Back to the button that asked, so the list is not walked again. */
  function cancelarBorrado(kpi: string): void {
    flushSync(() => { setBorrando(null); setAviso(null); });
    // Found by comparing: an id is the user's text and does not go into a selector.
    [...dialogo.current?.querySelectorAll<HTMLElement>('li[data-kpi]') ?? []].find((li) => li.dataset['kpi'] === kpi)?.querySelector('button')?.focus();
  }

  function pedirBorrado(kpi: string): void {
    const file = huerfanas.find((f) => f.id === kpi)!;
    setAviso(null);
    setBorrando({ opened: apertura, kpi, measurements: file.measurements });
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo tablero-kpi"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 ref={titulo} id={`${base}-titulo`} tabIndex={-1}>{K.titulo}</h2>
        {porId.size > 0 && <label className="kpi-filtro">{K.proceso}
          <select value={elegido} onChange={(e) => { setProceso(e.target.value); setLimite(FILAS_POR_TANDA); }}>
            <option value="">{K.todos}</option>
            {[...porId].map(([id, p]) => <option key={id} value={id}>{p.name}</option>)}
          </select>
        </label>}
        {onImportar !== undefined && <button type="button" className="boton" onClick={onImportar}>{K.importar}</button>}
        {onExportar !== undefined && (['xlsx', 'csv'] as const).map((formato) => (
          <button key={formato} type="button" className="boton" onClick={() => void exportar(formato)}>{K.exportar(formato.toUpperCase(), elegido !== '')}</button>
        ))}
        <button type="button" className="boton" onClick={cerrar}>{K.cerrar}</button>
      </header>
      <div className="registro-cuerpo">
        {exportado.map((t) => <p key={t} className="catalogo-error" role="status">{texto(t)}</p>)}
        {error !== null && <p className="catalogo-error" role="alert">{K.error(error)}</p>}
        {error === null && filas === null && <p className="catalogo-vacio" role="status">{K.pendiente}</p>}
        {aviso !== null && borrando === null && <AvisoConfirmacion aviso={aviso} detalle={`${base}-borrar`} />}
        {filas !== null && <>
          {actual!.unreadable.length > 0 && <p className="catalogo-error" role="status">{K.ilegibles(actual!.unreadable.length, actual!.unreadable.map((p) => p.name).join(', '))}</p>}
          {sinLeerElegido && kpis.size > 0 && <p className="catalogo-vacio">{K.procesoSinLeer}</p>}
          {readings.length === 0 ? (!sinLeerElegido || kpis.size === 0) && <p className="catalogo-vacio">{kpis.size === 0 ? K.vacio : K.vacioProceso}</p> : <>
            <ul className="kpi-cuentas" aria-label={K.cuentas}>
              {(['met', 'near', 'missed'] as const).map((s) => <li key={s} data-cuenta={s}><KpiStatusMark status={s} />: {cuenta[s]}</li>)}
              <li data-cuenta="old">{K.antiguos}: {cuenta.old}</li>
              <li data-cuenta="none">{K.sinEstado}: {cuenta.none}</li>
            </ul>
            <div>
              <table className="registro-tabla kpi-tabla">
                <caption>{elegido === '' ? K.todos : porId.get(elegido)!.name}</caption>
                <thead><tr>{Object.values(K.columnas).map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                <tbody>{readings.slice(0, limite).map(fila)}</tbody>
              </table>
              <BotonMas vistos={limite} total={readings.length} paso={FILAS_POR_TANDA} texto={K.mas} onMas={setLimite} filas="tbody > tr" />
            </div>
          </>}
          {huerfanas.length > 0 && <section aria-labelledby={`${base}-huerfanas`}>
            <h3 id={`${base}-huerfanas`}>{K.sinKpi}</h3>
            <ul className="kpi-huerfanas">
              {huerfanas.map((file) => (
                <li key={file.id} data-kpi={file.id}>
                  <span><code>{file.id}</code> — {K.mediciones(file.measurements.length)}</span>
                  {borrando?.kpi !== file.id && <button type="button" className="boton" aria-label={K.borrarDe(file.id)} onClick={() => pedirBorrado(file.id)}>{K.borrar}</button>}
                  {borrando?.kpi === file.id && <div className="kpi-confirmar">
                    {aviso !== null && <AvisoConfirmacion aviso={aviso} detalle={`${base}-borrar`} />}
                    <p id={`${base}-borrar`}>{K.confirmar(borrando.measurements.length, file.id, S.catalogo.deshacer)}</p>
                    <button type="button" className="boton" onClickCapture={sinDobleClic} onClick={confirmarBorrado}>{K.borrarSi}</button>
                    <button type="button" className="boton" autoFocus onClick={() => cancelarBorrado(file.id)}>{S.app.cancelar}</button>
                  </div>}
                </li>
              ))}
            </ul>
          </section>}
          {textos.length > 0 && <section aria-labelledby={`${base}-avisos`}>
            <h3 id={`${base}-avisos`}>{K.avisos(textos.length)}</h3>
            <ul className="kpi-avisos">{textos.slice(0, limiteAvisos).map((t, i) => <li key={`${t} ${i}`}>{t}</li>)}</ul>
            <BotonMas vistos={limiteAvisos} total={textos.length} paso={FILAS_POR_TANDA} texto={K.mas} onMas={setLimiteAvisos} />
          </section>}
        </>}
      </div>
    </dialog>
  );
}
