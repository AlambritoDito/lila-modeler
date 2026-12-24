/**
 * The SIPOC view (#1015, RM-06 § 4): the suppliers, inputs, tasks, outputs and customers of a
 * process, one group of columns per `bpmn:process`, each entry opening its source, with the XLSX and
 * CSV export. Read-only.
 *
 * A modal `<dialog>`, as `ProcessCard`. Nothing is computed here: the content is the engine's
 * `processSipoc` over the document `leer` gives and the files are `processSipocWorkbook` and
 * `processSipocCsv` of what is shown. It reads no app state, so another interface can mount it.
 * Opened over another dialog, or with one opened over it (`onFicha`), there is never a second modal.
 *
 * Five columns and not a table: entries of different columns are not matched to each other.
 */
import {
  processesOf, processSipoc, processSipocCsv, processSipocWorkbook,
  type ProcessSipoc, type ProjectDocument, type SipocDocument, type SipocParty, type SipocTable, type SipocTask,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useStrings } from './i18n';
import { BotonMas, devolverFoco, useAnfitrion, useFocoDentro, type DestinoFicha } from './ProcessCard';
import { ceder, FILAS_POR_TANDA, unaLinea, USOS_POR_TANDA, USOS_VISIBLES } from './RiskRegister';

interface Props {
  /** The repository as it is now (the canvas process read live), and the canvas process's slug. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** A new value when the repository changed: the view reads it again. */
  revision?: unknown;
  /** Which opened document this is: the table of another one is never shown. */
  apertura?: number | undefined;
  /** Settings → Advanced: objects and elements show their id too. */
  mostrarIds: boolean;
  /** The slug of the process to show first; the one on the canvas without it. */
  inicial?: string | undefined;
  /** Saves the file of the table shown; resolves to why it failed, `false` if the person cancelled, or `null` once saved. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array, proceso: string) => Promise<string | false | null>;
  /** An element of a process. The view has closed by then. */
  onIr: (destino: DestinoFicha) => void;
  /** The object card, over this one; the view stays and comes back when that closes. */
  onFicha: (objeto: { readonly type: string; readonly id: string }) => void;
  /** The process panel of one `bpmn:process`, on the list to add to. The view has closed by then. */
  onPanelProceso: (slug: string, process: { readonly bpmnProcess: string; readonly name: string }, list: 'suppliers' | 'customers') => void;
  onCerrar: () => void;
}

type Columna = 'suppliers' | 'inputs' | 'tasks' | 'outputs' | 'customers';

/** A table left behind for the one of a called process: where to come back to. */
interface Paso {
  readonly slug: string;
  readonly fila: string;
  readonly limites: ReadonlyMap<string, number>;
}

