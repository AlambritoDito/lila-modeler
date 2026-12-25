/**
 * The repository summary (#930, epic #910): what is missing in a repository, by kind, gaps first,
 * each section saying what was examined and each row opening its source. Read-only.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K, as `ProcessCard`. Nothing is computed here:
 * the content is the engine's `repositorySummary` over the document `leer` gives (the canvas process
 * read live) and the export is `repositorySummaryWorkbook` of the summary shown, the very object the
 * engine returned (#993). It reads no app state, so another interface can mount it.
 *
 * A card opened from a row takes its place and gives it back (`useAnfitrion`); so does the catalog
 * panel. While `tapada` it stays mounted, and reads the repository again when it comes back.
 */
import {
  OBJECT_CARD_TYPES, repositorySummary, repositorySummaryWorkbook,
  type ProjectDocument, type RepositorySummary as Resumen, type SummaryActivity, type SummaryObject, type SummarySection,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useStrings } from './i18n';
import type { ObjetoFicha } from './ObjectCard';
import { BotonMas, devolverFoco, useFocoDentro, type DestinoFicha } from './ProcessCard';
import { ceder, FILAS_POR_TANDA, unaLinea } from './RiskRegister';

/** Milliseconds of work between two yields to the page. */
const TRAMO = 30;

/** The sections, in the engine's order. */
export const SECCIONES = [
  'activitiesWithoutResponsible', 'unresolvedReferences', 'unresolvedCalls', 'unresolvedPoolLinks', 'unresolvedMapTargets',
  'unusedObjects', 'risksWithoutControl', 'elementsWithUncontrolledRisk', 'risksWithoutAssessment',
] as const;
type Seccion = (typeof SECCIONES)[number];

interface Props {
  /** The repository as it is now. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** A new value when the repository changed: the summary reads it again. */
  revision?: unknown;
  /** Settings → Advanced: objects and elements show their id too. */
  mostrarIds: boolean;
  /** A dialog opened from the summary is over it. */
  tapada: boolean;
  /** Saves the XLSX; resolves to why it was not saved, or `null`. */
  onExportar: (datos: Uint8Array) => Promise<string | null>;
  /** An element of a process. The summary has closed by then. */
  onIr: (destino: DestinoFicha) => void;
  /** A map at one of its nodes. The summary has closed by then. */
  onMapa: (mapa: string, nodo: string) => void;
  /** The object card of a type that has one, over the summary. */
  onFicha: (objeto: ObjetoFicha) => void;
  /** The process card of the process `slug`, over the summary. */
  onProceso: (slug: string) => void;
  /** The catalog panel on an object, over the summary; `false` when it did not open. */
  onCatalogo: (objeto: ObjetoFicha) => boolean;
  onCerrar: () => void;
}

