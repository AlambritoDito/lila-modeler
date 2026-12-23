/**
 * One KPI (#969, RM-05 § 4, § 5.3, § 6.3): a series of it, its last value, its line and its values.
 * A modal `<dialog>`, over the board or the catalog panel when opened from them, which come back as
 * they were when it closes.
 *
 * Nothing about KPIs is computed here: the last value is `kpiReadings`'s and what goes on the line
 * `kpiSeries`'s, over the document `leer` gives. #970: its values are written through `onRecord`,
 * `onDelete` and `onRelabel`; without them it is read-only.
 */
import {
  compareMeasurements, isEditableCatalogObject, kpiLinkedPlaces, kpiReadings, kpiSeries, measurementPath, processesOf, readableField, usageOfReadable,
  type CatalogObject, type KpiPlace, type KpiReading, type KpiSeries, type Measurement, type ProjectDocument, type UsageIndex,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useStrings } from './i18n';
import { corridaSinLeer, fechaLocal, nombresDeElementos, texto } from './KpiBoard';
import { KpiLine, numero } from './KpiLine';
import { KpiStatusMark } from './KpiStatusMark';
import { KpiValueForm, KpiValuesConfirm, refusalText, type KpiStatement, type NamedPlace } from './KpiValueForm';
import { otherUnits, type Busy, type DeleteAttempt, type DeleteStatement, type RecordAttempt, type RecordStatement, type RelabelAttempt, type RelabelStatement } from './kpiWrite';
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
  /** Which opened document this is: a copy of the project has the same id, a reload keeps the number. */
  apertura: number;
  kpi: string;
  /** The series to show first; `null`: the first there is. */
  lugar?: KpiPlace | null;
  /** Settings → Advanced: the KPI and elements show their id too. */
  mostrarIds: boolean;
  /** «Open in the catalog», when it was not opened from there; the dialog has closed by then. */
  onCatalogo?: ((id: string) => void) | undefined;
  /** #970: each writes only on what its statement shows, or says what there is now (`kpiWrite.ts`). */
  onRecord?: ((visto: RecordStatement) => RecordAttempt | Busy) | undefined;
  onDelete?: ((visto: DeleteStatement) => DeleteAttempt | Busy) | undefined;
  onRelabel?: ((visto: RelabelStatement) => RelabelAttempt | Busy) | undefined;
  onCerrar: () => void;
}

/** #970: the form open: a new value from `lugar`, or the correction of one. */
interface Formulario {
  readonly n: number;
  /** `undefined`: a new value whose place is to be chosen. */
  readonly lugar: KpiPlace | null | undefined;
  readonly corrige?: { readonly entry: Measurement; readonly stored: readonly Measurement[] };
}

const clave = (p: { readonly process?: string; readonly element?: string } | null): string => JSON.stringify([p?.process ?? null, p?.element ?? null]);
/** Only the simulated readings look at the links: a measured KPI is not made to parse every process. */
const SIN_USOS: UsageIndex = { uses: {}, unresolved: [], poolLinks: [], duplicateProcessIds: [] };

