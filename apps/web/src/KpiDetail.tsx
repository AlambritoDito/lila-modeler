/**
 * One KPI (#969, RM-05 § 4, § 5.3, § 6.3): a series of it, its last value, its line and its values.
 * A modal `<dialog>`, over the board or the catalog panel when opened from them, which come back as
 * they were when it closes. Read-only.
 *
 * Nothing about KPIs is computed here: the last value is `kpiReadings`'s and what goes on the line
 * `kpiSeries`'s, over the document `leer` gives.
 */
import {
  compareMeasurements, kpiReadings, kpiSeries, processesOf, readableField, usageOfReadable,
  type CatalogObject, type KpiPlace, type KpiReading, type KpiSeries, type ProjectDocument, type UsageIndex,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useStrings } from './i18n';
import { corridaSinLeer, fechaLocal, nombresDeElementos, texto } from './KpiBoard';
import { KpiLine, numero } from './KpiLine';
import { KpiStatusMark } from './KpiStatusMark';
import { BotonMas, devolverFoco, useAnfitrion, useFocoDentro } from './ProcessCard';
import { ceder, FILAS_POR_TANDA, unaLinea } from './RiskRegister';

interface Leido {
  readonly revision: unknown;
  readonly documento: ProjectDocument;
  readonly today: string;
  readonly readings: readonly KpiReading[];
  readonly elementos: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

export interface KpiDetailProps {
  /** The repository as it is now. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** A new value when the repository changed: the KPI is read again. */
  revision?: unknown;
  kpi: string;
  /** The series to show first; `null`: the first there is. */
  lugar?: KpiPlace | null;
  /** Settings → Advanced: the KPI and elements show their id too. */
  mostrarIds: boolean;
  /** «Open in the catalog», when it was not opened from there; the dialog has closed by then. */
  onCatalogo?: ((id: string) => void) | undefined;
  onCerrar: () => void;
}

const clave = (p: { readonly process?: string; readonly element?: string } | null): string => JSON.stringify([p?.process ?? null, p?.element ?? null]);
/** Only the simulated readings look at the links: a measured KPI is not made to parse every process. */
const SIN_USOS: UsageIndex = { uses: {}, unresolved: [], poolLinks: [], duplicateProcessIds: [] };

export function KpiDetail({ leer, revision, kpi, lugar = null, mostrarIds, onCatalogo, onCerrar }: KpiDetailProps): React.JSX.Element {
  const S = useStrings();
  const D = S.detalleKpi;
  const K = S.tableroKpi;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Both captured on the first render, before anything here moves the focus or opens a dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const restaurar = useAnfitrion();
  const base = useId();
  /** The project it was opened on: a KPI of another one with the same id is not this one. */
  const proyecto = useRef<string | null>(null);
  const [leido, setLeido] = useState<Leido | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The series chosen; `null`: the first there is (the whole indicator, when it has one). */
  const [elegida, setElegida] = useState(() => (lugar === null ? null : clave(lugar)));
  const [limite, setLimite] = useState(FILAS_POR_TANDA);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    titulo.current?.focus();
  }, []);

  useEffect(() => {
    let vigente = true;
    void (async () => {
      try {
        setError(null);
        const { documento } = await leer();
        proyecto.current ??= documento.id;
        const today = fechaLocal(new Date());
        const objeto = documento.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);
        const index = objeto?.['source'] === 'simulated' ? (await usageOfReadable(documento, { locale, pause: ceder })).index : SIN_USOS;
        const readings = await kpiReadings(documento, index, { today, kpi });
        const lugares = [lugar, ...readings.map((r) => r.place), ...(documento.measurements?.find((f) => f.id === kpi)?.measurements ?? [])];
        const nombrados = new Set(lugares.flatMap((p) => (p?.element === undefined ? [] : [p.process!])));
        const elementos = await nombresDeElementos(documento, nombrados, () => vigente);
        if (vigente) setLeido({ revision, documento, today, readings, elementos });
      } catch (e) {
        if (vigente) setError(unaLinea(e));
      }
    })();
    return () => { vigente = false; };
  }, [revision, kpi, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  // Data of another revision is never shown: after a reload, an undo or another project it says nothing.
  const actual = leido !== null && leido.revision === revision ? leido : null;
  const documento = actual?.documento;
  const otroProyecto = documento !== undefined && documento.id !== proyecto.current;
  const objeto: CatalogObject | undefined = otroProyecto ? undefined : documento?.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);

  useFocoDentro(dialogo, titulo, [actual]);

  /** Closes and shows again the dialog it was opened over, with the focus where it was. */
  function cerrar(): void {
    dialogo.current?.close();
    restaurar();
    devolverFoco(previo.current);
    onCerrar();
  }

  // As the engine reads them: an invalid field counts as absent.
  const unidad = objeto === undefined ? undefined : readableField(objeto, 'unit') as string | undefined;
  const meta = objeto === undefined ? undefined : readableField(objeto, 'target') as number | undefined;
  const simulado = objeto?.['source'] === 'simulated';
  const mediciones = objeto === undefined ? [] : documento!.measurements?.find((f) => f.id === kpi)?.measurements ?? [];

  /** The places there is something to show for: those read and those measured. */
  const lugares = new Map<string, KpiPlace | null>();
  if (objeto !== undefined) {
    for (const r of actual!.readings) lugares.set(clave(r.place), r.place);
    for (const m of [...mediciones].sort(compareMeasurements)) {
      if (!lugares.has(clave(m))) lugares.set(clave(m), m.process === undefined ? null : { process: m.process, ...(m.element === undefined ? {} : { element: m.element }) });
    }
    // Asked for by a row without a value: it stays offered, and says so.
    if (lugar !== null && elegida === clave(lugar) && !lugares.has(elegida)) lugares.set(elegida, lugar);
  }
  const serie = elegida !== null && lugares.has(elegida) ? elegida : lugares.keys().next().value ?? clave(null);
  const sitio = lugares.get(serie) ?? null;

  function nombreDe(p: KpiPlace | null): { readonly nombre: string; readonly falta: boolean } {
    if (p === null) return { nombre: K.completo, falta: false };
    const proceso = processesOf(documento!).find((x) => x.id === p.process);
    if (proceso === undefined) return { nombre: K.procesoAusente(p.element === undefined ? p.process : `${p.process} › ${p.element}`), falta: true };
    if (p.element === undefined) return { nombre: proceso.name, falta: false };
    const nombres = actual!.elementos.get(p.process);
    const nombre = nombres?.get(p.element);
    const donde = `${proceso.name} › ${nombre || p.element}${mostrarIds && nombre ? ` (${p.element})` : ''}`;
    // A model that cannot be read says nothing about what it holds.
    return nombres !== undefined && nombre === undefined ? { nombre: K.elementoAusente(donde), falta: true } : { nombre: donde, falta: false };
  }

  function contenido(): React.JSX.Element {
    const datos = actual!;
    const { today } = datos;
    const lectura = datos.readings.find((r) => clave(r.place) === serie);
    const valor = lectura?.value ?? null;
    const fecha = valor === null ? '' : valor.date === null ? K.sinFecha : valor.source === 'simulated' ? fechaLocal(valor.date) : valor.date;
    const porque = lectura?.reason === undefined ? '' : (Object.hasOwn(K.motivos, lectura.reason) ? K.motivos[lectura.reason as keyof typeof K.motivos] : lectura.reason);
    const historia = kpiSeries(documento!, { kpi, ...(sitio === null ? {} : sitio), today });
    // Which entry is left out of the line and why is the engine's answer, as are the counts.
    const filas = [...historia.entries].reverse();
    const ilegible = historia.reason !== undefined;
    const sinLeer = simulado && sitio !== null && corridaSinLeer(documento!, processesOf(documento!).find((p) => p.id === sitio.process)?.slug);
    const fuera = [
      historia.conflicts.length > 0 ? D.fueraConflictos(historia.conflicts.length) : '',
      historia.otherUnit > 0 ? D.fueraUnidad(historia.otherUnit) : '',
      historia.future.length > 0 ? D.fueraFuturos(historia.future.length) : '',
      historia.older > 0 ? D.anteriores(historia.older) : '',
    ].filter((t) => t !== '');
    const dato = (nombre: string, dicho: React.ReactNode): React.JSX.Element => <><dt>{nombre}</dt><dd>{dicho}</dd></>;
    const motivo = { conflict: D.marcas.conflicto, 'other-unit': D.marcas.otraUnidad, future: D.marcas.futuro };
    const marcas = ({ leftOut }: KpiSeries['entries'][number]): string[] => [
      ...(simulado ? [D.marcas.pasado] : []),
      ...(leftOut === undefined ? [] : [motivo[leftOut]]),
    ];
    const celda = (clase: string | undefined, columna: keyof typeof D.columnas, dicho: React.ReactNode): React.JSX.Element =>
      <td className={clase} data-columna={`${D.columnas[columna]}: `}>{dicho}</td>;

    return <>
      <label className="kpi-filtro">{D.serie}
        <select value={serie} onChange={(e) => { setElegida(e.target.value); setLimite(FILAS_POR_TANDA); }}>
          {[...lugares].map(([id, p]) => <option key={id} value={id}>{nombreDe(p).nombre}</option>)}
        </select>
      </label>
      {/* The option has the id and cannot be styled: the mark under it says it once more in words, not the name. */}
      {nombreDe(sitio).falta && <p className="kpi-sin-resolver"><span className="no-resuelto">{D.sinResolver}</span></p>}
      <section aria-labelledby={`${base}-ultimo`}>
        <h3 id={`${base}-ultimo`}>{D.ultimo}</h3>
        <dl className="kpi-ultimo">
          {dato(K.columnas.valor, <>
            {valor === null ? porque || K.sinValor : <>{numero(valor.value)}{valor.unit !== undefined && <> {texto(valor.unit)}</>}</>}
            {sinLeer && <span className="kpi-nota">{K.corridaSinLeer}</span>}
          </>)}
          {dato(K.columnas.estado, <>
            <KpiStatusMark status={lectura?.status ?? null} hasValue={valor !== null} old={lectura?.old ?? null} date={fecha} />
            {valor !== null && lectura?.status === null && <span className="kpi-nota">{porque}</span>}
          </>)}
          {dato(K.columnas.meta, meta === undefined ? '—' : <>{numero(meta)}{unidad !== undefined && <> {texto(unidad)}</>}</>)}
          {valor !== null && <>
            {dato(K.columnas.origen, K.fuentes[valor.source])}
            {dato(K.columnas.fecha, <span className="kpi-fecha">{fecha}</span>)}
            {valor.origin !== undefined && dato(D.columnas.origen, texto(valor.origin))}
          </>}
        </dl>
      </section>
      {ilegible ? <p className="catalogo-error" role="status">{K.motivos.unreadable}</p> : <>
        {simulado ? <p className="catalogo-nota">{D.simuladoSinLinea}</p> : <section aria-labelledby={`${base}-linea`}>
          <h3 id={`${base}-linea`}>{D.linea}</h3>
          {historia.points.length === 0
            ? <p className="catalogo-vacio">{D.sinPuntos}</p>
            : <KpiLine points={historia.points} target={meta} unit={unidad} titulo={D.tituloLinea(objeto!.name, nombreDe(sitio).nombre)} />}
          {fuera.length > 0 && <ul className="kpi-fuera">{fuera.map((t) => <li key={t}>{t}</li>)}</ul>}
        </section>}
        {filas.length === 0 ? <p className="catalogo-vacio">{D.sinMediciones}</p> : <div>
          <table className="registro-tabla kpi-tabla kpi-valores">
            <caption>{simulado ? D.pasados : D.valores}</caption>
            <thead><tr>{Object.values(D.columnas).map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>{filas.slice(0, limite).map((fila, i) => {
              const m = fila.measurement;
              const notas = marcas(fila);
              return <tr key={`${serie} ${i}`}>
                <th scope="row" className="registro-fecha">{m.date}</th>
                {/* One value in one line, unless its unit is an unbroken run longer than any word. */}
                {celda('kpi-valor', 'valor', <span className={(m.unit?.length ?? 0) > 30 ? undefined : 'kpi-junto'}>{numero(m.value)}{m.unit !== undefined && <> {texto(m.unit)}</>}</span>)}
                {celda(undefined, 'fuente', K.fuentes[m.source])}
                {celda(undefined, 'origen', m.origin === undefined ? '—' : texto(m.origin))}
                {celda(undefined, 'notas', notas.length === 0 ? '—' : notas.map((t) => <span key={t} className="kpi-marca-fila">{t}</span>))}
              </tr>;
            })}</tbody>
          </table>
          <BotonMas vistos={limite} total={filas.length} paso={FILAS_POR_TANDA} texto={K.mas} onMas={setLimite} filas="tbody > tr" />
        </div>}
      </>}
      <p className="catalogo-nota">{D.copias}</p>
    </>;
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo detalle-kpi"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 ref={titulo} id={`${base}-titulo`} tabIndex={-1}>
          {objeto === undefined ? 'KPI' : texto(objeto.name)}
          {objeto !== undefined && mostrarIds && objeto.name !== objeto.id && <span className="registro-id">{texto(objeto.id)}</span>}
        </h2>
        {onCatalogo !== undefined && objeto !== undefined && <button type="button" className="boton" onClick={() => { dialogo.current?.close(); onCatalogo(kpi); }}>{D.enCatalogo}</button>}
        <button type="button" className="boton" onClick={cerrar}>{K.cerrar}</button>
      </header>
      {/* Focusable: the line and the table hold no control, and the arrow keys have to reach them. */}
      <div className="registro-cuerpo" role="region" aria-labelledby={`${base}-titulo`} tabIndex={0}>
        {error !== null ? <p className="catalogo-error" role="alert">{K.error(error)}</p>
          : actual === null ? <p className="catalogo-vacio" role="status">{K.pendiente}</p>
            : objeto === undefined ? <p className="catalogo-vacio" role="status">{otroProyecto ? D.otroProyecto : D.yaNoEsta}</p>
              : contenido()}
      </div>
    </dialog>
  );
}
