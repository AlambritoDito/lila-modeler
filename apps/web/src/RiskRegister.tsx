/**
 * The risk register (#782, RM-03 § 5.2, § 6.3–6.5, § 10): every risk of the repository with its
 * owner, controls, assessment and uses, or the risks and controls of the process on the canvas.
 * Read-only. A modal `<dialog>` as `RaciView`: Esc closes and the focus goes back.
 *
 * Nothing is computed here: states, scores and bands are `riskAssessment`'s, and where a risk is
 * used is `processRegister` of each process over the document `leer` gives (the canvas process read
 * live, the others as stored), asked once per opening. The exports are the engine's
 * `riskRegisterWorkbook` and the § 10 `risk` sheet as CSV.
 */
import { annotatableElements } from '@lila-modeler/engine/bpmn';
import {
  catalogTable, catalogTableCsv, formatVersionOf, processesOf, processRegister, referencesOf, riskAssessment, riskRegisterWorkbook, usageIndex,
  type CatalogObject, type ProcessRegister, type ProjectDocument, type RiskAssessment, type RiskBasis,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from './i18n';

/** Rows and uses drawn at a time (a cell starts with fewer uses): a repository holds thousands of both. */
export const FILAS_POR_TANDA = 200;
export const USOS_VISIBLES = 20;
export const USOS_POR_TANDA = 200;

type Ref = ProcessRegister['processLevel']['risks'][number];
interface Proceso {
  readonly slug: string;
  readonly name: string;
  /** `bpmn:process` and its pools together; `piscina` is where an id is held when only a pool holds it. */
  readonly delProceso: { readonly risks: readonly Ref[]; readonly controls: readonly Ref[]; readonly piscina: ReadonlyMap<string, string> };
  readonly elementos: ProcessRegister['elements'];
}
interface Leido {
  readonly documento: ProjectDocument;
  readonly enLienzo: string;
  readonly procesos: readonly Proceso[];
  readonly ilegibles: readonly { readonly slug: string; readonly name: string; readonly message: string }[];
}
interface Uso { readonly slug: string; readonly element: string; readonly delProceso: boolean; readonly proceso: string; readonly nombre: string }

const collator = new Intl.Collator('en', { sensitivity: 'base' });
/** The engine's order of its lists: name (`en` collation), then id. */
const porNombre = (a: { name?: string; id: string }, b: { name?: string; id: string }): number =>
  collator.compare(a.name ?? a.id, b.name ?? b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The first line of an error, cut short: a parser says where it failed on three more. */
export const unaLinea = (e: unknown): string => {
  const linea = (e instanceof Error ? e.message : String(e)).split('\n', 1)[0]!;
  return linea.length > 120 ? `${linea.slice(0, 119)}…` : linea;
};

/** Draws more rows or uses, and moves the focus to the first new one: the button that had it may be gone. */
export function dibujarMas(dibujar: () => void, contenedor: Element, nuevos: string, antes: number): void {
  flushSync(dibujar);
  // A row may have nothing to press; the focus never falls out of the dialog.
  const filas = [...contenedor.querySelectorAll(nuevos)];
  const fila = filas.slice(antes).find((f) => f.querySelector('button') !== null) ?? filas.reverse().find((f) => f.querySelector('button') !== null);
  (fila?.querySelector('button') ?? contenedor.closest('dialog')?.querySelector<HTMLElement>('h2[tabindex], select, button'))?.focus();
}

async function leerProceso(documento: ProjectDocument, p: ReturnType<typeof processesOf>[number]): Promise<Proceso> {
  const solo: ProjectDocument = {
    version: 1, id: documento.id, name: documento.name, model: p.model, scenarios: {}, scenarioRevisions: {}, runs: [],
    process: { slug: p.slug, name: p.name, ...(p.id !== undefined ? { id: p.id } : {}) },
  };
  // One process and no catalog for the index: every reference is then listed by itself, which is all the register reads.
  const registro = await processRegister({ ...solo, catalog: documento.catalog ?? [] }, await usageIndex(solo), p.id ?? p.slug);
  // The panel and the agent tools hold a pooled process's own references on its pool (#798).
  const piscinas = new Set(registro.elements.length === 0 ? [] : Object.entries(await annotatableElements(p.model.xml))
    .flatMap(([id, e]) => (e.type === 'bpmn:Participant' && e.processRef !== undefined ? [id] : [])));
  // A row added in the panel and not filled in yet holds an empty id: nothing to show.
  const conId = (refs: readonly Ref[]): Ref[] => refs.filter((r) => r.id !== '');
  const elementos = registro.elements.map((e) => ({ ...e, risks: conId(e.risks), controls: conId(e.controls) })).filter((e) => e.risks.length + e.controls.length > 0);
  const risks = new Map(conId(registro.processLevel.risks).map((r) => [r.id, r]));
  const controls = new Map(conId(registro.processLevel.controls).map((r) => [r.id, r]));
  const piscina = new Map<string, string>();
  for (const e of elementos) {
    if (!piscinas.has(e.element)) continue;
    for (const r of e.risks) if (!risks.has(r.id)) { risks.set(r.id, r); piscina.set(r.id, e.element); }
    for (const r of e.controls) controls.set(r.id, r);
  }
  return {
    slug: p.slug,
    name: p.name,
    delProceso: { risks: [...risks.values()].sort(porNombre), controls: [...controls.values()].sort(porNombre), piscina },
    elementos: elementos.filter((e) => !piscinas.has(e.element)),
  };
}

/** Yields to the page with a message, not a timer: timers are throttled to one a second or less in a hidden tab. */
export function ceder(): Promise<void> {
  return new Promise<void>((r) => {
    const canal = new MessageChannel();
    canal.port1.onmessage = () => { canal.port1.close(); r(); };
    canal.port2.postMessage(null);
  });
}

async function leerRegistro(documento: ProjectDocument, vigente: () => boolean): Promise<Pick<Leido, 'procesos' | 'ilegibles'>> {
  const procesos: Proceso[] = [];
  const ilegibles: Leido['ilegibles'][number][] = [];
  let pausa = performance.now();
  for (const p of processesOf(documento)) {
    if (!vigente()) break;
    try {
      procesos.push(await leerProceso(documento, p));
    } catch (e) {
      ilegibles.push({ slug: p.slug, name: p.name, message: unaLinea(e) });
    }
    // The parser resolves within microtasks: without a real pause the page would freeze until the last process.
    if (performance.now() - pausa > 50) {
      await ceder();
      pausa = performance.now();
    }
  }
  return { procesos, ilegibles };
}

/** Where each risk is used, in process order: the process itself first, then its elements in model order. */
function usosPorRiesgo(procesos: readonly Proceso[]): ReadonlyMap<string, readonly Uso[]> {
  const usos = new Map<string, Uso[]>();
  const anadir = (id: string, uso: Uso): void => {
    const lista = usos.get(id);
    if (lista === undefined) usos.set(id, [uso]);
    else lista.push(uso);
  };
  for (const p of procesos) {
    for (const r of p.delProceso.risks) {
      const element = p.delProceso.piscina.get(r.id);
      anadir(r.id, { slug: p.slug, proceso: p.name, element: element ?? '', nombre: '', delProceso: element === undefined });
    }
    for (const e of p.elementos) for (const r of e.risks) anadir(r.id, { slug: p.slug, proceso: p.name, element: e.element, nombre: e.name || e.element, delProceso: false });
  }
  return usos;
}

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** Settings → Advanced: risks and elements show their id too. */
  mostrarIds: boolean;
  /** Saves an export: the CSV text or the XLSX bytes. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void;
  /** Opens the process and selects `element` (`nombre` says which in a message), or nothing for a use by the process itself; the dialog has closed. */
  onIr: (destino: { readonly slug: string; readonly element: string; readonly nombre: string }, delProceso: boolean) => void;
  /** Opens the catalog panel on the risk; the dialog has closed. */
  onAbrirRiesgo: (id: string) => void;
  onCerrar: () => void;
}

export function RiskRegister({ leer, mostrarIds, onExportar, onIr, onAbrirRiesgo, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const R = S.registroRiesgos;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLInputElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [soloProceso, setSoloProceso] = useState(false);
  const [leido, setLeido] = useState<Leido | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [limite, setLimite] = useState(FILAS_POR_TANDA);
  /** By risk id, the uses drawn in its cell once more were asked for. */
  const [abiertos, setAbiertos] = useState<ReadonlyMap<string, number>>(new Map());

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
    let vigente = true;
    void (async () => {
      try {
        const { documento, enLienzo } = await leer();
        const registro = await leerRegistro(documento, () => vigente);
        if (vigente) setLeido({ documento, enLienzo, ...registro });
      } catch (e) {
        if (vigente) setError(unaLinea(e));
      }
    })();
    return () => { vigente = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const datos = useMemo(() => {
    if (leido === null) return null;
    const catalog = leido.documento.catalog ?? [];
    const riesgos: CatalogObject[] = [];
    const nombres = { role: new Map<string, string>(), control: new Map<string, string>() };
    const escalas = new Map<unknown, CatalogObject>();
    for (const o of catalog) {
      if (o.type === 'risk') riesgos.push(o);
      else if (o.type === 'risk-scale') escalas.set(o.id, o);
      else if (o.type === 'role' || o.type === 'control') nombres[o.type].set(o.id, o.name);
    }
    return { catalog, riesgos: riesgos.sort(porNombre), nombres, escalas, usos: usosPorRiesgo(leido.procesos) };
  }, [leido]);

  /** Closes and puts the focus back where it was; a File menu entry is hidden by now, so its menu button takes it. */
  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }

  async function exportar(tipo: 'csv' | 'xlsx'): Promise<void> {
    if (leido === null) return;
    setAviso(null);
    try {
      const hecho = tipo === 'csv' ? catalogTableCsv(catalogTable(leido.documento, 'risk')) : await riskRegisterWorkbook(leido.documento, locale);
      onExportar(tipo, 'text' in hecho ? hecho.text : hecho.bytes);
      const perdidas = hecho.report.lossy.length + hecho.report.tooLong.length;
      if (perdidas > 0) setAviso(R.incompleto(perdidas));
    } catch (e) {
      setAviso(R.errorExportar(unaLinea(e)));
    }
  }

  // A repository without a catalog (version 1 or 2) has typed ids: nothing to be missing from.
  const conCatalogo = leido !== null && formatVersionOf(leido.documento) === 3;
  const faltante = (id: string): string => (conCatalogo ? S.catalogo.noEnCatalogo(id) : id);
  const marca = (falta: boolean): string | undefined => (falta && conCatalogo ? 'no-resuelto' : undefined);
  const conId = (nombre: string, id: string): React.JSX.Element => <>{nombre}{mostrarIds && nombre !== id && <span className="registro-id">{id}</span>}</>;

  function ir(destino: { slug: string; element: string; nombre: string }, delProceso: boolean): void {
    cerrar();
    onIr(destino, delProceso);
  }

  /** A risk of the list: the way to its object in the catalog panel, when there is one. */
  function riesgo(id: string, name: string | undefined): React.JSX.Element {
    if (name === undefined) return <span className={marca(true)}>{faltante(id)}</span>;
    return <button type="button" className="catalogo-uso" title={R.abrirRiesgo(name)} onClick={() => { cerrar(); onAbrirRiesgo(id); }}>{conId(name, id)}</button>;
  }

  function evaluacion(risk: CatalogObject, basis: RiskBasis): React.JSX.Element {
    const at: RiskAssessment = riskAssessment(datos!.catalog, risk.id, basis);
    if (at.state === 'not-assessed') return <td className="registro-sin">{R.sinEvaluar}</td>;
    const numeros = at.likelihood === undefined && at.impact === undefined ? '' : ` (${at.likelihood ?? '—'}, ${at.impact ?? '—'})`;
    if (at.state !== 'placed') {
      const texto = at.state === 'scale-not-in-catalog' ? R.escalaAusente + numeros
        : at.reason === 'incomplete' ? R.incompleta
          : (at.reason === 'outside' ? R.fueraDeEscala : at.reason === 'no-scale' ? R.sinEscala : R.sinNiveles) + numeros;
      return <td className="registro-aviso">{texto}</td>;
    }
    const escala = datos!.escalas.get(risk.scaleRef)!;
    return (
      <td className="registro-puesto">
        <span>{at.band == null ? at.score : `${at.score} · ${at.band}`}</span>
        <span className="registro-niveles">{`${(escala['likelihoodLevels'] as string[])[at.likelihood! - 1]} × ${(escala['impactLevels'] as string[])[at.impact! - 1]}`}</span>
      </td>
    );
  }

  function usadoEn(id: string): React.JSX.Element {
    const usos = datos!.usos.get(id) ?? [];
    if (usos.length === 0) return <td className="registro-sin">{R.sinUso}</td>;
    // A process with several uses of the risk names the element on each, to tell them apart.
    const veces = new Map<string, number>();
    for (const u of usos) veces.set(u.slug, (veces.get(u.slug) ?? 0) + 1);
    const visibles = abiertos.get(id) ?? USOS_VISIBLES;
    return (
      <td>
        <ul className="registro-lista">
          {usos.slice(0, visibles).map((u) => {
            const elProceso = u.nombre === '';
            const texto = elProceso ? R.usoProceso(u.proceso) : veces.get(u.slug)! > 1 ? `${u.proceso} — ${u.nombre}` : u.proceso;
            return (
              <li key={`${u.slug}/${u.element}`}>
                <button type="button" className="catalogo-uso" title={R.irA(elProceso ? R.elProceso : u.nombre, u.proceso)}
                  onClick={() => ir({ slug: u.slug, element: u.element, nombre: u.nombre || u.element }, u.delProceso)}>{texto}</button>
              </li>
            );
          })}
        </ul>
        {usos.length > visibles && <button type="button" className="boton" onClick={(e) => dibujarMas(() => setAbiertos(new Map(abiertos).set(id, visibles + USOS_POR_TANDA)), e.currentTarget.parentElement!, 'li', visibles)}>{R.masUsos(visibles, usos.length)}</button>}
      </td>
    );
  }

  function filaRiesgo(risk: CatalogObject): React.JSX.Element {
    const refs = referencesOf(risk);
    const dueno = refs.find((r) => r.field === 'ownerRef')?.id;
    const controles = refs.filter((r) => r.field === 'controlRefs');
    return (
      <tr key={risk.id}>
        <th scope="row">{riesgo(risk.id, risk.name)}</th>
        <td className={marca(dueno !== undefined && !datos!.nombres.role.has(dueno))}>{dueno === undefined ? '—' : datos!.nombres.role.get(dueno) ?? faltante(dueno)}</td>
        <td>
          {controles.length === 0 ? '—' : <ul className="registro-lista">
            {controles.map(({ id }) => <li key={id} className={marca(!datos!.nombres.control.has(id))}>{datos!.nombres.control.get(id) ?? faltante(id)}</li>)}
          </ul>}
        </td>
        {evaluacion(risk, 'inherent')}
        {evaluacion(risk, 'residual')}
        <td className="registro-fecha">{typeof risk['assessedOn'] === 'string' ? risk['assessedOn'] : R.sinFecha}</td>
        {usadoEn(risk.id)}
      </tr>
    );
  }

  const lienzo = leido?.procesos.find((p) => p.slug === leido.enLienzo);
  const delProceso = lienzo !== undefined && lienzo.delProceso.risks.length + lienzo.delProceso.controls.length > 0;
  const total = soloProceso ? (lienzo?.elementos.length ?? 0) + (delProceso ? 1 : 0) : datos?.riesgos.length ?? 0;
  // «This process» reads one process: only its own failure is said there.
  const ilegibles = leido?.ilegibles.filter((p) => !soloProceso || p.slug === leido.enLienzo) ?? [];
  const elegirAlcance = (proceso: boolean): void => { setSoloProceso(proceso); setLimite(FILAS_POR_TANDA); };

  function filaProceso(element: string | null, nombre: string, risks: readonly Ref[], controls: readonly Ref[]): React.JSX.Element {
    return (
      <tr key={element ?? ''}>
        <th scope="row">
          <button type="button" className="catalogo-uso" title={R.irA(nombre, lienzo!.name)}
            onClick={() => ir({ slug: lienzo!.slug, element: element ?? '', nombre }, element === null)}>{element === null ? nombre : conId(nombre, element)}</button>
        </th>
        <td>{risks.length === 0 ? '—' : <ul className="registro-lista">{risks.map((r) => <li key={r.id}>{riesgo(r.id, r.name)}</li>)}</ul>}</td>
        <td>{controls.length === 0 ? '—' : <ul className="registro-lista">{controls.map((c) => <li key={c.id} className={marca(!c.resolved)}>{c.name ?? faltante(c.id)}</li>)}</ul>}</td>
      </tr>
    );
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo registro-riesgos"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{R.titulo}</h2>
        <fieldset className="registro-alcance">
          <legend>{R.alcance}</legend>
          <label><input ref={primero} type="radio" name={`${base}-alcance`} checked={!soloProceso} onChange={() => elegirAlcance(false)} />{R.todos}</label>
          <label><input type="radio" name={`${base}-alcance`} checked={soloProceso} onChange={() => elegirAlcance(true)} />{R.esteProceso}</label>
        </fieldset>
        <button type="button" className="boton" disabled={leido === null} onClick={() => void exportar('csv')}>{R.exportarCsv}</button>
        <button type="button" className="boton" disabled={leido === null} onClick={() => void exportar('xlsx')}>{R.exportarXlsx}</button>
        <button type="button" className="boton" onClick={cerrar}>{R.cerrar}</button>
      </header>
      <div className="registro-cuerpo">
        {aviso !== null && <p className="catalogo-error" role="alert">{aviso}</p>}
        {error !== null && <p className="catalogo-error" role="alert">{R.error(error)}</p>}
        {error === null && leido === null && <p className="catalogo-vacio" role="status">{R.pendiente}</p>}
        {ilegibles.map((p) => <p key={p.slug} className="catalogo-error" role="status">{R.ilegible(p.name, p.message)}</p>)}
        {datos !== null && !soloProceso && total === 0 && <p className="catalogo-vacio">{R.vacio}</p>}
        {lienzo !== undefined && soloProceso && total === 0 && <p className="catalogo-vacio">{R.vacioProceso}</p>}
        {datos !== null && !soloProceso && total > 0 && <table className="registro-tabla">
          <caption>{R.todos}</caption>
          <thead>
            <tr>{[R.riesgo, R.responsable, R.controles, R.inherente, R.residual, R.evaluado, R.usadoEn].map((c) => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>{datos.riesgos.slice(0, limite).map(filaRiesgo)}</tbody>
        </table>}
        {lienzo !== undefined && soloProceso && total > 0 && <table className="registro-tabla">
          <caption>{lienzo.name}</caption>
          <thead>
            <tr>{[R.elemento, R.riesgos, R.controles].map((c) => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>
            {delProceso && filaProceso(null, R.elProceso, lienzo.delProceso.risks, lienzo.delProceso.controls)}
            {lienzo.elementos.slice(0, limite).map((e) => filaProceso(e.element, e.name || e.element, e.risks, e.controls))}
          </tbody>
        </table>}
        {total > limite && <button type="button" className="boton registro-mas" onClick={(e) => {
          const cuerpo = e.currentTarget.parentElement!;
          dibujarMas(() => setLimite(limite + FILAS_POR_TANDA), cuerpo, 'tbody tr', cuerpo.querySelectorAll('tbody tr').length);
        }}>{R.mas(limite, total)}</button>}
      </div>
    </dialog>
  );
}
