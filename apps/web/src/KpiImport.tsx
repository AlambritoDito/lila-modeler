/**
 * «Import values…» of the KPI board (#971, RM-05 § 8.2): pick a sheet, see what it would do (the
 * engine's plan) and apply it as one change. A modal `<dialog>` over the board.
 *
 * Nothing about KPIs is computed here and no row is changed: what is listed is `planMeasurementImport`
 * over the document `documento` gives, and `onAplicar` writes it (`kpiWrite.ts`). When the document
 * changes, or the write finds it changed, the file is planned again, that is said, and Apply waits
 * until the person goes on with the new plan.
 *
 * Every stored value that would go has its own line. The sheet is untrusted: every name, id and
 * header renders as text, and nothing is looked up on a plain object.
 */
import {
  measurementPath, planMeasurementImport, processesOf, readCatalogSheets,
  type KpiPlace, type Measurement, type MeasurementPlan, type MeasurementProblem, type PlannedMeasurement, type ProjectDocument, type RefusedMeasurement,
} from '@lila-modeler/engine/project';
import { WorkbookReadError, type ReadSheet } from '@lila-modeler/engine/scenario-sheets';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AvisoConfirmacion, sinDobleClic, type Aviso } from './confirmacion';
import { useStrings } from './i18n';
import { MAX_BYTES, unCuadro } from './ImportarCatalogo';
import { leerArchivo } from './ImportarExcel';
import { fechaLocal, nombresDeElementos, texto } from './KpiBoard';
import { ValueLine } from './KpiValueForm';
import { samePlan, type Busy, type ImportAttempt, type ImportStatement } from './kpiWrite';
import { BotonMas, devolverFoco, useAnfitrion, useFocoDentro } from './ProcessCard';
import { FILAS_POR_TANDA, unaLinea } from './RiskRegister';
import type { Strings } from './strings.types';

/** Stored values an `exists` line writes out; the rest are counted. They are kept, not discarded. */
const CITADOS = 5;

/** The sheet rows that do something else in `b` than they did in `a`. */
function filasDistintas(a: MeasurementPlan, b: MeasurementPlan): readonly number[] {
  const porFila = (p: MeasurementPlan): Map<number, string> => new Map([...p.rows, ...p.refused].map((r) => [r.row, JSON.stringify(r)]));
  const [antes, ahora] = [porFila(a), porFila(b)];
  return [...new Set([...antes.keys(), ...ahora.keys()])].filter((fila) => antes.get(fila) !== ahora.get(fila)).sort((x, y) => x - y);
}

function cuentas(S: Strings, plan: MeasurementPlan): string {
  const de = (accion: PlannedMeasurement['action']): number => plan.rows.filter((r) => r.action === accion).length;
  return S.importarKpi.cuentas(de('add'), de('replace'), de('unchanged'), plan.refused.length);
}

/** Why a row is not written, in the words of the app. */
export function importReason(S: Strings, problem: MeasurementProblem): string {
  const R = S.importarKpi.motivos;
  switch (problem.reason) {
    case 'invalid':
      if (problem.sheet === 'none') return R.noSheet;
      if (problem.sheet === 'missing') return R.missingColumn(problem.field ?? '');
      if (problem.sheet === 'repeated') return R.repeatedColumn(problem.field ?? '');
      if (problem.alike === true) return R.alike;
      if (problem.sameAs !== undefined) return R.sameAs(problem.sameAs);
      return R.invalid(problem.field ?? '');
    case 'cell-type': return R['cell-type'][problem.cause];
    case 'duplicate-row': return R['duplicate-row'](problem.sameAs);
    case 'no-process': return R['no-process'](problem.process);
    case 'unit-mismatch': return R['unit-mismatch'](problem.unit ?? null, problem.expected ?? null);
    case 'unreadable': return R.unreadable(problem.file || measurementPath(problem.kpi));
    case 'limit': return problem.scope === 'kpi' ? R.limitKpi(problem.limit) : R.limitRepository(problem.limit);
    case 'no-kpi': case 'read-only': case 'simulated': case 'no-source': case 'exists': case 'not-found': return R[problem.reason];
  }
}

