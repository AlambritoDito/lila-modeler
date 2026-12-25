/**
 * The object card (#929, epic #910): one read view of a role, unit, system, document, risk, control,
 * product or data entity — its data fields, what it refers to, where it is used, who holds a role and how a risk is assessed — each
 * row opening its source. Read-only: nothing is written to the model or the catalog.
 *
 * A modal `<dialog>`, as `ProcessCard`. Nothing is computed here: the content is the engine's
 * `objectCard` over the document `leer` gives and the export is `objectCardWorkbook` of the card
 * shown. It reads no app state, so another interface can mount it.
 *
 * Opened from inside another modal dialog it takes its place (`useAnfitrion`). While `tapada` (a dialog it asked for is over it) it stays
 * mounted and closed, and reads the repository again when it comes back.
 */
import {
  OBJECT_CARD_TYPES, objectCard, objectCardWorkbook, processesOf, qualityList, readableField,
  type CardReference, type ObjectCard as Ficha, type ProjectDocument, type RiskAssessment,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { QualitySection, type QualityCards } from './calidad/QualitySection';
import { useLocale, useStrings } from './i18n';
import { BotonMas, devolverFoco, useAnfitrion, useFocoDentro, useSinInforme, type DestinoFicha } from './ProcessCard';
import { ceder, FILAS_POR_TANDA, unaLinea } from './RiskRegister';

/** A catalog object by its type and id. */
export interface ObjetoFicha {
  readonly type: string;
  readonly id: string;
}

/** Milliseconds of work between two yields to the page. */
const TRAMO = 30;

interface Props {
  /** The repository as it is now. */
  leer: () => Promise<{ readonly documento: ProjectDocument }>;
  /** A new value when the repository changed: the card reads it again. */
  revision?: unknown;
  /** The object to show. A new value while mounted opens it, with «Back» to the one before. */
  pedido: ObjetoFicha;
  /** Settings → Advanced: objects and elements show their id too. */
  mostrarIds: boolean;
  /** A dialog opened from the card is over it. */
  tapada: boolean;
  /** Saves the XLSX of the card shown; resolves to why it was not saved, or `null`. */
  onExportar: (datos: Uint8Array, nombre: string) => Promise<string | null>;
  /** An element of a process. The card has closed by then. */
  onIr: (destino: DestinoFicha) => void;
  /** RM-07 § 11.2: a node of a map. The card has closed by then. Without it no «On maps» is shown. */
  onMapa?: ((mapa: string, nodo: string) => void) | undefined;
  /**
   * The catalog panel on an object: `'esperar'` when it opened over the card (which comes back when
   * it closes), `'cerrar'` when it was already under the card, `'no'` when it did not open.
   */
  onCatalogo: (objeto: ObjetoFicha) => 'esperar' | 'cerrar' | 'no';
  /** #1307: the quality records that concern a risk, control, role or document, beside the card. Without it there is no section. */
  quality?: QualityCards | undefined;
  /** #1016: the impact report of the object shown, over this card; no button without it. */
  onImpacto?: ((objeto: ObjetoFicha) => void) | undefined;
  onCerrar: () => void;
}

/** A card left behind for another: where to come back to. */
interface Paso {
  readonly objeto: ObjetoFicha;
  readonly fila?: string;
  readonly limites?: ReadonlyMap<string, number>;
}

export function ObjectCard({ leer, revision, pedido, mostrarIds, tapada, onExportar, onIr, onMapa, onCatalogo, onImpacto, quality, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const F = S.fichaObjeto;
  const C = S.fichaProceso;
  const P = S.catalogo.panel;
  const R = S.registroRiesgos;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const encabezado = useRef<HTMLHeadingElement>(null);
  // Both captured on the first render, before anything here moves the focus or opens a dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const restaurar = useAnfitrion();
  const sinInforme = useSinInforme();
  const base = useId();
  const [pila, setPila] = useState<readonly Paso[]>([{ objeto: pedido }]);
  const actual = pila[pila.length - 1]!;
  const [repositorio, setRepositorio] = useState<{ readonly documento: ProjectDocument; readonly revision: unknown } | null>(null);
  const documento = repositorio?.documento ?? null;
  const [leida, setLeida] = useState<{ readonly ficha: Ficha; readonly documento: ProjectDocument; readonly revision: unknown } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [personas, setPersonas] = useState(false);
  /** By section, how many rows are drawn. */
  const [limites, setLimites] = useState<ReadonlyMap<string, number>>(new Map());
  /** The row to focus once the card shown is drawn (on the way back). */
  const pendiente = useRef<string | undefined>(undefined);
  /** What had the focus when a dialog went over the card. */
  const dejado = useRef<HTMLElement | null>(null);

  function releer(vigente: () => boolean = () => true): void {
    leer().then((l) => { if (vigente()) setRepositorio({ documento: l.documento, revision }); }, (e: unknown) => { if (vigente()) setError(unaLinea(e)); });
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
    const antes = dejado.current;
    (antes?.isConnected === true && !antes.matches(':disabled') ? antes : titulo.current)?.focus();
    releer();
  }, [tapada]); // eslint-disable-line react-hooks/exhaustive-deps

  const pedidoVisto = useRef(pedido);
  /** #1307: the windows the card came on top of, and how many steps it had then. */
  const encima = useRef<{ readonly ventana: HTMLDialogElement; readonly foco: Element | null; readonly pasos: number }[]>([]);
  useEffect(() => {
    if (pedidoVisto.current === pedido) return;
    pedidoVisto.current = pedido;
    // #1307: asked from a window that is over the card: it comes on top, taking that window's place until it closes.
    if (dialogo.current?.open === false) {
      const ventana = document.querySelector<HTMLDialogElement>('dialog[open]');
      if (ventana !== null) encima.current.push({ ventana, foco: document.activeElement, pasos: pila.length });
      ventana?.close();
      dialogo.current.showModal();
    }
    abrir(pedido);
  }, [pedido]); // eslint-disable-line react-hooks/exhaustive-deps

  const { type, id } = actual.objeto;
  const objeto = documento?.catalog?.find((o) => o.type === type && o.id === id);
  // The card drawn is the one asked for: never the one before while the next is read.
  const ficha = leida !== null && leida.ficha.object.type === type && leida.ficha.object.id === id ? leida.ficha : null;

  useEffect(() => {
    if (documento === null) return undefined;
    let vigente = true;
    let desde = performance.now();
    // Yields by time, not per process: a yield for each of 200 processes adds seconds.
    const pause = async (): Promise<void> => {
      if (performance.now() - desde < TRAMO) return;
      await ceder();
      if (!vigente) throw new Error('closed');
      desde = performance.now();
    };
    setError(null);
    if (!documento.catalog?.some((o) => o.type === type && o.id === id)) { setLeida(null); setError(F.noEsta); return undefined; }
    objectCard(documento, type, id, { pause, locale }).then(
      (f) => { if (vigente) setLeida({ ficha: f, documento, revision: repositorio!.revision }); },
      (e: unknown) => { if (vigente) setError(F.error(unaLinea(e))); },
    );
    return () => { vigente = false; };
  }, [repositorio, type, id, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  // #1307: a record can name an object no process uses; the card does not say «not used» above the list of it.
  const registrado = useMemo(() => quality?.on === true && documento !== null
    && qualityList(documento, { drafts: new Map(), versions: new Map() }, { object: `${type}/${id}`, today: quality.host.today(), limit: 0 }).total > 0,
  [quality?.on, documento?.qualityRecords, type, id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never export a card older than the repository: off until it has been read again.
  const vieja = leida !== null && leida.revision !== revision;

  const clave = `${type}/${id}`;
  useEffect(() => {
    if (ficha === null) return;
    const fila = pendiente.current;
    pendiente.current = undefined;
    const destino = fila === undefined ? undefined : dialogo.current?.querySelector<HTMLElement>(`[data-fila="${CSS.escape(fila)}"]`);
    (destino ?? encabezado.current)?.focus();
  }, [ficha === null, clave]); // eslint-disable-line react-hooks/exhaustive-deps

  useFocoDentro(dialogo, titulo, [objeto === undefined, ficha, tapada]);

  function mostrar(pasos: readonly Paso[], limitesNuevos: ReadonlyMap<string, number> = new Map()): void {
    setPila(pasos);
    setLimites(limitesNuevos);
    setAviso(null);
    setPersonas(false);
    // The control that had the focus is about to go; it must not leave the dialog.
    titulo.current?.focus();
  }

  function abrir(siguiente: ObjetoFicha, fila?: string): void {
    pendiente.current = undefined;
    mostrar([...pila.slice(0, -1), { objeto: actual.objeto, ...(fila === undefined ? {} : { fila }), limites }, { objeto: siguiente }]);
  }

  /** Back to the step `n`, the ones after it gone. */
  function volverA(n: number): void {
    const antes = pila[n - 1]!;
    pendiente.current = antes.fila;
    mostrar([...pila.slice(0, n - 1), { objeto: antes.objeto }], antes.limites);
  }

  function volver(): void {
    volverA(pila.length - 1);
  }

  /** Closes and shows again the dialog the card was opened over, with the focus where it was. */
  function cerrar(): void {
    dialogo.current?.close();
    // #1307: it came over a window: that one comes back, and the card waits under it as it was.
    const sobre = encima.current.pop();
    if (sobre?.ventana.isConnected === true) {
      sobre.ventana.showModal();
      if (sobre.foco instanceof HTMLElement) sobre.foco.focus();
      volverA(sobre.pasos);
      return;
    }
    restaurar();
    devolverFoco(previo.current);
    onCerrar();
  }

  function ir(destino: DestinoFicha): void {
    dialogo.current?.close();
    onIr(destino);
  }

  /** The catalog panel on `que`: over the card, or in its place when it was under it. */
  function alCatalogo(que: ObjetoFicha): void {
    dejado.current = document.activeElement as HTMLElement | null;
    dialogo.current?.close();
    const hecho = onCatalogo(que);
    if (hecho === 'cerrar') cerrar();
    else if (hecho === 'no') dialogo.current?.showModal();
  }

  /** An object row: its own card, or the panel for a type without one. */
  function abrirObjeto(que: ObjetoFicha, fila: string): void {
    if (OBJECT_CARD_TYPES.has(que.type)) abrir(que, fila);
    else alCatalogo(que);
  }

  async function exportar(f: Ficha): Promise<void> {
    setAviso(null);
    try {
      const { bytes, report } = objectCardWorkbook(f, { locale, includePersons: personas });
      const fallo = await onExportar(bytes, f.object.name);
      const perdidas = report.lossy.length + report.tooLong.length;
      if (fallo !== null) setAviso(F.errorExportar(fallo));
      else if (perdidas > 0) setAviso(F.incompleto(perdidas));
    } catch (e) {
      setAviso(F.errorExportar(unaLinea(e)));
    }
  }

  const nombreTipo = (t: string): string => (Object.hasOwn(P.tipo, t) ? P.tipo[t as keyof typeof P.tipo] : t);
  const campo = (c: string): string => (Object.hasOwn(P.campos, c) ? P.campos[c as keyof typeof P.campos] : c);
  const relacion = (r: string): string => (Object.hasOwn(P.relaciones, r) ? P.relaciones[r as keyof typeof P.relaciones] : r);
  const conId = (nombre: string, identificador: string): React.JSX.Element => <>{nombre}{mostrarIds && nombre !== identificador && <span className="registro-id">{identificador}</span>}</>;

  function boton(fila: string, contenido: React.ReactNode, rotulo: string, alPulsar: () => void): React.JSX.Element {
    return <button type="button" className="catalogo-uso" data-fila={fila} title={rotulo} onClick={alPulsar}>{contenido}</button>;
  }

  function enlaceObjeto(fila: string, que: ObjetoFicha, nombre: string): React.JSX.Element {
    const rotulo = OBJECT_CARD_TYPES.has(que.type) ? F.abrirFicha(nombre) : C.abrirObjeto(nombre);
    return boton(fila, conId(nombre, que.id), rotulo, () => abrirObjeto({ type: que.type, id: que.id }, fila));
  }

  /** A row of two aligned columns. */
  const par = (clave: string, izquierda: React.ReactNode, derecha: React.ReactNode): React.JSX.Element => (
    <li key={clave}><div className="ficha-objeto">{izquierda}</div><div className="ficha-llamada">{derecha}</div></li>
  );

  const cuantas = (seccion: string): number => limites.get(seccion) ?? FILAS_POR_TANDA;
  const mas = (seccion: string, total: number): React.JSX.Element => (
    <BotonMas vistos={cuantas(seccion)} total={total} paso={FILAS_POR_TANDA} texto={C.mas} onMas={(n) => setLimites(new Map(limites).set(seccion, n))} />
  );

  function seccion(nombre: keyof typeof F.secciones | 'dataFields', total: number | null, contenido: React.ReactNode): React.JSX.Element {
    return (
      <section className="ficha-seccion" data-seccion={nombre} aria-labelledby={`${base}-${nombre}`}>
        <h3 id={`${base}-${nombre}`}>{nombre === 'dataFields' ? P.campos.dataFields : F.secciones[nombre]}{total !== null && total > 0 && <span className="ficha-conteo">{total}</span>}</h3>
        {total === 0 ? <p className="catalogo-vacio">{C.ninguno}</p> : contenido}
      </section>
    );
  }

  function lista<T>(nombre: keyof typeof F.secciones | 'dataFields', filas: readonly T[], fila: (f: T, i: number) => React.JSX.Element): React.JSX.Element {
    return seccion(nombre, filas.length, <>
      <ul className="ficha-filas">{filas.slice(0, cuantas(nombre)).map(fila)}</ul>
      {mas(nombre, filas.length)}
    </>);
  }

  function referencia(r: CardReference, i: number): React.JSX.Element {
    return par(`${r.field}/${r.id}`, <span className="ficha-campo">{campo(r.field)}</span>, <>
      {r.resolved
        ? enlaceObjeto(`ref/${i}`, { type: r.type, id: r.id }, r.name ?? r.id)
        : <><span>{r.id}</span><span className="ficha-marca">{C.noEnCatalogo}</span></>}
      {r.labels !== undefined && <span className="ficha-campo">{r.labels.join('; ')}</span>}
    </>);
  }

  /**
   * RM-08 § 3.2: the data fields of the object as stored, one line each, in the author's order. A
   * value the engine cannot read makes the object read-only: the card says so, as the panel does,
   * and shows none of it.
   */
  function datos(object: Ficha['object']): React.JSX.Element | null {
    if (object.type !== 'data-entity' || !Object.hasOwn(object, 'dataFields')) return null;
    const legibles = readableField(object, 'dataFields') as readonly { readonly name: string; readonly description?: string }[] | undefined;
    if (legibles === undefined) {
      return seccion('dataFields', null, <p className="ficha-aviso">{P.soloLecturaCampo(object.type, object.id)}</p>);
    }
    const filas = legibles.map(({ name, description }) => (description === undefined ? name : `${name}: ${description}`));
    return filas.length === 0 ? null : lista('dataFields', filas, (linea, i) => <li key={i}><div className="ficha-dato">{linea}</div></li>);
  }

  function estado(a: RiskAssessment): string {
    if (a.state === 'placed') return F.ubicado;
    if (a.state === 'not-assessed') return R.sinEvaluar;
    if (a.state === 'scale-not-in-catalog') return R.escalaAusente;
    return { outside: R.fueraDeEscala, incomplete: R.incompleta, 'no-scale': R.sinEscala, 'no-grid': R.sinNiveles }[a.reason!];
  }

  function evaluacion(inherente: RiskAssessment, residual: RiskAssessment): React.JSX.Element {
    const ambos = [inherente, residual];
    const filas: [string, (a: RiskAssessment) => React.ReactNode][] = [
      ...(ambos.some((a) => a.state !== 'placed') ? [[F.estado, estado] as [string, (a: RiskAssessment) => React.ReactNode]] : []),
      [F.probabilidad, (a) => a.likelihood ?? '—'],
      [F.impacto, (a) => a.impact ?? '—'],
      [F.puntaje, (a) => (a.score === undefined ? '—' : [a.score, a.band ?? ''].join(' ').trim())],
    ];
    return seccion('assessment', null, (
      <table className="ficha-evaluacion">
        <thead><tr><td /><th scope="col">{R.inherente}</th><th scope="col">{R.residual}</th></tr></thead>
        <tbody>
          {filas.map(([rotulo, valor]) => <tr key={rotulo}><th scope="row">{rotulo}</th>{ambos.map((a, i) => <td key={i}>{valor(a)}</td>)}</tr>)}
        </tbody>
      </table>
    ));
  }

  /** The uses in processes, grouped, with at most `cuantas` rows drawn across the groups. */
  function usosEnProcesos(f: Ficha): React.JSX.Element {
    const total = f.processUses.reduce((n, p) => n + p.uses.length, 0);
    let quedan = cuantas('processUses');
    const grupos = f.processUses.flatMap((p) => {
      const usos = p.uses.slice(0, Math.max(quedan, 0));
      quedan -= usos.length;
      return usos.length === 0 ? [] : [{ ...p, usos }];
    });
    return seccion('processUses', total, <>
      <ul className="ficha-grupos">
        {grupos.map((p) => (
          <li key={p.slug}>
            <h4>{p.name || p.slug}</h4>
            <ul className="ficha-filas">
              {p.usos.map((use, i) => {
                const texto = use.processLevel ? R.elProceso : use.elementName || use.element;
                const destino: DestinoFicha = { tipo: 'elemento', slug: p.slug, element: use.element, nombre: texto, delProceso: use.processLevel };
                return par(
                  `${use.element}/${use.relation}`,
                  boton(`uso/${p.slug}/${i}`, use.processLevel ? texto : conId(texto, use.element), C.irA(texto, p.name), () => ir(destino)),
                  <span>{relacion(use.relation)}</span>,
                );
              })}
            </ul>
          </li>
        ))}
      </ul>
      <BotonMas vistos={cuantas('processUses')} total={total} paso={FILAS_POR_TANDA} texto={C.mas} filas=":scope .ficha-filas > li"
        onMas={(n) => setLimites(new Map(limites).set('processUses', n))} />
    </>);
  }

  function contenido(f: Ficha, leido: ProjectDocument): React.JSX.Element {
    const { object } = f;
    const usado = f.processUses.length > 0 || f.objectUses.length > 0 || (f.poolLinks?.length ?? 0) > 0;
    const personasDelRol = f.holders === undefined ? [] : [...f.holders.positions, ...f.holders.persons];
    const procesos = new Map(processesOf(leido).flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const])));
    return (
      <>
        <div className="ficha-identidad">
          <h3 ref={encabezado} tabIndex={-1}>{object.name}</h3>
          <span className="ficha-tipo">{nombreTipo(object.type)}</span>
          {mostrarIds && <span className="registro-id">{object.id}</span>}
          {typeof object.description === 'string' && object.description !== ''
            ? <p className="ficha-descripcion">{object.description}</p>
            : <p className="catalogo-vacio">{F.sinDescripcion}</p>}
        </div>
        {!usado && !(registrado && f.unreadable.length === 0) && <p className="ficha-sin-uso">{f.unreadable.length === 0 ? F.sinUso : F.sinUsoLegible}</p>}
        {datos(object)}
        {lista('references', f.references, referencia)}
        {f.inherent !== undefined && f.residual !== undefined && evaluacion(f.inherent, f.residual)}
        {quality !== undefined && <QualitySection {...quality} subject={{ object: { type: object.type, id: object.id } }} onLeave={cerrar} />}
        {f.holders !== undefined && lista('holders', personasDelRol, (quien) => par(
          `${quien.type}/${quien.id}`,
          enlaceObjeto(`quien/${quien.type}/${quien.id}`, quien, quien.name),
          <span>{nombreTipo(quien.type)}</span>,
        ))}
        {f.poolLinks !== undefined && f.poolLinks.length > 0 && lista('poolLinks', f.poolLinks, (link, i) => {
          const proceso = procesos.get(link.process);
          const nombre = proceso?.name ?? link.process;
          return par(
            `${link.process}/${link.pool}`,
            proceso === undefined || !link.resolved
              ? <span>{link.pool}</span>
              : boton(`pool/${i}`, link.pool, C.irA(link.pool, nombre), () => ir({ tipo: 'elemento', slug: proceso.slug, element: link.pool, nombre: link.pool, delProceso: false })),
            <><span>{nombre}</span>{!link.resolved && <span className="ficha-marca">{F.sinResolver}</span>}</>,
          );
        })}
        {f.processUses.length > 0 && usosEnProcesos(f)}
        {f.objectUses.length > 0 && lista('objectUses', f.objectUses, (use, i) => par(
          `${use.type}/${use.id}/${use.field}`,
          enlaceObjeto(`de/${i}`, use, use.name),
          <span>{[nombreTipo(use.type), campo(use.field), ...(use.labels === undefined ? [] : [use.labels.join('; ')])].join(' · ')}</span>,
        ))}
        {onMapa !== undefined && f.mapUses !== undefined && lista('mapUses', f.mapUses, (use, i) => {
          const nombre = use.nodeName || use.node;
          return par(
            `${use.map}/${use.node}`,
            boton(`mapa/${i}`, `${use.mapName} › ${nombre}`, S.resumenRepositorio.abrirNodo(nombre, use.mapName), () => { dialogo.current?.close(); onMapa(use.map, use.node); }),
            <span>{use.group === undefined ? '' : F.grupo(use.group)}</span>,
          );
        })}
        {f.unreadable.length > 0 && lista('unreadable', f.unreadable, (p) => par(p.slug, <span>{p.name || p.slug}</span>, <span className="ficha-marca">{F.noLegible}</span>))}
      </>
    );
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo ficha ficha-de-objeto"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        {pila.length > 1 && <button type="button" className="boton" onClick={volver}>{F.volver}</button>}
        <h2 ref={titulo} tabIndex={-1} id={`${base}-titulo`}>{F.titulo}</h2>
        <div className="ficha-acciones">
          {type === 'role' && <label className="ficha-casilla">
            <input type="checkbox" checked={personas} onChange={(e) => setPersonas(e.target.checked)} />
            {F.incluirPersonas}
          </label>}
          <button type="button" className="boton" disabled={ficha === null || vieja} onClick={() => { if (ficha !== null) void exportar(ficha); }}>{C.exportarXlsx}</button>
          {onImpacto !== undefined && sinInforme && <button type="button" className="boton" disabled={objeto === undefined} onClick={() => onImpacto(actual.objeto)}>{S.impacto.abrir}</button>}
          <button type="button" className="boton" disabled={objeto === undefined} onClick={() => alCatalogo(actual.objeto)}>{F.editar}</button>
          <button type="button" className="boton" onClick={cerrar}>{C.cerrar}</button>
        </div>
      </header>
      <div className="ficha-cuerpo" key={clave}>
        {aviso !== null && <p className="catalogo-error" role="alert">{aviso}</p>}
        {error !== null && <p className="catalogo-error" role="alert">{error}</p>}
        {error === null && ficha === null && <p className="catalogo-vacio" role="status">{F.pendiente}</p>}
        {error === null && ficha !== null && contenido(ficha, leida!.documento)}
      </div>
    </dialog>
  );
}