export function SipocView({ leer, revision, apertura = 0, mostrarIds, inicial, onExportar, onIr, onFicha, onPanelProceso, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.sipoc;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLSelectElement>(null);
  // Both captured on the first render, before anything here moves the focus or opens a dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const restaurar = useAnfitrion();
  const base = useId();
  const [leido, setLeido] = useState<{ readonly documento: ProjectDocument; readonly enLienzo: string; readonly revision: unknown; readonly apertura: number } | null>(null);
  const [elegido, setElegido] = useState<string | null>(null);
  const [pila, setPila] = useState<readonly Paso[]>([]);
  const [calculado, setCalculado] = useState<{ readonly sipoc: ProcessSipoc; readonly documento: ProjectDocument; readonly revision: unknown; readonly apertura: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The last export's notice, with the process it was asked for: it is said under that one only. */
  const [aviso, setAviso] = useState<{ readonly texto: string; readonly fallo: boolean; readonly de: object } | null>(null);
  const exportando = useRef(false);
  const cuerpo = useRef<HTMLDivElement>(null);
  /** The process shown. A new object each time it changes, by whatever route. */
  const [mostrado, setMostrado] = useState<{ readonly apertura: number; readonly slug: string | null }>({ apertura, slug: null });
  const [personas, setPersonas] = useState(false);
  /** By column of a table, the rows drawn; by entry of a column, the uses of a document. */
  const [limites, setLimites] = useState<ReadonlyMap<string, number>>(new Map());
  /** The row to focus once its table is drawn again (on the way back). */
  const pendiente = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
  }, []);

  useEffect(() => {
    let vigente = true;
    setError(null);
    leer().then(
      (l) => { if (vigente) setLeido({ ...l, revision, apertura }); },
      // Nothing read before is left under the error.
      (e: unknown) => { if (vigente) { setLeido(null); setCalculado(null); setError(unaLinea(e)); } },
    );
    return () => { vigente = false; };
  }, [revision, apertura]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never the process list of another opened document.
  const procesos = leido === null || leido.apertura !== apertura ? [] : processesOf(leido.documento);
  const existe = (s: string | null | undefined): s is string => s != null && procesos.some((p) => p.slug === s);
  const slug = [elegido, inicial, leido?.enLienzo, procesos[0]?.slug].find(existe) ?? null;
  // Another document, or the process shown is gone: nothing chosen for the one before stays.
  if (mostrado.apertura !== apertura || (slug !== null && slug !== mostrado.slug)) {
    setMostrado({ apertura, slug });
    setElegido(mostrado.apertura !== apertura ? null : slug);
    setPila([]);
    setLimites(new Map());
    setPersonas(false);
    pendiente.current = undefined;
  }
  // Never the table of another process or document while the one asked for is read.
  const actual = calculado !== null && calculado.apertura === apertura && calculado.sipoc.slug === slug ? calculado : null;
  const sipoc = actual?.sipoc ?? null;
  // Never export a table older than the repository.
  const vieja = actual !== null && actual.revision !== revision;

  useEffect(() => {
    if (leido === null || slug === null) return undefined;
    const proceso = processesOf(leido.documento).find((p) => p.slug === slug);
    if (proceso === undefined) return undefined;
    let vigente = true;
    setError(null);
    // The dialog paints before the model is read; closing in between reads nothing.
    void ceder().then(async () => {
      if (!vigente) return;
      try {
        const s = await processSipoc(leido.documento, proceso.id ?? proceso.slug, { locale });
        if (vigente) setCalculado({ sipoc: s, documento: leido.documento, revision: leido.revision, apertura: leido.apertura });
      } catch (e) {
        if (vigente) { setCalculado(null); pendiente.current = undefined; setError(unaLinea(e)); }
      }
    });
    return () => { vigente = false; };
  }, [leido, slug, locale]);

  useEffect(() => {
    if (sipoc === null || pendiente.current === undefined) return;
    dialogo.current?.querySelector<HTMLElement>(`[data-fila="${pendiente.current}"]`)?.focus();
    pendiente.current = undefined;
  }, [sipoc]);

  useFocoDentro(dialogo, primero, [sipoc]);

  /** The person asks for another process. `fila`: the row to focus once it is drawn. */
  function mostrar(proceso: string, pasos: readonly Paso[], limitesNuevos: ReadonlyMap<string, number> = new Map(), fila?: string): void {
    // The control that had the focus is about to go; it must not leave the dialog.
    primero.current?.focus();
    pendiente.current = fila;
    setMostrado({ apertura, slug: proceso });
    setElegido(proceso);
    setPila(pasos);
    setLimites(limitesNuevos);
    setPersonas(false);
  }

  function volver(): void {
    const antes = pila[pila.length - 1]!;
    mostrar(antes.slug, pila.slice(0, -1), antes.limites, antes.fila);
  }

  /** A call of the process to itself leads to the top of what is shown: there is nothing to go back to. */
  function llamar(destino: string, fila: string): void {
    if (destino !== slug) { mostrar(destino, [...pila, { slug: slug!, fila, limites }]); return; }
    primero.current?.focus();
    cuerpo.current!.scrollTop = 0;
  }

  function cerrar(): void {
    dialogo.current?.close();
    restaurar();
    devolverFoco(previo.current);
    onCerrar();
  }

  async function exportar(s: ProcessSipoc, tipo: 'csv' | 'xlsx', clics: number): Promise<void> {
    // The second click of a double click, or one while a file is being saved: one file.
    if (clics > 1 || exportando.current) return;
    exportando.current = true;
    const de = mostrado;
    setAviso(null);
    try {
      const opciones = { locale, includePersons: personas };
      // `s` itself, never a copy: the engine keeps its rule for persons beside the object.
      const { datos, report } = tipo === 'csv'
        ? (({ text, report: r }) => ({ datos: text, report: r }))(processSipocCsv(s, opciones))
        : (({ bytes, report: r }) => ({ datos: bytes, report: r }))(processSipocWorkbook(s, opciones));
      const fallo = await onExportar(tipo, datos, s.name);
      // Cancelled: no file, so nothing to say (the notice of the export before is already gone).
      if (fallo === false) return;
      if (fallo !== null) { setAviso({ texto: F.errorExportar(fallo), fallo: true, de }); return; }
      const avisos: string[] = [];
      const perdidas = report.lossy.length + report.tooLong.length;
      if (perdidas > 0) avisos.push(F.incompleto(perdidas));
      // RM-06 § 4.7: the CSV holds the entries only.
      if (tipo === 'csv' && 'tables' in s) {
        const datos = s.tables.filter((t) => t.dataObjects > 0).map((t) => `${t.name || t.bpmnProcess} (${t.dataObjects})`);
        const omitido = [
          ...(s.outside > 0 ? [F.csvFuera(s.outside)] : []),
          ...(datos.length > 0 ? [F.csvDatos(datos.join(', '))] : []),
        ];
        if (omitido.length > 0) avisos.push(F.csvOmite(omitido.join('; ')));
      }
      if (avisos.length > 0) setAviso({ texto: avisos.join(' '), fallo: perdidas > 0, de });
    } catch (e) {
      setAviso({ texto: F.errorExportar(unaLinea(e)), fallo: true, de });
    } finally {
      exportando.current = false;
    }
  }

  const dicho = aviso !== null && aviso.de === mostrado ? aviso : null;

  const conId = (nombre: string, id: string): React.JSX.Element => <>{nombre}{mostrarIds && nombre !== id && <span className="registro-id">{id}</span>}</>;
  const marca = (texto: string): React.JSX.Element => <span className="ficha-marca">{texto}</span>;

  function boton(contenido: React.ReactNode, titulo: string, alPulsar: () => void, fila?: string): React.JSX.Element {
    return <button type="button" className="catalogo-uso" title={titulo} data-fila={fila} onClick={alPulsar}>{contenido}</button>;
  }

  const enLienzo = (contenido: React.ReactNode, texto: string, element: string, delProceso: boolean): React.JSX.Element =>
    boton(contenido, F.irA(texto, sipoc!.name), () => { cerrar(); onIr({ tipo: 'elemento', slug: sipoc!.slug, element, nombre: texto, delProceso }); });

  const objeto = (nombre: string, type: string, id: string): React.JSX.Element =>
    boton(conId(nombre, id), S.fichaObjeto.abrirFicha(nombre), () => onFicha({ type, id }));

  const nombreTipo = (type: string): string => {
    const tipos = S.catalogo.panel.tipo;
    return Object.hasOwn(tipos, type) ? tipos[type as keyof typeof tipos] : type;
  };

  function parte(p: SipocParty, unidades: ReadonlyMap<string, string>, checked: boolean): React.JSX.Element {
    const conocido = p.type === 'role' || p.type === 'unit';
    return <>
      <div className="ficha-objeto">
        {p.resolved ? objeto(p.name ?? p.id, p.type, p.id) : <span>{p.id}</span>}
        {!conocido ? marca(F.tipoAjeno(p.type)) : !p.resolved && checked && marca(S.fichaProceso.noEnCatalogo)}
      </div>
      {conocido && p.resolved && <div className="sipoc-detalle">
        {nombreTipo(p.type)}
        {p.external !== undefined && <> · {p.type === 'unit' && p.external === p.id ? S.externas.unidad : S.externas[p.type === 'unit' ? 'unidadPor' : 'rolPor'](unidades.get(p.external) ?? p.external)}</>}
      </div>}
    </>;
  }

  function documento(d: SipocDocument, clave: string, checked: boolean): React.JSX.Element {
    const type = d.type ?? 'document';
    const conocido = type === 'document' || type === 'product' || type === 'data-entity';
    const vistos = limites.get(clave) ?? USOS_VISIBLES;
    return <>
      <div className="ficha-objeto">
        {d.resolved ? objeto(d.name ?? d.id, type, d.id) : <span>{d.id}</span>}
        {!conocido ? marca(F.tipoDesconocido(type)) : !d.resolved && checked && marca(S.fichaProceso.noEnCatalogo)}
      </div>
      {conocido && d.type !== undefined && <div className="sipoc-detalle">{nombreTipo(type)}</div>}
      <div className="sipoc-usos">
        <ul aria-label={F.nombradoPor(d.name ?? d.id)}>
          {d.uses.slice(0, vistos).map((use) => {
            const texto = use.processLevel ? S.registroRiesgos.elProceso : use.elementName || use.element;
            return <li key={use.element}>{enLienzo(use.processLevel ? texto : conId(texto, use.element), texto, use.element, use.processLevel)}</li>;
          })}
        </ul>
        <BotonMas vistos={vistos} total={d.uses.length} paso={USOS_POR_TANDA} texto={S.registroRiesgos.masUsos} onMas={(n) => setLimites(new Map(limites).set(clave, n))} />
      </div>
    </>;
  }

  /** The way to the list of the panel. Its name says which list and process: a table has two. */
  function alPanel(tabla: SipocTable, lista: 'suppliers' | 'customers'): React.JSX.Element {
    const name = tabla.name || tabla.bpmnProcess;
    const rotulo = `${F.alPanelDe(name)}: ${F.columnas[lista]}`;
    return <button type="button" className="catalogo-uso" title={rotulo} aria-label={rotulo}
      onClick={() => { cerrar(); onPanelProceso(sipoc!.slug, { bpmnProcess: tabla.bpmnProcess, name }, lista); }}>{F.alPanel}</button>;
  }

  /** One column: its heading, how many entries it has and the entries, or why there are none. */
  function columna<T extends SipocParty | SipocDocument | SipocTask>(tabla: SipocTable, ti: number, nombre: Columna, filas: readonly T[], fila: (f: T, clave: string) => React.JSX.Element): React.JSX.Element {
    const clave = `${ti}-${nombre}`;
    const vistas = limites.get(clave) ?? FILAS_POR_TANDA;
    return (
      <section className="ficha-seccion" data-seccion={nombre} aria-labelledby={`${base}-${clave}`}>
        <h4 id={`${base}-${clave}`}>{F.columnas[nombre]}{filas.length > 0 && <span className="ficha-conteo">{filas.length}</span>}</h4>
        {filas.length === 0 ? <>
          <p className="catalogo-vacio">{F.vacias[nombre]}</p>
          {/* A version 1 or 2 project has no such list in the panel: no link to it. */}
          {sipoc !== null && 'tables' in sipoc && sipoc.checked && (nombre === 'suppliers' || nombre === 'customers') && alPanel(tabla, nombre)}
        </> : <ul className="sipoc-filas">
          {/* By what the row is, not where: a rename re-sorts a column, and the focus goes with its row. */}
          {filas.slice(0, vistas).map((f, i) => <li key={'element' in f ? f.element : `${f.type} ${f.id}`}>{fila(f, `${clave}-${i}`)}</li>)}
        </ul>}
        <BotonMas vistos={vistas} total={filas.length} paso={FILAS_POR_TANDA} texto={S.fichaProceso.mas} onMas={(n) => setLimites(new Map(limites).set(clave, n))} />
      </section>
    );
  }

  function tablas(s: Extract<ProcessSipoc, { tables: unknown }>, leida: ProjectDocument): React.JSX.Element {
    const unidades = new Map((leida.catalog ?? []).flatMap((o) => (o.type === 'unit' ? [[o.id, o.name] as const] : [])));
    return <>
      {!s.checked && <p className="sipoc-nota">{F.sinCatalogo}</p>}
      {s.tables.length > 0 && <p className="sipoc-nota">{F.sinRelacion}</p>}
      {s.tables.map((tabla, ti) => {
        const nombres = new Map(tabla.tasks.map((t) => [t.element, t.name || t.element]));
        return (
          <section key={ti} className="sipoc-tabla" aria-labelledby={`${base}-tabla-${ti}`}>
            <h3 id={`${base}-tabla-${ti}`}>{conId(tabla.name || tabla.bpmnProcess, tabla.bpmnProcess)}</h3>
            <div className="sipoc-columnas">
              {columna(tabla, ti, 'suppliers', tabla.suppliers, (p) => parte(p, unidades, s.checked))}
              {columna(tabla, ti, 'inputs', tabla.inputs, (d, clave) => documento(d, clave, s.checked))}
              {columna(tabla, ti, 'tasks', tabla.tasks, (t, clave) => {
                const nombre = t.name || t.element;
                const llamada = t.calls;
                return <>
                  <div className="ficha-objeto">{enLienzo(conId(nombre, t.element), nombre, t.element, false)}</div>
                  {t.parent !== undefined && <div className="sipoc-detalle">{F.dentroDe(nombres.get(t.parent) ?? t.parent)}</div>}
                  {llamada !== undefined && <div className="sipoc-llamada">
                    <span aria-hidden="true">→</span>
                    <div>
                      {'slug' in llamada
                        ? boton(llamada.name, F.abrirSipoc(llamada.name), () => llamar(llamada.slug, clave), clave)
                        : <><span>{llamada.calledElement}</span> {marca(S.fichaProceso.sinProceso)}</>}
                    </div>
                  </div>}
                </>;
              })}
              {columna(tabla, ti, 'outputs', tabla.outputs, (d, clave) => documento(d, clave, s.checked))}
              {columna(tabla, ti, 'customers', tabla.customers, (p) => parte(p, unidades, s.checked))}
            </div>
            {tabla.dataObjects > 0 && <p className="sipoc-nota">{F.objetosDeDatos(tabla.dataObjects)}</p>}
          </section>
        );
      })}
      {s.tables.length === 0 && <p className="catalogo-vacio">{F.sinProcesos}</p>}
      {s.outside > 0 && <p className="sipoc-nota">{F.fuera(s.outside)}</p>}
    </>;
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo ficha sipoc"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        {pila.length > 0 && <button type="button" className="boton" onClick={volver}>{S.fichaObjeto.volver}</button>}
        <h2 id={`${base}-titulo`}>{F.titulo}</h2>
        <label className="ficha-proceso">
          {S.fichaProceso.proceso}
          <select ref={primero} value={slug ?? ''} onChange={(e) => { if (e.target.value !== slug) mostrar(e.target.value, []); }}>
            {procesos.map((p) => <option key={p.slug} value={p.slug}>{p.name || p.slug}</option>)}
          </select>
        </label>
        <div className="ficha-acciones">
          <label className="ficha-casilla">
            <input type="checkbox" checked={personas} onChange={(e) => setPersonas(e.target.checked)} />
            {S.fichaObjeto.incluirPersonas}
          </label>
          <button type="button" className="boton" disabled={sipoc === null || vieja} onClick={(e) => { if (sipoc !== null) void exportar(sipoc, 'xlsx', e.detail); }}>{S.fichaProceso.exportarXlsx}</button>
          <button type="button" className="boton" disabled={sipoc === null || vieja} onClick={(e) => { if (sipoc !== null) void exportar(sipoc, 'csv', e.detail); }}>{F.exportarCsv}</button>
          <button type="button" className="boton" onClick={cerrar}>{S.fichaProceso.cerrar}</button>
        </div>
      </header>
      <div ref={cuerpo} className="ficha-cuerpo" key={slug}>
        {/* Mounted before it has text, so that a screen reader says it. */}
        <p className={dicho === null ? 'sipoc-aviso vacio' : `sipoc-aviso${dicho.fallo ? ' fallo' : ''}`} role="status">{dicho?.texto}</p>
        {error !== null && <p className="catalogo-error" role="alert">{F.error(error)}</p>}
        {error === null && sipoc === null && <p className="catalogo-vacio" role="status">{F.pendiente}</p>}
        {sipoc !== null && ('tables' in sipoc
          ? tablas(sipoc, actual!.documento)
          : <p className="catalogo-error sipoc-motivo" role="alert">{F.ilegible(sipoc.unreadable)}</p>)}
      </div>
    </dialog>
  );
}