export interface KpiImportProps {
  /** The document the write reads, as it is now: what the file is planned against. */
  documento: () => ProjectDocument;
  /** The repository with the canvas process read live, for the names of places. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** A new value when the repository changed: the file is planned again. */
  revision?: unknown;
  /** Which opened document this is: another one closes the import. */
  apertura: number;
  mostrarIds: boolean;
  onAplicar: (seen: ImportStatement) => ImportAttempt | Busy;
  onCerrar: () => void;
}

interface Informe {
  readonly archivo: string;
  readonly plan: MeasurementPlan;
}

export function KpiImport({ documento, leer, revision, apertura, mostrarIds, onAplicar, onCerrar }: KpiImportProps): React.JSX.Element {
  const S = useStrings();
  const T = S.importarKpi;
  const base = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const cerrarBoton = useRef<HTMLButtonElement>(null);
  const aplicarBoton = useRef<HTMLButtonElement>(null);
  const previo = useRef(document.activeElement as HTMLElement | null);
  const restaurar = useAnfitrion();
  const abierto = useRef(apertura).current;
  const [informe, setInforme] = useState<Informe | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  /** What just happened. It is shown over the list and takes the focus, off Apply (#1045). */
  const [aviso, setAviso] = useState<Aviso | null>(null);
  /**
   * While a new plan waits to be accepted: `antes`, the last one the person had, which every later plan
   * is compared with, and `vez`, which notice this is. Apply is off meanwhile, also for a click on its way.
   */
  const [pendiente, setPendiente] = useState<{ readonly antes: MeasurementPlan; readonly vez: number } | null>(null);
  const [hecho, setHecho] = useState(false);
  const [limites, setLimites] = useState({ sustituidas: FILAS_POR_TANDA, rechazadas: FILAS_POR_TANDA, nuevas: FILAS_POR_TANDA });
  const [nombres, setNombres] = useState<ReadonlyMap<string, ReadonlyMap<string, string>>>(new Map());
  /** The box as ticked, also while the file is being planned with it. */
  const [reemplazar, setReemplazar] = useState(false);
  /** Only the last read or plan is shown: one started later wins. */
  const turno = useRef(0);
  /** A second click or a repeated Enter on Apply finds it taken. */
  const usado = useRef(false);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    entrada.current?.focus();
    return () => { turno.current += 1; };
  }, []);

  function cerrar(): void {
    turno.current += 1;
    dialogo.current?.close();
    restaurar();
    devolverFoco(previo.current);
    onCerrar();
  }

  function mostrar(siguiente: Informe): void {
    usado.current = false;
    setInforme(siguiente);
    setLimites({ sustituidas: FILAS_POR_TANDA, rechazadas: FILAS_POR_TANDA, nuevas: FILAS_POR_TANDA });
  }

  /** The file planned again under the person: what differs from the plan they had is said and waits for them. */
  function cambiado(archivo: string, actual: MeasurementPlan, plan: MeasurementPlan): void {
    const antes = pendiente?.antes ?? actual;
    mostrar({ archivo, plan });
    if (samePlan(plan, antes)) { setPendiente(null); setAviso(null); return; }
    const filas = filasDistintas(antes, plan);
    setPendiente({ antes, vez: (pendiente?.vez ?? 0) + 1 });
    setAviso({ texto: T.cambiado(cuentas(S, antes), cuentas(S, plan), filas.slice(0, CITADOS).join(', '), Math.max(0, filas.length - CITADOS)), fin: false });
  }
  /** The notice stays: it says what differs until the person acts. */
  function seguir(): void {
    flushSync(() => setPendiente(null));
    aplicarBoton.current?.focus();
  }
  const fallo = (texto: string): void => setAviso({ texto, fin: true });

  /** Plans `hojas` against the document of this moment, after «Reading the file…» had a frame to paint. */
  async function planear(archivo: string, hojas: readonly ReadSheet[], replace: boolean, mio: number): Promise<void> {
    await unCuadro();
    if (mio !== turno.current) return;
    try {
      mostrar({ archivo, plan: planMeasurementImport(documento(), hojas, { replace }) });
    } catch (e) {
      setInforme(null);
      fallo(T.error(unaLinea(e)));
    }
    setLeyendo(false);
  }

  function empezar(): number {
    turno.current += 1;
    usado.current = true; // Nothing is applied while another file or option is being planned.
    setLeyendo(true);
    setAviso(null);
    setPendiente(null);
    setHecho(false);
    return turno.current;
  }

  async function importar(archivo: File): Promise<void> {
    const mio = empezar();
    setInforme(null);
    setReemplazar(false);
    await unCuadro();
    if (mio !== turno.current) return;
    try {
      if (archivo.size > MAX_BYTES) throw new WorkbookReadError('too-large', `${archivo.size} bytes`);
      const hojas = readCatalogSheets(archivo.name, await leerArchivo(archivo));
      if (mio !== turno.current) return;
      await planear(archivo.name, hojas, false, mio);
    } catch (e) {
      if (mio !== turno.current) return;
      setLeyendo(false);
      const razon = e instanceof WorkbookReadError ? e.reason : 'not-a-workbook';
      fallo(razon === 'too-large' ? S.escenario.importarDemasiadoGrande : razon === 'out-of-bounds' ? S.escenario.importarFueraDeLimites : S.escenario.importarIlegible);
    }
  }

  // The project changed under the preview (a reload, an undo): what it shows may not be what Apply does.
  useEffect(() => {
    if (informe === null || hecho || leyendo || apertura !== abierto) return;
    const plan = planMeasurementImport(documento(), informe.plan.sheets, { replace: informe.plan.replace });
    // Also when nothing differs, so that the names are those of now.
    if (samePlan(plan, informe.plan)) { setInforme({ archivo: informe.archivo, plan }); return; }
    cambiado(informe.archivo, informe.plan, plan);
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (apertura !== abierto) cerrar(); }, [apertura]); // eslint-disable-line react-hooks/exhaustive-deps

  // The names of the elements the rows are about; a model that cannot be read leaves its ids.
  useEffect(() => {
    if (informe === null) return undefined;
    let vigente = true;
    void (async () => {
      const lugares = informe.plan.rows.map((r) => r.entry);
      const actual = (await leer()).documento;
      const leidos = await nombresDeElementos(actual, new Set(lugares.flatMap((m) => (m.element === undefined ? [] : [m.process!]))), () => vigente);
      if (vigente) setNombres(leidos);
    })().catch(() => undefined);
    return () => { vigente = false; };
  }, [informe]); // eslint-disable-line react-hooks/exhaustive-deps

  useFocoDentro(dialogo, cerrarBoton, [informe, hecho]);

  function aplicar(): void {
    if (usado.current || informe === null || pendiente !== null) return;
    usado.current = true;
    setAviso(null);
    let intento: ImportAttempt | Busy;
    try {
      intento = onAplicar({ opened: abierto, plan: informe.plan });
    } catch (e) {
      fallo(T.error(unaLinea(e)));
      return;
    }
    switch (intento.state) {
      case 'busy': usado.current = false; setAviso({ texto: T.ocupado, fin: false }); return;
      case 'gone': cerrar(); return;
      case 'asked': cambiado(informe.archivo, informe.plan, intento.says.plan); return;
      case 'unchanged': importado(0, 0); return;
      case 'done': importado(intento.added, intento.replaced);
    }
  }
  function importado(added: number, replaced: number): void {
    setHecho(true);
    setAviso({ texto: T.hecho(added, replaced, S.catalogo.deshacer), fin: true });
  }

  const plan = informe?.plan;
  const doc = plan?.document;
  const kpis = new Map((doc?.catalog ?? []).filter((o) => o.type === 'kpi').map((o) => [o.id, o.name]));
  const procesos = new Map((doc === undefined ? [] : processesOf(doc)).flatMap((p) => (p.id === undefined ? [] : [[p.id, p.name] as const])));
  const hoy = fechaLocal(new Date());

  const kpi = (id: string): React.JSX.Element | null => {
    if (id === '') return null;
    const nombre = kpis.get(id);
    if (nombre === undefined) return <>{texto(`[${id}]`)}</>;
    return <>{texto(nombre)}{mostrarIds && nombre !== id && <> [{texto(id)}]</>}</>;
  };
  function lugar(place: KpiPlace | Measurement): string {
    if (place.process === undefined) return S.tableroKpi.completo;
    const proceso = procesos.get(place.process);
    if (proceso === undefined) return S.tableroKpi.procesoAusente(place.element === undefined ? place.process : `${place.process} › ${place.element}`);
    if (place.element === undefined) return proceso;
    const leidos = nombres.get(place.process);
    const nombre = leidos?.get(place.element);
    const donde = `${proceso} › ${nombre || place.element}${mostrarIds && nombre ? ` (${place.element})` : ''}`;
    return leidos !== undefined && nombre === undefined ? S.tableroKpi.elementoAusente(donde) : donde;
  }
  const encabezado = (row: PlannedMeasurement): React.JSX.Element => <span className="importar-kpi-donde">
    {T.fila(row.row)} · {kpi(row.kpi)} · {texto(lugar(row.entry))} · <span className="kpi-fecha">{row.entry.date}</span>
    {row.entry.date > hoy && <> · <span className="importar-kpi-futuro">{T.futura}</span></>}
  </span>;

  const de = (accion: PlannedMeasurement['action']): readonly PlannedMeasurement[] => plan?.rows.filter((r) => r.action === accion) ?? [];
  const nuevas = de('add');
  const reemplazos = de('replace');
  const iguales = de('unchanged').length;
  /** One line per value that goes, so none hides behind another of its row. */
  const sustituidas = reemplazos.flatMap((row) => row.discarded.map((antes, i) => ({ row, antes, i })));
  const rechazadas = plan?.refused ?? [];
  const futuras = [...nuevas, ...reemplazos].filter((r) => r.entry.date > hoy).length;
  const nada = nuevas.length + reemplazos.length === 0;
  const porQueNada = plan === undefined || !nada ? null
    : rechazadas.some((r) => r.problem.reason === 'invalid' && r.problem.sheet !== undefined) ? T.nada.hoja
      : rechazadas.length > 0 ? T.nada.rechazadas
        : iguales > 0 ? T.nada.iguales : T.nada.sinFilas;
  const existentes = rechazadas.filter((r) => r.reason === 'exists').length;

  function rechazada(r: RefusedMeasurement, i: number): React.JSX.Element {
    const { problem } = r;
    return <li key={`${r.row} ${i}`}>
      <span className="importar-kpi-donde">{T.filaColumna(r.row, r.column ?? null)}{problem.kpi !== '' && <> · {kpi(problem.kpi)}</>}</span>
      <span>{texto(importReason(S, problem))}</span>
      {problem.reason === 'exists' && <span>
        {T.guardado}: {problem.stored.slice(0, CITADOS).map((m, n) => <span key={n}>{n > 0 && '; '}<ValueLine value={m} /></span>)}
        {problem.stored.length > CITADOS && <> {S.tablas.yMas(problem.stored.length - CITADOS)}</>}
        {' · '}{T.enElArchivo}: {String(problem.given.value)}{(problem.given.unit ?? problem.unit) !== undefined && <> {texto((problem.given.unit ?? problem.unit)!)}</>}
        {problem.given.source !== undefined && <>, {S.tableroKpi.fuentes[problem.given.source]}</>}
        {typeof problem.given.origin === 'string' && problem.given.origin !== '' && <>, {texto(problem.given.origin)}</>}
      </span>}
    </li>;
  }

  function seccion<F>(clave: keyof typeof limites, titulo: string, filas: readonly F[], fila: (f: F, i: number) => React.JSX.Element): React.JSX.Element | null {
    if (filas.length === 0) return null;
    return <section aria-labelledby={`${base}-${clave}`} data-seccion={clave}>
      <h3 id={`${base}-${clave}`}>{titulo}</h3>
      <ul className="importar-kpi-filas">{filas.slice(0, limites[clave]).map(fila)}</ul>
      <BotonMas vistos={limites[clave]} total={filas.length} paso={FILAS_POR_TANDA} texto={S.tableroKpi.mas} onMas={(n) => setLimites((l) => ({ ...l, [clave]: n }))} />
    </section>;
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo importar-kpi"
      aria-labelledby={`${base}-titulo`}
      // The file input's own `cancel` (the picker closed without a file) bubbles here.
      onCancel={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) cerrar(); }
        else if (e.key === 'Enter' && e.repeat) e.preventDefault();
      }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{T.titulo}</h2>
      </header>
      {/* Outside the scrolling list: seen wherever the list is. */}
      <div className={hecho ? 'importar-kpi-avisos importado' : 'importar-kpi-avisos'}>
        {leyendo && <p className="catalogo-vacio" role="status">{T.leyendo}</p>}
        {aviso !== null && <AvisoConfirmacion aviso={aviso} detalle={`${base}-cuentas`} />}
        {/* A new button for each notice: a press that began on the one before does not accept this plan. */}
        {pendiente !== null && !nada && <button key={pendiente.vez} id={`${base}-seguir`} type="button" className="boton" onClickCapture={sinDobleClic} onClick={seguir}>{T.seguir}</button>}
      </div>
      <div className="registro-cuerpo" role="region" aria-labelledby={`${base}-titulo`} tabIndex={0}>
        <label className="importar-kpi-archivo">
          {T.archivo}{' '}
          <input
            ref={entrada}
            type="file"
            accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
            // Emptied before the picker, not after: the name stays beside the preview, and the same file can be read again.
            onClick={(e) => { e.currentTarget.value = ''; }}
            onChange={(e) => {
              const elegido = e.target.files?.[0];
              if (elegido !== undefined) void importar(elegido);
            }}
          />
        </label>
        <p className="catalogo-nota">{S.detalleKpi.copias}</p>
        <p className="catalogo-nota">{S.valoresKpi.origenNota}</p>
        {informe !== null && plan !== undefined && <>
          <p id={`${base}-cuentas`} role="status"><strong>{texto(S.escenario.importarTitulo(informe.archivo))}</strong>{' — '}{T.cuentas(nuevas.length, reemplazos.length, iguales, rechazadas.length)}</p>
          <label className="importar-kpi-reemplazar">
            <input type="checkbox" checked={reemplazar} disabled={hecho} onChange={(e) => {
              setReemplazar(e.target.checked);
              const mio = empezar();
              void planear(informe.archivo, plan.sheets, e.target.checked, mio);
            }} />
            {' '}{T.reemplazar}
          </label>
          {existentes > 0 && !plan.replace && !hecho && <p className="catalogo-aviso">{T.existentes(existentes)}</p>}
          {sustituidas.length > 0 && !hecho && <p className="catalogo-aviso">{T.seDescartan(sustituidas.length, Math.max(0, sustituidas.length - limites.sustituidas))}</p>}
          {futuras > 0 && <p className="catalogo-aviso">{T.futuras(futuras)}</p>}
          {plan.ignoredColumns.length > 0 && <p>{T.columnasIgnoradas}: {texto(plan.ignoredColumns.join(', '))}</p>}
          {plan.warnings.length > 0 && <p>{T.sinComprobar(plan.warnings.length)}</p>}
          {seccion('sustituidas', T.secciones.sustituidas, sustituidas, ({ row, antes, i }) => <li key={`${row.row} ${i}`}>
            {encabezado(row)}
            <span><ValueLine value={antes} /> → <ValueLine value={row.entry} /></span>
          </li>)}
          {seccion('rechazadas', T.secciones.rechazadas, rechazadas, rechazada)}
          {seccion('nuevas', T.secciones.nuevas, nuevas, (row) => <li key={row.row}>
            {encabezado(row)}
            <span><ValueLine value={row.entry} /></span>
          </li>)}
        </>}
      </div>
      <div className="importar-kpi-pie">
        {porQueNada !== null && !hecho && <p id={`${base}-nada`} className="catalogo-nota" role="status">{porQueNada}</p>}
        {informe !== null && !hecho && (
          <button ref={aplicarBoton} type="button" className="boton primario" disabled={nada || leyendo || pendiente !== null} aria-describedby={porQueNada !== null ? `${base}-nada` : pendiente !== null ? `${base}-seguir` : undefined} onClickCapture={sinDobleClic} onClick={aplicar}>
            {T.aplicar}
          </button>
        )}
        <button ref={cerrarBoton} type="button" className="boton" onClick={cerrar}>{!hecho ? T.cancelar : T.cerrar}</button>
      </div>
    </dialog>
  );
}
