/**
 * The textual view of a process (#826, ADONIS "textual view"): the model read like a document, one
 * block per element in the process document's order, with its type, lane, responsibilities and
 * references by name, links to the next elements and to the called processes. Read-only: nothing
 * is written to the model or the catalog, and there is no export (the Word/HTML document is the
 * printable form, the element table of #824 the spreadsheet one).
 *
 * A modal `<dialog>` opened from the File menu, ⌘K and the Tables view (`App.tsx`), as `RaciView`.
 * Every text and the order are the engine's: `repositoryElementTable` (#821) rows of one process,
 * over the document `leer` gives (the canvas process read live). Lines are built from the rows'
 * arrays, never by splitting the table's `; `-joined cells (a name can hold `; `). Following a call
 * switches the view to the called process in place; "Back" walks the stack of those clicks.
 *
 * Known limits, the engine's: an element the process document has no section for (a transaction,
 * an event sub-process, a link event, a data object or store, a boundary event on a sub-process)
 * has no block, so a `Next` to it is shown but cannot be followed; message flows are not `Next`.
 */
import { parseBpmn, readAnnotations } from '@lila-modeler/engine/bpmn';
import {
  formatVersionOf, processesOf, RACI_KEYS, repositoryElementTable,
  type ElementRefs, type ElementRow, type ProcessDocument, type ProjectDocument, type UnreadableProcess,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStrings } from './i18n';

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas (the one the view opens on). */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** Opens the process `slug` and selects `element`; the view has closed by then. */
  onIr: (destino: { readonly slug: string; readonly element: string }) => void;
  onCerrar: () => void;
}

/** One process as the view reads it. */
interface Proceso {
  readonly slug: string;
  readonly name: string;
  readonly documentation?: string | undefined;
  readonly rows: readonly ElementRow[];
  readonly unreadable?: UnreadableProcess | undefined;
}

/** A step of the call stack: a process and, once left through a call, the call activity left from. */
interface Paso { readonly slug: string; readonly desde?: string }

const REFERENCIAS = ['systemRef', 'documentRef', 'riskRef', 'controlRef', 'kpiRef', 'input', 'output'] as const;

/** The process's own `bpmn:documentation`, as the process document reads it (`notesOf(ir.id)`). */
async function documentacion(proceso: ProcessDocument): Promise<string | undefined> {
  const xml = proceso.model.xml;
  const { ir } = await parseBpmn(xml, { scenarios: Object.values(proceso.scenarios) });
  const id = Object.hasOwn(ir.source.originalIds, ir.id) ? ir.source.originalIds[ir.id]! : ir.id;
  const notas = await readAnnotations(xml);
  return Object.hasOwn(notas, id) ? notas[id]!.documentation : undefined;
}

async function leerProceso(documento: ProjectDocument, slug: string): Promise<Proceso> {
  const proceso = processesOf(documento).find((p) => p.slug === slug);
  const tabla = await repositoryElementTable(documento, { processes: [slug] });
  const unreadable = tabla.unreadable[0];
  const documentation = proceso === undefined || unreadable !== undefined
    ? undefined
    : await documentacion(proceso).catch(() => undefined);
  return { slug, name: proceso?.name ?? slug, documentation, rows: tabla.rows, unreadable };
}

/** The DOM id of an element's block: never the raw BPMN id (#762: `__proto__`, `constructor`…). */
const idBloque = (base: string, element: string): string => `${base}-${encodeURIComponent(element)}`;

