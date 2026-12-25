/**
 * The impact view (#1016, RM-06 § 6): everything a change to a catalog object or a process reaches,
 * as a list and as a tree, each row opening its source, with the XLSX and CSV export. Read-only.
 *
 * A modal `<dialog>`, as `SipocView`. Nothing is computed here: the content is the engine's
 * `impactReport` over the document `leer` gives, with the person rule the CLI and MCP apply
 * (`impactWithoutPersons`), the files are `impactReportWorkbook` and `impactReportCsv` of what is
 * shown, and the tree is a drawing of its rows (`impactTree`). It reads no app state, so another
 * interface can mount it.
 *
 * There is never a second modal. A report opened on its own stays under the card a row opens, and
 * comes back. A report opened from another dialog (a card, the catalog panel) gives its place to it:
 * the shell closes every dialog and opens that card alone, so no row leads to a card already open
 * underneath.
 */
import {
  impactReport, impactReportCsv, impactReportWorkbook, impactWithoutPersons, OBJECT_CARD_TYPES, processesOf,
  type ImpactElement, type ImpactMap, type ImpactObject, type ImpactProcess, type ImpactReport, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from './i18n';
import { impactTree, treeRows, type ProcessName, type TreeNode } from './impactTree';
import { BotonMas, devolverFoco, useAnfitrion, useFocoDentro, type DestinoFicha } from './ProcessCard';
import { ceder, FILAS_POR_TANDA, unaLinea } from './RiskRegister';

/** What the report is of: a catalog object, or a process (`type` `process`) by its id or its slug (the id wins, as in the CLI). */
export interface SujetoImpacto {
  readonly type: string;
  readonly id: string;
}

/** Milliseconds of work between two yields to the page. */
const TRAMO = 30;
/** The ways in written out on a row; the rest are counted. */
const VIAS = 3;

interface Props {
  /** The repository as it is now (the canvas process read live). */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** A new value when the repository changed: the view reads it again. */
  revision?: unknown;
  /** Which opened document this is: the report of another one is never shown. */
  apertura?: number | undefined;
  sujeto: SujetoImpacto;
  /** Settings → Advanced: objects and elements show their id too. */
  mostrarIds: boolean;
  /** Saves the file of the report shown; resolves to why it was not saved, `false` when the person cancelled, or `null`. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array, nombre: string) => Promise<string | false | null>;
  /** An element of a process. The view has closed by then. */
  onIr: (destino: DestinoFicha) => void;
  /** A map with a node selected. The view has closed by then. */
  onMapa: (mapa: string, nodo: string) => void;
  /**
   * The object card. With `encima` it goes over this view, which stays. Without it this view has
   * closed, and the card is to be the only dialog: what was under the view goes first.
   */
  onFicha: (objeto: { readonly type: string; readonly id: string }, encima: boolean) => void;
  /** The process card, as `onFicha`. */
  onFichaProceso: (slug: string, encima: boolean) => void;
  /** The catalog panel, for an object without a card. The view has closed by then: the panel is to be the only dialog. */
  onCatalogo: (objeto: { readonly type: string; readonly id: string }) => void;
  onCerrar: () => void;
}

/** Of a process row: whether the process itself is a row under «Elements», and the names of those of its elements. */
interface Propios {
  entero: boolean;
  readonly nombres: string[];
}

interface Leido {
  readonly informe: ImpactReport;
  readonly procesos: readonly ProcessName[];
  readonly revision: unknown;
  readonly apertura: number;
  readonly clave: string;
}

export function ImpactView({ leer, revision, apertura = 0, sujeto, mostrarIds, onExportar, onIr, onMapa, onFicha, onFichaProceso, onCatalogo, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.impacto;
  const P = S.catalogo.panel;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Both captured on the first render, before anything here moves the focus or opens a dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const restaurar = useAnfitrion();
  /** Opened with no dialog under it: only then does a card go over the view. */
  const [suelta] = useState(() => document.querySelector('dialog[open]') === null);
  const base = useId();
  const [leido, setLeido] = useState<Leido | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The last export's notice, with the report it was asked for: it is said under that one only. */
  const [aviso, setAviso] = useState<{ readonly texto: string; readonly fallo: boolean; readonly de: object } | null>(null);
  const exportando = useRef(false);
  const [vista, setVista] = useState<'lista' | 'arbol'>('lista');
  /** By list, the rows drawn. */
  const [limites, setLimites] = useState<ReadonlyMap<string, number>>(new Map());
  const [plegados, setPlegados] = useState<ReadonlySet<string>>(new Set());
  /** The tree item that takes the keyboard; the root until another one is focused. */
  const [actualEnArbol, setActualEnArbol] = useState('subject');

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    titulo.current?.focus();
  }, []);

  const { type, id } = sujeto;
  const clave = JSON.stringify([type, id]);
  // Another subject or document: nothing chosen for the report before stays.
  const [mostrado, setMostrado] = useState({ clave, apertura });
  if (mostrado.clave !== clave || mostrado.apertura !== apertura) {
    setMostrado({ clave, apertura });
    setLimites(new Map());
    setPlegados(new Set());
    setActualEnArbol('subject');
  }
  useEffect(() => {
    let vigente = true;
    let desde = performance.now();
    // Yields by time, not per process: a yield for each of 200 processes adds seconds.
    const pause = async (): Promise<void> => {
      if (performance.now() - desde >= TRAMO) {
        await ceder();
        desde = performance.now();
      }
      if (!vigente) throw new Error('closed');
    };
    setError(null);
    void (async () => {
      try {
        const { documento } = await leer();
        // The dialog paints before the models are read; closing in between reads nothing.
        await ceder();
        desde = performance.now();
        if (!vigente) return;
        const procesos = processesOf(documento).map((p) => ({ slug: p.slug, id: p.id, name: p.name }));
        // A process by its slug too: a shell may not hold its id.
        const proceso = type === 'process' ? procesos.find((p) => p.id === id) ?? procesos.find((p) => p.slug === id) : undefined;
        const informe = impactWithoutPersons(
          await impactReport(documento, { type, id: proceso === undefined ? id : proceso.id ?? proceso.slug }, { pause, locale }), documento, locale);
        if (!vigente) return;
        setLeido({ informe, procesos, revision, apertura, clave });
      } catch (e) {
        // Nothing read before is left under the error.
        if (vigente) { setLeido(null); setError(unaLinea(e)); }
      }
    })();
    return () => { vigente = false; };
  }, [revision, apertura, clave, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never the report of another subject or document.
  const actual = leido !== null && leido.apertura === apertura && leido.clave === clave ? leido : null;
  const informe = actual?.informe ?? null;
  // Never export a report older than the repository.
  const vieja = actual !== null && actual.revision !== revision;

  useFocoDentro(dialogo, titulo, [informe]);

  const nombres = useMemo(() => ({
    procesos: new Map((actual?.procesos ?? []).map((p) => [p.slug, p.name || p.slug])),
    objetos: new Map(informe === null ? [] : [informe.subject, ...informe.objects].map((o) => [JSON.stringify([o.type, o.id]), o.name])),
  }), [actual]); // eslint-disable-line react-hooks/exhaustive-deps

  const raiz = useMemo(() => (vista === 'arbol' && actual !== null ? impactTree(actual.informe, actual.procesos) : null), [actual, vista]);
  const filasArbol = useMemo(() => (raiz === null ? [] : treeRows(raiz, plegados)), [raiz, plegados]);

  function cerrar(): void {
    // For `useSinInforme`: what is mounted before the view leaves the page is not over a report.
    dialogo.current?.setAttribute('data-cerrado', '');
    dialogo.current?.close();
    restaurar();
    devolverFoco(previo.current);
    onCerrar();
  }

  async function exportar(r: ImpactReport, tipo: 'csv' | 'xlsx', clics: number): Promise<void> {
    // The second click of a double click, or one while a file is being saved: one file.
    if (clics > 1 || exportando.current) return;
    exportando.current = true;
    const de = mostrado;
    setAviso(null);
    try {
      const { datos, report } = tipo === 'csv'
        ? (({ text, report: c }) => ({ datos: text, report: c }))(impactReportCsv(r, { locale }))
        : (({ bytes, report: c }) => ({ datos: bytes, report: c }))(impactReportWorkbook(r, { locale }));
      const fallo = await onExportar(tipo, datos, r.subject.name);
      const perdidas = report.lossy.length + report.tooLong.length;
      // Nothing was saved: nothing to say about the file.
      if (fallo === false) return;
      if (fallo !== null) setAviso({ texto: F.errorExportar(fallo), fallo: true, de });
      else if (perdidas > 0) setAviso({ texto: F.incompleto(perdidas), fallo: true, de });
    } catch (e) {
      setAviso({ texto: F.errorExportar(unaLinea(e)), fallo: true, de });
    } finally {
      exportando.current = false;
    }
  }

  const nombreTipo = (t: string): string => {
    if (t === 'process') return S.fichaProceso.proceso;
    return Object.hasOwn(P.tipo, t) ? P.tipo[t as keyof typeof P.tipo] : t;
  };
  /** A way in, in words: what leads to the row, and what it is to it. */
  const por = (nombre: string, relacion: string): string => F.por(nombre, Object.hasOwn(F.como, relacion) ? F.como[relacion as keyof typeof F.como] : F.comoOtra(relacion));
  const conId = (nombre: string, identificador: string): React.JSX.Element => <>{nombre}{mostrarIds && nombre !== identificador && <span className="registro-id">{identificador}</span>}</>;
  const nombreProceso = (slug: string): string => nombres.procesos.get(slug) ?? slug;
  const nombreObjeto = (t: string, i: string): string => nombres.objetos.get(JSON.stringify([t, i])) ?? i;
  const nombreElemento = (e: ImpactElement): string => (e.processLevel ? S.registroRiesgos.elProceso : e.elementName || e.element);
  const nombreNodo = (m: ImpactMap): string => `${m.mapName} › ${m.nodeName}`;

  // What a row, or a tree item, opens.
  function abrirObjeto(o: { readonly type: string; readonly id: string }): void {
    const que = { type: o.type, id: o.id };
    if (!OBJECT_CARD_TYPES.has(o.type)) { cerrar(); onCatalogo(que); return; }
    if (!suelta) cerrar();
    onFicha(que, suelta);
  }
  function abrirProceso(slug: string): void {
    if (!suelta) cerrar();
    onFichaProceso(slug, suelta);
  }
  function abrirElemento(e: ImpactElement): void {
    const nombre = nombreElemento(e);
    cerrar();
    onIr({ tipo: 'elemento', slug: e.slug, element: e.element, nombre, delProceso: e.processLevel });
  }
  function abrirNodo(m: ImpactMap): void {
    cerrar();
    onMapa(m.map, m.node);
  }

  function boton(contenido: React.ReactNode, rotulo: string, alPulsar: () => void, enArbol = false, nombre?: string): React.JSX.Element {
    return <button type="button" className="catalogo-uso" title={rotulo} aria-label={nombre} tabIndex={enArbol ? -1 : undefined} onClick={alPulsar}>{contenido}</button>;
  }
  const rotuloObjeto = (t: string, nombre: string): string => (OBJECT_CARD_TYPES.has(t) ? S.fichaObjeto.abrirFicha(nombre) : S.fichaProceso.abrirObjeto(nombre));

  /** The first ways in, written out, and how many more there are. */
  function vias(todas: readonly string[]): string {
    const resto = todas.length - VIAS;
    return `${todas.slice(0, VIAS).join('; ')}${resto > 0 ? ` ${F.yMas(resto)}` : ''}`;
  }

  function fila(clavesFila: string, principal: React.ReactNode, tipo: string, motivo: string, distancia: number): React.JSX.Element {
    return (
      <li key={clavesFila}>
        <div className="ficha-objeto">{principal}<span className="impacto-tipo">{tipo}</span></div>
        <div className="impacto-motivo">{motivo}{distancia > 1 && <span className="impacto-pasos">{F.pasos(distancia)}</span>}</div>
      </li>
    );
  }

  const filaObjeto = (o: ImpactObject): React.JSX.Element => fila(
    JSON.stringify([o.type, o.id]),
    boton(conId(o.name, o.id), rotuloObjeto(o.type, o.name), () => abrirObjeto(o)),
    nombreTipo(o.type),
    vias(o.through.flatMap((from) => from.fields.map((f) => por(nombreObjeto(from.type, from.id), f)))),
    o.distance,
  );

  const filaElemento = (e: ImpactElement): React.JSX.Element => {
    const nombre = nombreElemento(e);
    const proceso = nombreProceso(e.slug);
    return fila(
      JSON.stringify([e.slug, e.element]),
      // Named after its process too: «The process», or a task name, repeats from one to another.
      boton(e.processLevel ? nombre : conId(nombre, e.element), S.fichaProceso.irA(nombre, proceso), () => abrirElemento(e), false, S.fichaProceso.irA(nombre, proceso)),
      proceso,
      vias(e.through.flatMap((from) => from.relations.map((r) => por(nombreObjeto(from.type, from.id), r)))),
      e.distance,
    );
  };

  function filaProceso(p: ImpactProcess, porElementos: ReadonlyMap<string, Propios>): React.JSX.Element {
    const nombre = p.name || p.slug;
    const propios = porElementos.get(p.slug);
    return fila(
      p.slug,
      boton(conId(nombre, p.id ?? p.slug), F.abrirFichaProceso(nombre), () => abrirProceso(p.slug)),
      nombreTipo('process'),
      vias([
        ...(propios?.entero === true ? [F.porElProceso] : []),
        ...(propios === undefined || propios.nombres.length === 0 ? [] : [F.porElementos(propios.nombres[0]!, propios.nombres.length - 1)]),
        ...p.calls.map((c) => F.llama(nombreProceso(c.target), c.elementName || c.element) + (c.ambiguous === true ? ` (${F.ambigua})` : '')),
      ]),
      p.distance,
    );
  }

  const filaMapa = (m: ImpactMap): React.JSX.Element => fila(
    JSON.stringify([m.map, m.node]),
    boton(nombreNodo(m), F.alMapa(nombreNodo(m)), () => abrirNodo(m)),
    '',
    m.object === undefined ? F.muestraProceso(nombreProceso(m.process!)) : F.muestra(nombreObjeto(m.object.type, m.object.id)),
    m.distance,
  );

  /** One list, cut at 200 rows with the button for the next ones. */
  function filas<T>(cual: string, todas: readonly T[], dibujar: (f: T) => React.JSX.Element): React.JSX.Element {
    const vistas = limites.get(cual) ?? FILAS_POR_TANDA;
    return <>
      {todas.length === 0 ? <p className="catalogo-vacio">{S.fichaProceso.ninguno}</p> : <ul className="impacto-filas">{todas.slice(0, vistas).map(dibujar)}</ul>}
      <BotonMas vistos={vistas} total={todas.length} paso={FILAS_POR_TANDA} texto={S.fichaProceso.mas} onMas={(n) => setLimites(new Map(limites).set(cual, n))} />
    </>;
  }

  /** One of the four groups, split into direct and indirect. */
  function grupo<T extends { readonly distance: number }>(nombre: 'objects' | 'elements' | 'processes' | 'maps', todas: readonly T[], dibujar: (f: T) => React.JSX.Element): React.JSX.Element {
    const partes = [['direct', todas.filter((f) => f.distance === 1)], ['indirect', todas.filter((f) => f.distance !== 1)]] as const;
    return (
      <section className="ficha-seccion" data-seccion={nombre} aria-labelledby={`${base}-${nombre}`}>
        <h3 id={`${base}-${nombre}`}>{F.grupos[nombre]}<span className="ficha-conteo">{todas.length}</span></h3>
        {nombre === 'elements' && <p className="impacto-nota">{F.elementosNota}</p>}
        {todas.length > 0 && partes.map(([parte, suyas]) => (
          <section key={parte} data-parte={parte}>
            <h4>{F[parte]}<span className="ficha-conteo">{suyas.length}</span></h4>
            {suyas.length > 0 && filas(`${nombre}-${parte}`, suyas, dibujar)}
          </section>
        ))}
      </section>
    );
  }

  const nada = (r: ImpactReport): boolean => r.objects.length + r.elements.length + r.processes.length + r.maps.length + r.cycles.length === 0;

  /** RM-06 § 6.6: what was not checked, before the lists. */
  function limitesDelInforme(r: ImpactReport): React.JSX.Element {
    return <>
      {r.unreadable.length > 0 && <div className="impacto-parcial" role="status" data-seccion="unreadable">
        <p>{F.parcial(r.unreadable.length)}</p>
        {filas('unreadable', r.unreadable, (p) => <li key={p.slug}><strong>{p.name || p.slug}</strong>: {p.message}</li>)}
      </div>}
      {r.unresolvedCalls > 0 && <p className="impacto-limite">{F.sinResolver(r.unresolvedCalls)}</p>}
      {r.ambiguousCalls > 0 && <p className="impacto-limite">{F.ambiguas(r.ambiguousCalls)}</p>}
    </>;
  }

  function lista(r: ImpactReport): React.JSX.Element {
    const porElementos = new Map<string, Propios>();
    for (const e of r.elements) {
      let suyos = porElementos.get(e.slug);
      if (suyos === undefined) porElementos.set(e.slug, (suyos = { entero: false, nombres: [] }));
      if (e.processLevel) suyos.entero = true;
      else suyos.nombres.push(nombreElemento(e));
    }
    return <>
      {grupo('objects', r.objects, filaObjeto)}
      {grupo('elements', r.elements, filaElemento)}
      {grupo('processes', r.processes, (p) => filaProceso(p, porElementos))}
      {grupo('maps', r.maps, filaMapa)}
      {r.cycles.length > 0 && <section className="ficha-seccion" data-seccion="cycles" aria-labelledby={`${base}-cycles`}>
        <h3 id={`${base}-cycles`}>{F.ciclos}<span className="ficha-conteo">{r.cycles.length}</span></h3>
        {filas('cycles', r.cycles, (c) => {
          if (c.kind === 'call') return <li key={JSON.stringify(c)}>{F.cicloLlamada(nombreProceso(c.from), c.element, nombreProceso(c.to))}</li>;
          return <li key={JSON.stringify(c)}>{F.cicloObjeto[c.kind](nombreObjeto(c.kind, c.from), nombreObjeto(c.kind, c.to))}</li>;
        })}
      </section>}
    </>;
  }

  // The tree: one page of its rows at a time, the one that holds the current item.
  const enArbol = Math.max(filasArbol.findIndex((f) => f.node.key === actualEnArbol), 0);
  // The last page is a full one: End does not leave one row on view.
  const desde = Math.min(Math.floor(enArbol / FILAS_POR_TANDA) * FILAS_POR_TANDA, Math.max(filasArbol.length - FILAS_POR_TANDA, 0));

  /** Makes the row `at` the current one, drawing its page, and focuses it. */
  function irEnArbol(at: number): void {
    const destino = filasArbol[Math.min(Math.max(at, 0), filasArbol.length - 1)]!;
    flushSync(() => setActualEnArbol(destino.node.key));
    dialogo.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus();
  }

  function plegar(key: string, plegado: boolean): void {
    const nuevos = new Set(plegados);
    if (plegado) nuevos.add(key);
    else nuevos.delete(key);
    setPlegados(nuevos);
    setActualEnArbol(key);
  }

  function activar(n: TreeNode): void {
    if (n.map !== undefined) abrirNodo(n.map);
    else if (n.element !== undefined) abrirElemento(n.element);
    else if (n.object !== undefined) abrirObjeto(n.object);
    else if (n.slug !== undefined) abrirProceso(n.slug);
  }

  function tecla(e: React.KeyboardEvent, at: number): void {
    // With Alt, Ctrl or Meta the key is the browser's.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const { node, parent } = filasArbol[at]!;
    const abierto = node.children.length > 0 && !plegados.has(node.key);
    if (e.key === 'ArrowDown') irEnArbol(at + 1);
    else if (e.key === 'ArrowUp') irEnArbol(at - 1);
    else if (e.key === 'Home') irEnArbol(0);
    else if (e.key === 'End') irEnArbol(filasArbol.length - 1);
    else if (e.key === 'ArrowRight') {
      if (abierto) irEnArbol(at + 1);
      else if (node.children.length > 0) plegar(node.key, false);
    } else if (e.key === 'ArrowLeft') {
      if (abierto) plegar(node.key, true);
      else if (parent >= 0) irEnArbol(parent);
    } else if (e.key === 'Enter' || e.key === ' ') activar(node);
    else return;
    e.preventDefault();
  }

  function contenidoDeNodo(n: TreeNode): React.JSX.Element {
    const proceso = n.slug === undefined ? '' : nombreProceso(n.slug);
    if (n.map !== undefined) return <>{boton(nombreNodo(n.map), F.alMapa(nombreNodo(n.map)), () => activar(n), true)}<span className="impacto-tipo">{F.mapa}</span></>;
    if (n.element !== undefined) {
      const nombre = nombreElemento(n.element);
      return boton(n.element.processLevel ? nombre : conId(nombre, n.element.element), S.fichaProceso.irA(nombre, proceso), () => activar(n), true);
    }
    const nombre = n.name || proceso;
    const tipo = n.object === undefined ? 'process' : n.object.type;
    const rotulo = n.object === undefined ? F.abrirFichaProceso(nombre) : rotuloObjeto(tipo, nombre);
    return <>
      {boton(n.object === undefined ? nombre : conId(nombre, n.object.id), rotulo, () => activar(n), true)}
      <span className="impacto-tipo">{nombreTipo(tipo)}</span>
      {n.cycle !== undefined && <span className="ficha-marca">{n.cycle.kind === 'itself' ? F.cortadoMismo : n.cycle.kind === 'above' ? F.cortado(nombre) : F.cortadoCon(n.cycle.parent || nombreProceso(n.cycle.parentSlug ?? ''))}</span>}
      {n.calls !== undefined && <span className="impacto-tipo">{F.llamaDesde(n.calls.join(', '))}</span>}
    </>;
  }

  function arbol(): React.JSX.Element {
    const hasta = Math.min(desde + FILAS_POR_TANDA, filasArbol.length);
    return <section className="impacto-arbol">
      <p className="impacto-nota" role="status">{F.filasDelArbol(desde + 1, hasta, filasArbol.length)}</p>
      {desde > 0 && <button type="button" className="boton" onClick={() => irEnArbol(Math.floor((desde - 1) / FILAS_POR_TANDA) * FILAS_POR_TANDA)}>{F.anteriores}</button>}
      <ul role="tree" aria-labelledby={`${base}-titulo`}>
        {filasArbol.slice(desde, hasta).map((f, i) => {
          const at = desde + i;
          const { node } = f;
          const conHijos = node.children.length > 0;
          const abierto = conHijos && !plegados.has(node.key);
          return (
            <li
              key={node.key}
              role="treeitem"
              tabIndex={at === enArbol ? 0 : -1}
              aria-level={f.level}
              aria-posinset={f.position}
              aria-setsize={f.siblings}
              aria-expanded={conHijos ? abierto : undefined}
              data-tipo={node.kind}
              style={{ '--nivel': f.level - 1 } as React.CSSProperties}
              // The item takes the keyboard, also after a click on what it holds.
              onFocus={(e) => {
                if (e.target !== e.currentTarget) e.currentTarget.focus();
                else if (node.key !== actualEnArbol) setActualEnArbol(node.key);
              }}
              onKeyDown={(e) => tecla(e, at)}
            >
              <span className="impacto-pliegue" aria-hidden="true" onClick={conHijos ? () => plegar(node.key, abierto) : undefined}>{conHijos ? (abierto ? '▾' : '▸') : ''}</span>
              <span className="impacto-contenido">
                {contenidoDeNodo(node)}
                {node.more > 0 && <span className="impacto-mas-vias">{F.masVias(node.more)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {hasta < filasArbol.length && <button type="button" className="boton" onClick={() => irEnArbol(hasta)}>{F.siguientes}</button>}
    </section>;
  }

  const dicho = aviso?.de === mostrado ? aviso : null;

  return (
    <dialog
      ref={dialogo}
      className="catalogo ficha impacto"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 ref={titulo} tabIndex={-1} id={`${base}-titulo`} title={informe === null ? undefined : F.tituloDe(informe.subject.name)}>{informe === null ? F.titulo : F.tituloDe(informe.subject.name)}</h2>
        <div className="impacto-vista" role="group" aria-label={F.vista}>
          {(['lista', 'arbol'] as const).map((v) => <button key={v} type="button" className="boton" aria-pressed={vista === v} onClick={() => setVista(v)}>{F[v]}</button>)}
        </div>
        <div className="ficha-acciones">
          <button type="button" className="boton" disabled={informe === null || vieja} onClick={(e) => { if (informe !== null) void exportar(informe, 'xlsx', e.detail); }}>{S.fichaProceso.exportarXlsx}</button>
          <button type="button" className="boton" disabled={informe === null || vieja} onClick={(e) => { if (informe !== null) void exportar(informe, 'csv', e.detail); }}>{S.sipoc.exportarCsv}</button>
          <button type="button" className="boton" onClick={cerrar}>{S.fichaProceso.cerrar}</button>
        </div>
      </header>
      <div className="ficha-cuerpo" key={clave}>
        {/* Mounted before it has text, so that a screen reader says it. */}
        <p className={dicho === null ? 'impacto-aviso vacio' : `impacto-aviso${dicho.fallo ? ' fallo' : ''}`} role="status">{dicho?.texto}</p>
        {error !== null && <p className="catalogo-error" role="alert">{F.error(error)}</p>}
        {error === null && informe === null && <p className="catalogo-vacio" role="status">{F.pendiente}</p>}
        {informe !== null && <>
          <p className="impacto-nota">{F.sinPersonas}</p>
          {limitesDelInforme(informe)}
          {nada(informe) ? <p className="impacto-nada">{F.nada(informe.processesRead)}</p> : vista === 'lista' ? lista(informe) : arbol()}
        </>}
      </div>
    </dialog>
  );
}