export function RepositorySummary({ leer, revision, mostrarIds, tapada, onExportar, onIr, onMapa, onFicha, onProceso, onCatalogo, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.resumenRepositorio;
  const C = S.fichaProceso;
  const P = S.catalogo.panel;
  const R = S.registroRiesgos;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [repositorio, setRepositorio] = useState<{ readonly documento: ProjectDocument; readonly revision: unknown } | null>(null);
  const [calculado, setCalculado] = useState<{ readonly resumen: Resumen; readonly revision: unknown } | null>(null);
  const resumen = calculado?.resumen ?? null;
  const [leyendo, setLeyendo] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [personas, setPersonas] = useState(false);
  const [abiertas, setAbiertas] = useState<ReadonlySet<Seccion>>(new Set());
  const [limites, setLimites] = useState<ReadonlyMap<Seccion, number>>(new Map());
  /** What had the focus when a dialog went over the summary. */
  const dejado = useRef<HTMLElement | null>(null);

  function releer(vigente: () => boolean = () => true): void {
    setLeyendo(true);
    leer().then((l) => { if (vigente()) setRepositorio({ documento: l.documento, revision }); }, (e: unknown) => { if (vigente()) { setError(unaLinea(e)); setLeyendo(false); } });
  }

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    titulo.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let vigente = true;
    releer(() => vigente);
    return () => { vigente = false; };
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

  const tapado = useRef(tapada);
  useEffect(() => {
    if (tapado.current === tapada) return;
    tapado.current = tapada;
    if (tapada) return;
    if (!dialogo.current?.open) dialogo.current?.showModal();
    (dejado.current?.isConnected === true ? dejado.current : titulo.current)?.focus();
    releer();
  }, [tapada]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (repositorio === null) return undefined;
    let vigente = true;
    let desde = performance.now();
    // Closing, or reading again, stops the work at the next pause.
    const pause = async (): Promise<void> => {
      if (!vigente) throw new Error('closed');
      if (performance.now() - desde < TRAMO) return;
      await ceder();
      if (!vigente) throw new Error('closed');
      desde = performance.now();
    };
    setError(null);
    repositorySummary(repositorio.documento, { pause, locale }).then(
      (r) => { if (vigente) { setCalculado({ resumen: r, revision: repositorio.revision }); setLeyendo(false); } },
      (e: unknown) => { if (vigente) { setError(unaLinea(e)); setCalculado(null); setLeyendo(false); } },
    );
    return () => { vigente = false; };
  }, [repositorio, locale]);

  useFocoDentro(dialogo, titulo, [resumen, tapada]);

  function cerrar(): void {
    dialogo.current?.close();
    devolverFoco(previo.current);
    onCerrar();
  }

  /** Remembers the row, so the way back from a dialog lands on it. */
  function sobre(abrir: () => void): void {
    dejado.current = document.activeElement as HTMLElement | null;
    abrir();
  }

  function fuera(ir: () => void): void {
    dialogo.current?.close();
    ir();
  }

  function alCatalogo(objeto: ObjetoFicha): void {
    sobre(() => {
      dialogo.current?.close();
      if (!onCatalogo(objeto)) dialogo.current?.showModal();
    });
  }

  async function exportar(r: Resumen): Promise<void> {
    setAviso(null);
    try {
      const { bytes, report } = repositorySummaryWorkbook(r, { locale, includePersons: personas });
      const fallo = await onExportar(bytes);
      const perdidas = report.lossy.length + report.tooLong.length;
      if (fallo !== null) setAviso(F.errorExportar(fallo));
      else if (perdidas > 0) setAviso(F.incompleto(perdidas));
    } catch (e) {
      setAviso(F.errorExportar(unaLinea(e)));
    }
  }

  // KPIs have no screen of their own yet (#967): their type still reads as a word.
  const nombreTipo = (t: string): string => (Object.hasOwn(P.tipo, t) ? P.tipo[t as keyof typeof P.tipo] : t === 'kpi' ? 'KPI' : t);
  const campo = (c: string): string => (Object.hasOwn(P.campos, c) ? P.campos[c as keyof typeof P.campos] : c);
  const relacion = (r: string): string => (Object.hasOwn(P.relaciones, r) ? P.relaciones[r as keyof typeof P.relaciones] : r);
  const conId = (nombre: string, id: string): React.JSX.Element => <>{nombre}{mostrarIds && nombre !== id && <span className="registro-id">{id}</span>}</>;

  function boton(contenido: React.ReactNode, rotulo: string, alPulsar: () => void): React.JSX.Element {
    return <button type="button" className="catalogo-uso" title={rotulo} onClick={alPulsar}>{contenido}</button>;
  }

  function objeto(o: ObjetoFicha & { readonly name: string }): React.JSX.Element {
    return OBJECT_CARD_TYPES.has(o.type)
      ? boton(conId(o.name, o.id), S.fichaObjeto.abrirFicha(o.name), () => sobre(() => onFicha({ type: o.type, id: o.id })))
      : boton(conId(o.name, o.id), C.abrirObjeto(o.name), () => alCatalogo({ type: o.type, id: o.id }));
  }

  /** The element of an activity, to the canvas; a use by the process itself reads as such. */
  function elemento(a: SummaryActivity, delProceso = false): React.JSX.Element {
    const texto = delProceso ? R.elProceso : a.elementName || a.element;
    return boton(delProceso ? texto : conId(texto, a.element), C.irA(texto, a.processName),
      () => fuera(() => onIr({ tipo: 'elemento', slug: a.slug, element: a.element, nombre: texto, delProceso })));
  }

  const proceso = (slug: string, nombre: string): React.JSX.Element => boton(nombre || slug, F.abrirProceso(nombre || slug), () => sobre(() => onProceso(slug)));

  /** A row: what is wrong, and where. */
  const par = (i: number, izquierda: React.ReactNode, derecha: React.ReactNode): React.JSX.Element => (
    <li key={i}><div className="ficha-objeto">{izquierda}</div><div className="ficha-llamada">{derecha}</div></li>
  );

  function filas(r: Resumen, nombre: Seccion, vistas: number): React.JSX.Element[] {
    const de = <Row,>(s: SummarySection<Row>): readonly Row[] => (s.checked ? s.rows.slice(0, vistas) : []);
    const sinUbicar = (estado: Resumen['risksWithoutAssessment'] extends SummarySection<infer T> ? T : never): string => {
      const texto = (state: typeof estado.state, reason: typeof estado.reason): string => {
        if (state === 'placed') return S.fichaObjeto.ubicado;
        if (state === 'not-assessed') return R.sinEvaluar;
        if (state === 'scale-not-in-catalog') return R.escalaAusente;
        return { outside: R.fueraDeEscala, incomplete: R.incompleta, 'no-scale': R.sinEscala, 'no-grid': R.sinNiveles }[reason!];
      };
      return F.evaluacion(texto(estado.state, estado.reason), texto(estado.residual, estado.residualReason));
    };
    const riesgo = (o: SummaryObject, i: number, derecha: React.ReactNode = null): React.JSX.Element => par(i, objeto(o), derecha);
    switch (nombre) {
      case 'activitiesWithoutResponsible':
        return de(r.activitiesWithoutResponsible).map((a, i) => par(i, elemento(a), proceso(a.slug, a.processName)));
      case 'unresolvedReferences':
        return de(r.unresolvedReferences).map((u, i) => {
          const falta = <span className="ficha-marca">{F.falta(nombreTipo(u.type), u.id ?? '')}</span>;
          if ('element' in u) return par(i, elemento(u), <>{proceso(u.slug, u.processName)}<span className="ficha-campo">{relacion(u.relation)}</span>{falta}</>);
          return par(i, objeto({ type: u.source.type, id: u.source.id!, name: u.source.name ?? u.source.id! }),
            <><span className="ficha-campo">{`${nombreTipo(u.source.type)} · ${campo(u.field)}`}</span>{falta}</>);
        });
      case 'unresolvedCalls':
        return de(r.unresolvedCalls).map((c, i) => par(i, elemento(c),
          <>{proceso(c.slug, c.processName)}<span className="ficha-marca">{c.reason === 'empty' ? F.sinLlamado : F.falta(F.proceso, c.calledElement)}</span></>));
      case 'unresolvedPoolLinks':
        return de(r.unresolvedPoolLinks).map((l, i) => par(i, objeto(l),
          <>{l.pool !== undefined && <span>{l.pool}</span>}<span className="ficha-marca">{F.enlace[l.reason]}</span></>));
      case 'unresolvedMapTargets':
        return de(r.unresolvedMapTargets).map((m, i) => par(i,
          boton(conId(m.nodeName || m.node, m.node), F.abrirNodo(m.nodeName || m.node, m.mapName), () => fuera(() => onMapa(m.map, m.node))),
          <><span>{m.mapName}</span><span className="ficha-marca">{m.missingObject !== undefined ? F.falta(nombreTipo(m.missingObject.type), m.missingObject.id)
            : m.process === undefined ? F.falta(F.mapa, m.missingMap ?? '') : F.falta(F.proceso, m.process)}</span></>));
      case 'unusedObjects':
        return de(r.unusedObjects).map((o, i) => par(i, objeto(o), <>
          <span className="ficha-campo">{nombreTipo(o.type)}</span>
          {o.onMaps !== undefined && <span className="ficha-campo">{F.enMapas(o.onMaps)}</span>}
        </>));
      case 'risksWithoutControl':
        return de(r.risksWithoutControl).map((o, i) => riesgo(o, i));
      case 'elementsWithUncontrolledRisk':
        return de(r.elementsWithUncontrolledRisk).map((e, i) => par(i, elemento(e, e.processLevel), <>
          {proceso(e.slug, e.processName)}
          {e.risks.map((k, j) => (k.resolved
            ? <span key={j}>{objeto({ type: 'risk', id: k.id!, name: k.name! })}</span>
            : <span key={j} className="ficha-marca">{F.falta(nombreTipo('risk'), k.id ?? '')}</span>))}
        </>));
      case 'risksWithoutAssessment':
        return de(r.risksWithoutAssessment).map((o, i) => riesgo(o, i, <span className="ficha-campo">{sinUbicar(o)}</span>));
    }
  }

  function seccion(r: Resumen, nombre: Seccion): React.JSX.Element {
    const s = r[nombre] as SummarySection<unknown>;
    const T = F.secciones[nombre];
    const total = s.checked ? s.rows.length : 0;
    const estado = !s.checked ? F.sinRevisar[s.reason] : total > 0 ? T.huecos(total, s.examined) : T.sinHuecos(s.examined);
    const abierta = total > 0 && abiertas.has(nombre);
    const vistas = limites.get(nombre) ?? FILAS_POR_TANDA;
    const cabeza = (
      <>
        <span className="resumen-titulo">
          <h3 id={`${base}-${nombre}`}>{T.titulo}</h3>
          <span className="resumen-estado">{estado}</span>
          {s.checked && s.partial === true && <span className="ficha-marca">{F.parcial}</span>}
        </span>
        {/* The number is what is wrong; a section that was not checked has none. */}
        <span className="resumen-numero" aria-hidden="true">{!s.checked ? '—' : total}</span>
      </>
    );
    return (
      <section key={nombre} className={`resumen-seccion${total > 0 ? ' con-huecos' : ''}`} data-seccion={nombre} aria-labelledby={`${base}-${nombre}`}>
        {total === 0 ? <div className="resumen-cabeza">{cabeza}</div> : (
          <details open={abierta}>
            <summary className="resumen-cabeza" onClick={(e) => {
              e.preventDefault();
              const otras = new Set(abiertas);
              if (!otras.delete(nombre)) otras.add(nombre);
              setAbiertas(otras);
            }}>{cabeza}</summary>
            {abierta && <div className="resumen-filas">
              <p className="resumen-hacer">{T.hacer}</p>
              <ul className="ficha-filas">{filas(r, nombre, vistas)}</ul>
              <BotonMas vistos={vistas} total={total} paso={FILAS_POR_TANDA} texto={C.mas} onMas={(n) => setLimites(new Map(limites).set(nombre, n))} />
            </div>}
          </details>
        )}
      </section>
    );
  }

  /** Gaps first, then what was not checked, then what has none. */
  const orden = (s: SummarySection<unknown>): number => (!s.checked ? 1 : s.rows.length > 0 ? 0 : 2);

  return (
    <dialog
      ref={dialogo}
      className="catalogo ficha resumen-repositorio"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 ref={titulo} tabIndex={-1} id={`${base}-titulo`}>{F.titulo}</h2>
        <div className="ficha-acciones">
          <label className="ficha-casilla">
            <input type="checkbox" checked={personas} onChange={(e) => setPersonas(e.target.checked)} />
            {S.fichaObjeto.incluirPersonas}
          </label>
          <button type="button" className="boton" disabled={resumen === null || leyendo || calculado?.revision !== revision} onClick={() => { if (resumen !== null) void exportar(resumen); }}>{C.exportarXlsx}</button>
        </div>
        <button type="button" className="boton resumen-cerrar" onClick={cerrar}>{C.cerrar}</button>
      </header>
      <div className="ficha-cuerpo">
        {aviso !== null && <p className="catalogo-error" role="alert">{aviso}</p>}
        {error !== null && <p className="catalogo-error" role="alert">{F.error(error)}</p>}
        {error === null && leyendo && resumen === null && <p className="catalogo-vacio" role="status">{F.pendiente}</p>}
        {resumen !== null && <>
          <p className="resumen-total">{F.total(
            SECCIONES.filter((n) => orden(resumen[n] as SummarySection<unknown>) === 0).length,
            SECCIONES.filter((n) => !resumen[n].checked).length,
            SECCIONES.length,
          )}</p>
          {resumen.unreadable.length > 0 && <section className="resumen-ilegibles" data-seccion="unreadable">
            <p>{F.ilegibles(resumen.unreadable.length)}</p>
            <ul>{resumen.unreadable.slice(0, FILAS_POR_TANDA).map((p) => <li key={p.slug}>{proceso(p.slug, p.name)}</li>)}</ul>
          </section>}
          <div className="resumen-lista">
            {[...SECCIONES].sort((a, b) => orden(resumen[a] as SummarySection<unknown>) - orden(resumen[b] as SummarySection<unknown>)).map((n) => seccion(resumen, n))}
          </div>
        </>}
      </div>
    </dialog>
  );
}