export function KpiDetail({ leer, revision, apertura, kpi, lugar = null, mostrarIds, onCatalogo, onRecord, onDelete, onRelabel, onCerrar }: KpiDetailProps): React.JSX.Element {
  const S = useStrings();
  const D = S.detalleKpi;
  const K = S.tableroKpi;
  const V = S.valoresKpi;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Both captured on the first render, before anything here moves the focus or opens a dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const restaurar = useAnfitrion();
  const base = useId();
  /** The document it was opened on: the KPI of another one is not this one, nor is that of a copy with the same project id. */
  const abierto = useRef(apertura).current;
  const otroProyecto = apertura !== abierto;
  const [leido, setLeido] = useState<Leido | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The series chosen; `null`: the first there is (the whole indicator, when it has one). */
  const [elegida, setElegida] = useState(() => (lugar === null ? null : clave(lugar)));
  const [limite, setLimite] = useState(FILAS_POR_TANDA);
  const [formulario, setFormulario] = useState<Formulario | null>(null);
  const [pregunta, setPregunta] = useState<KpiStatement | null>(null);
  /** What was just written. */
  const [hecho, setHecho] = useState<string | null>(null);
  /** The way out that was held because it would drop what is typed: asked again, it goes on. */
  const [espera, setEspera] = useState<string | null>(null);
  const borrador = useRef<(() => boolean) | null>(null);
  /** The control that takes the focus back, by its `data-foco`, once it is on screen again: after the form and after a question. */
  const vuelve = useRef<string | null>(null);
  const vuelvePregunta = useRef<string | null>(null);
  const [enlazados, setEnlazados] = useState<{ readonly de: ProjectDocument; readonly lugares: readonly KpiPlace[]; readonly elementos: Leido['elementos'] } | null>(null);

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

  // The form offers the places that link the KPI: only then every process is read for them.
  const paraEnlaces = formulario === null || formulario.corrige !== undefined ? undefined : leido?.documento;
  useEffect(() => {
    if (paraEnlaces === undefined) return undefined;
    let vigente = true;
    void (async () => {
      const { index } = await usageOfReadable(paraEnlaces, { locale, pause: ceder });
      const lugares = kpiLinkedPlaces(paraEnlaces, index, kpi);
      const elementos = await nombresDeElementos(paraEnlaces, new Set(lugares.flatMap((p) => (p.element === undefined ? [] : [p.process]))), () => vigente);
      if (vigente) setEnlazados({ de: paraEnlaces, lugares, elementos });
    })().catch(() => undefined); // Without them, any place can still be chosen by hand.
    return () => { vigente = false; };
  }, [paraEnlaces, kpi, locale]);

  // Data of another revision is never shown: after a reload, an undo or another project it says nothing.
  const actual = leido !== null && leido.revision === revision ? leido : null;
  const documento = actual?.documento;
  const objeto: CatalogObject | undefined = otroProyecto ? undefined : documento?.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);

  useFocoDentro(dialogo, titulo, [actual, formulario, pregunta]);
  useEffect(() => {
    if (actual === null || pregunta !== null) return;
    const foco = vuelvePregunta.current ?? (formulario === null ? vuelve.current : null);
    vuelvePregunta.current = null;
    if (foco === null) return;
    // Found by comparing: a date read from a file does not go into a selector.
    const de = (foco: string): HTMLElement | undefined => [...dialogo.current?.querySelectorAll<HTMLElement>('[data-foco]') ?? []].find((b) => b.dataset['foco'] === foco);
    if (dialogo.current?.querySelector('.kpi-formulario')?.contains(document.activeElement) === true) return;
    // A form with something typed stays up under a question, and takes the focus of a row that went.
    (de(foco) ?? dialogo.current?.querySelector<HTMLElement>('.kpi-formulario input[inputmode]') ?? de('nuevo') ?? titulo.current)?.focus();
    if (formulario === null) vuelve.current = null;
  }, [actual, formulario, pregunta]);
  // What was typed for the project being left was discarded there: the notice of `projectAction`.
  useEffect(() => { if (otroProyecto) { setFormulario(null); setPregunta(null); setHecho(null); setEspera(null); } }, [otroProyecto]);

  /** Goes on with `seguir`, unless it would drop what is typed: held once, and said; asked again, it is dropped (#1044). */
  function salir(accion: string, seguir: () => void): void {
    if (borrador.current?.() === true && espera !== accion) { setEspera(accion); return; }
    setEspera(null);
    seguir();
  }
  function abrirFormulario(f: Omit<Formulario, 'n'>, foco: string): void {
    salir(foco, () => {
      setHecho(null); setPregunta(null);
      vuelve.current = foco;
      vuelvePregunta.current = null;
      setFormulario((antes) => ({ ...f, n: (antes?.n ?? 0) + 1 }));
    });
  }
  function preguntar(p: KpiStatement, foco: string): void {
    setHecho(null);
    setEspera(null); // What was held was another action: it is asked again.
    vuelvePregunta.current = foco;
    setPregunta(p);
  }

  const cerrar = (): void => salir('cerrar', cerrarYa);
  /** Closes and shows again the dialog it was opened over, with the focus where it was. */
  function cerrarYa(): void {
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

  /** The last document read, of this project: what the form offers while it is read again. */
  const ultimoLeido = otroProyecto ? null : leido;
  function nombreDe(p: KpiPlace | null, elementos: Leido['elementos'] = ultimoLeido!.elementos): { readonly nombre: string; readonly falta: boolean } {
    if (p === null) return { nombre: K.completo, falta: false };
    const proceso = processesOf(ultimoLeido!.documento).find((x) => x.id === p.process);
    if (proceso === undefined) return { nombre: K.procesoAusente(p.element === undefined ? p.process : `${p.process} › ${p.element}`), falta: true };
    if (p.element === undefined) return { nombre: proceso.name, falta: false };
    const nombres = elementos.get(p.process);
    const nombre = nombres?.get(p.element);
    const donde = `${proceso.name} › ${nombre || p.element}${mostrarIds && nombre ? ` (${p.element})` : ''}`;
    // A model that cannot be read says nothing about what it holds.
    return nombres !== undefined && nombre === undefined ? { nombre: K.elementoAusente(donde), falta: true } : { nombre: donde, falta: false };
  }

  /** #970: whether a new value can be recorded at `p`: in a process that is gone, never. */
  const admite = (p: KpiPlace | null): boolean => p === null || processesOf(ultimoLeido!.documento).some((x) => x.id === p.process);
  /** #970: why no value can be recorded, or `null`. */
  const archivo = measurementPath(kpi);
  const noAdmite = objeto === undefined ? null
    : simulado ? refusalText(S, { kpi, reason: 'simulated' }, 'any')
      : documento!.problems?.some((p) => p.file === archivo) === true ? refusalText(S, { kpi, reason: 'unreadable', file: archivo }, 'any')
        : isEditableCatalogObject(objeto) ? null : refusalText(S, { kpi, reason: 'read-only' }, 'any');

  /** #970: the buttons over the values, the form and the questions; the last two stay up while the KPI is read again. */
  function escritura(): React.JSX.Element | null {
    if (onRecord === undefined || onDelete === undefined || onRelabel === undefined) return null;
    const terminar = (dicho: string | null): void => { setFormulario(null); setPregunta(null); setEspera(null); setHecho(dicho); };
    const kpiLeido = ultimoLeido?.documento.catalog?.find((o) => o.type === 'kpi' && o.id === kpi);
    const fuente = kpiLeido?.['source'];
    const ofrecidos = (): NamedPlace[] => {
      const lista = new Map<string, NamedPlace>([[clave(null), { place: null, name: K.completo }]]);
      const poner = (p: KpiPlace | null, elementos?: Leido['elementos']): void => { if (!lista.has(clave(p))) lista.set(clave(p), { place: p, name: nombreDe(p, elementos).nombre }); };
      if (formulario!.lugar !== undefined) poner(formulario!.lugar);
      for (const p of lugares.values()) if (admite(p)) poner(p);
      if (enlazados !== null && enlazados.de === ultimoLeido!.documento) for (const p of enlazados.lugares) poner(p, enlazados.elementos);
      return [...lista.values()];
    };
    return <section className="kpi-escritura" aria-label={V.titulo}>
      {actual !== null && objeto !== undefined && formulario === null && pregunta === null && <>
        {noAdmite === null ? null : <p className="catalogo-nota">{noAdmite}</p>}
        <div className="acciones">
          {noAdmite === null && <button type="button" className="boton" data-foco="nuevo" onClick={() => abrirFormulario({ lugar: admite(sitio) ? sitio : undefined }, 'nuevo')}>{V.agregar}</button>}
          {otherUnits(documento!, kpi).map(({ unit, stored }, i) => (
            <button key={unit ?? ''} type="button" className="boton" data-foco={`unidad ${i}`} onClick={() => preguntar({ kind: 'relabel', seen: { opened: abierto, kpi, from: unit, to: unidad?.trim() ?? null, stored } }, `unidad ${i}`)}>{V.reetiquetar(stored.length, unit, unidad?.trim() ?? null)}</button>
          ))}
          {mediciones.length > 0 && <button type="button" className="boton" data-foco="todos" onClick={() => preguntar({ kind: 'delete', seen: { opened: abierto, kpi, key: 'all', stored: mediciones }, place: '' }, 'todos')}>{V.eliminarTodos(mediciones.length)}</button>}
        </div>
      </>}
      {hecho !== null && <p className="catalogo-nota" role="status">{hecho}</p>}
      {pregunta !== null && <KpiValuesConfirm key={JSON.stringify([pregunta.kind, vuelvePregunta.current])} statement={pregunta} onDelete={onDelete} onRelabel={onRelabel}
        onDone={(dicho) => { setPregunta(null); setHecho(dicho); }} onCancel={() => setPregunta(null)} />}
      {formulario !== null && ultimoLeido !== null && <KpiValueForm
        key={formulario.n}
        opened={abierto}
        kpi={kpi}
        unit={kpiLeido === undefined ? undefined : readableField(kpiLeido, 'unit') as string | undefined}
        source={fuente === 'manual' || fuente === 'observed' ? fuente : undefined}
        place={formulario.lugar}
        correcting={formulario.corrige}
        places={ofrecidos()}
        processes={processesOf(ultimoLeido.documento).flatMap((p) => (p.id === undefined ? [] : [{ id: p.id, name: p.name }]))}
        elementsOf={async (id) => {
          const nombres = (await nombresDeElementos(ultimoLeido.documento, new Set([id]), () => true)).get(id);
          return nombres === undefined ? null : [...nombres].map(([de, name]) => ({ id: de, name }));
        }}
        today={fechaLocal(new Date())}
        draft={borrador}
        onEdit={() => setEspera(null)}
        onRecord={onRecord}
        onDone={(entry) => {
          // The series of the value recorded, so that it is seen.
          if (entry !== null) setElegida(clave(entry));
          terminar(entry === null ? V.sinCambio : V.registrado(entry.date, `${entry.value}${entry.unit === undefined ? '' : ` ${entry.unit}`}`));
        }}
        onCancel={() => terminar(null)}
      />}
    </section>;
  }

  /** #970: what the row of `fila` offers; both name the date, whose values are all written or deleted together. */
  function accionesDe(m: Measurement, filas: KpiSeries['entries']): React.JSX.Element {
    const stored = filas.filter((f) => f.measurement.date === m.date).map((f) => f.measurement);
    const dicho = `${m.date}, ${numero(m.value)}${m.unit === undefined ? '' : ` ${m.unit}`}`;
    const foco = `${serie} ${m.date}`;
    return <>
      {noAdmite === null && <button type="button" className="boton" data-foco={`corregir ${foco}`} aria-label={V.corregirDe(dicho)} onClick={() => abrirFormulario({ lugar: sitio, corrige: { entry: m, stored } }, `corregir ${foco}`)}>{V.corregirFila}</button>}
      {' '}<button type="button" className="boton" data-foco={`eliminar ${foco}`} aria-label={V.eliminarDe(dicho)} onClick={() => preguntar({ kind: 'delete', seen: { opened: abierto, kpi, key: { place: sitio, date: m.date }, stored }, place: nombreDe(sitio).nombre }, `eliminar ${foco}`)}>{V.eliminarFila}</button>
    </>;
  }

  function contenido(): React.JSX.Element {
    const conAcciones = onRecord !== undefined && onDelete !== undefined;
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
        <select value={serie} onChange={(e) => {
          setElegida(e.target.value); setLimite(FILAS_POR_TANDA);
          // A form nobody has typed in follows the series; one with something typed keeps its place, which it shows.
          if (formulario !== null && formulario.corrige === undefined && borrador.current?.() !== true) {
            const nuevo = lugares.get(e.target.value) ?? null;
            setFormulario({ n: formulario.n + 1, lugar: admite(nuevo) ? nuevo : undefined });
          }
        }}>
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
            <thead><tr>{Object.values(D.columnas).map((c) => <th key={c} scope="col">{c}</th>)}{conAcciones && <th scope="col">{V.acciones}</th>}</tr></thead>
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
                {conAcciones && <td className="kpi-acciones">{accionesDe(m, historia.entries)}</td>}
              </tr>;
            })}</tbody>
          </table>
          <BotonMas vistos={limite} total={filas.length} paso={FILAS_POR_TANDA} texto={K.mas} onMas={setLimite} filas="tbody > tr" />
        </div>}
      </>}
      {formulario === null && <p className="catalogo-nota">{D.copias}</p>}
    </>;
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo detalle-kpi"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      // A held key is one press, not «again», and so is a double click.
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); if (!e.repeat) cerrar(); }
        else if (e.key === 'Enter' && e.repeat) e.preventDefault();
      }}
      onClickCapture={(e) => { if (e.detail > 1 && espera !== null) e.stopPropagation(); }}
    >
      <header className="catalogo-encabezado">
        <h2 ref={titulo} id={`${base}-titulo`} tabIndex={-1}>
          {objeto === undefined ? 'KPI' : texto(objeto.name)}
          {objeto !== undefined && mostrarIds && objeto.name !== objeto.id && <span className="registro-id">{texto(objeto.id)}</span>}
        </h2>
        {onCatalogo !== undefined && objeto !== undefined && <button type="button" className="boton" onClick={() => salir('catalogo', () => { dialogo.current?.close(); onCatalogo(kpi); })}>{D.enCatalogo}</button>}
        <button type="button" className="boton" onClick={cerrar}>{K.cerrar}</button>
      </header>
      {espera !== null && formulario !== null && <p className="catalogo-error" role="alert">{espera === 'cerrar' ? V.sinRegistrarCerrar : V.sinRegistrar}</p>}
      {/* Focusable: the line and the table hold no control, and the arrow keys have to reach them. */}
      <div className="registro-cuerpo" role="region" aria-labelledby={`${base}-titulo`} tabIndex={0}>
        {escritura()}
        {error !== null ? <p className="catalogo-error" role="alert">{K.error(error)}</p>
          : actual === null ? <p className="catalogo-vacio" role="status">{K.pendiente}</p>
            : objeto === undefined ? <p className="catalogo-vacio" role="status">{otroProyecto ? D.otroProyecto : D.yaNoEsta}</p>
              : contenido()}
      </div>
    </dialog>
  );
}