export function TextualView({ leer, onIr, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const X = S.texto;
  const dialogo = useRef<HTMLDialogElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [documento, setDocumento] = useState<ProjectDocument | null>(null);
  const [pila, setPila] = useState<readonly Paso[]>([]);
  const [leidos, setLeidos] = useState<ReadonlyMap<string, Proceso>>(new Map());
  const [detalles, setDetalles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What gets the focus once the process on top is drawn: an element's block, or the title. */
  const enfocar = useRef<string | null>(null);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    titulo.current?.focus();
    let vigente = true;
    leer().then((l) => {
      if (!vigente) return;
      setDocumento(l.documento);
      setPila([{ slug: l.enLienzo }]);
    }, (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vigente = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The process on top: read the first time it is shown, then kept for this opening.
  const arriba = pila.at(-1);
  const actual = arriba === undefined ? undefined : leidos.get(arriba.slug);
  useEffect(() => {
    if (documento === null || arriba === undefined || leidos.has(arriba.slug)) return undefined;
    let vigente = true;
    leerProceso(documento, arriba.slug).then(
      (p) => { if (vigente) setLeidos((m) => new Map(m).set(p.slug, p)); },
      (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { vigente = false; };
  }, [documento, arriba, leidos]);

  useLayoutEffect(() => {
    if (actual === undefined || enfocar.current === null) return;
    const destino = enfocar.current === '' ? titulo.current : document.getElementById(idBloque(base, enfocar.current));
    enfocar.current = null;
    destino?.focus();
  }, [actual, base]);

  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }
  function llamar(desde: string, slug: string): void {
    enfocar.current = '';
    setPila((p) => [...p.slice(0, -1), { ...p.at(-1)!, desde }, { slug }]);
  }
  function volver(): void {
    const anterior = pila.at(-2);
    if (anterior === undefined) return;
    enfocar.current = anterior.desde ?? '';
    setPila((p) => p.slice(0, -1));
  }
  function aBloque(element: string): void {
    const bloque = document.getElementById(idBloque(base, element));
    bloque?.focus();
    bloque?.scrollIntoView?.({ block: 'nearest' });
  }

  const conCatalogo = documento !== null && formatVersionOf(documento) === 3;
  /** The names of a reference, comma-separated; a name the catalog lacks (`[id]`) marked as in the tables. */
  const nombres = (refs: ElementRefs): ReactNode => refs.names.map((name, i) => {
    const id = refs.ids[i] ?? '';
    const falta = conCatalogo && name === `[${id}]`;
    return (
      <span key={i}>
        {i > 0 && ', '}
        {falta ? <span className="no-en-catalogo" title={S.catalogo.noEnCatalogo(id)}>{name}</span> : name}
      </span>
    );
  });
  const tipo = (type: string): string => {
    const clave = `bpmn:${type.charAt(0).toUpperCase()}${type.slice(1)}`;
    return Object.hasOwn(S.propiedades.tipos, clave) ? S.propiedades.tipos[clave]! : type;
  };
  const conBloque = new Set(actual?.rows.map((r) => r.id));
  const anterior = pila.at(-2);
  const nombreAnterior = anterior === undefined ? '' : (leidos.get(anterior.slug)?.name ?? anterior.slug);

  function bloque(row: ElementRow): React.JSX.Element {
    const raci = RACI_KEYS.filter((k) => row[k].ids.length > 0);
    const contexto = [tipo(row.type), row.lane, row.subprocess !== undefined ? X.enSubproceso(row.subprocess) : undefined,
      row.attachedTo !== undefined ? X.adjuntoA(row.attachedTo) : undefined].filter((t) => t !== undefined && t !== '');
    const calls = row.calls;
    return (
      <article key={row.id} id={idBloque(base, row.id)} tabIndex={-1} className="texto-bloque" aria-labelledby={`${idBloque(base, row.id)}-h`}>
        <h3 id={`${idBloque(base, row.id)}-h`}>
          <button type="button" className="catalogo-uso" title={X.irA(row.name)} onClick={() => { cerrar(); onIr({ slug: actual!.slug, element: row.id }); }}>{row.name}</button>
        </h3>
        <ul className="texto-propiedades">
          <li className="texto-tipo">{contexto.join(' · ')}</li>
          {raci.length > 0 && <li>{raci.map((k, i) => <span key={k}>{i > 0 && '; '}{X.raci[k]}: {nombres(row[k])}</span>)}</li>}
          {REFERENCIAS.filter((k) => row[k].ids.length > 0).map((k) => (
            <li key={k}>{S.tablas.encabezados[`${k}.name`]}: {nombres(row[k])}</li>
          ))}
          {calls !== null && <li>{X.llama}: {'slug' in calls
            ? <button type="button" className="texto-enlace" onClick={() => llamar(row.id, calls.slug)}>{calls.name}</button>
            : <button type="button" className="texto-enlace" disabled title={X.llamadaSinDestino}>{calls.calledElement === '' ? X.sinDestino : `[${calls.calledElement}]`}</button>}
          </li>}
          {row.next.length > 0 && <li>{X.siguiente}: {row.next.map((n, i) => (
            <span key={i}>
              {i > 0 && '; '}
              <button type="button" className="texto-enlace" disabled={!conBloque.has(n.target)} title={conBloque.has(n.target) ? undefined : X.sinBloque}
                onClick={() => aBloque(n.target)}>{n.flow === null ? '' : `${n.flow} → `}{n.targetName}{n.isDefault ? ` ${X.porDefecto}` : ''}</button>
            </span>
          ))}</li>}
          {detalles && row.documentation !== undefined && <li className="texto-documentacion">{S.tablas.encabezados.documentation}: <span>{row.documentation}</span></li>}
          {detalles && row.attributes.map((a, i) => <li key={`a${i}`}>{a.name}: {a.value}</li>)}
        </ul>
      </article>
    );
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo texto"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`} ref={titulo} tabIndex={-1}>{actual?.name ?? X.titulo}</h2>
        {anterior !== undefined && <button type="button" className="boton" onClick={volver}>{X.volver(nombreAnterior)}</button>}
        <label className="texto-detalles"><input type="checkbox" checked={detalles} onChange={(e) => setDetalles(e.target.checked)} />{X.detalles}</label>
        <button type="button" className="boton" onClick={cerrar}>{X.cerrar}</button>
      </header>
      <div className="raci-cuerpo texto-cuerpo">
        {error !== null && <p className="catalogo-error" role="alert">{X.error(error)}</p>}
        {error === null && actual === undefined && <p className="catalogo-vacio" role="status">{X.pendiente}</p>}
        {actual?.documentation !== undefined && <p className="texto-documentacion">{actual.documentation}</p>}
        {actual?.unreadable !== undefined && <p className="catalogo-error" role="status">{S.raci.ilegible(actual.unreadable.name, actual.unreadable.message)}</p>}
        {actual !== undefined && actual.unreadable === undefined && actual.rows.length === 0 && <p className="catalogo-vacio">{X.vacio}</p>}
        {actual !== undefined && actual.rows.map(bloque)}
      </div>
    </dialog>
  );
}
