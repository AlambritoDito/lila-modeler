/**
 * «Simulation resource pools» of a role's details (#792, RM-03 § 7): one row per stored
 * `poolLinks` pair, with what `rolePools` gives for it per scenario. A link is stored on the role
 * and only there: nothing here reads or writes a scenario beyond showing it.
 */
import {
  hasMalformedPoolLinks,
  poolLinksOf,
  processesOf,
  processResourcePools,
  rolePools,
  type CatalogObject,
  type PoolLink,
  type PoolResource,
  type ProjectDocument,
} from '@lila-modeler/engine/project';
import { useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { useStrings } from './i18n';

/**
 * How much of a role's links is drawn: a file may hold thousands of each. What is left out is said
 * to be left out; a change writes the whole stored list all the same.
 */
export const FILAS_VISIBLES = 100;
export const POOLS_VISIBLES = 200;
export const ESCENARIOS_VISIBLES = 10;

const etiqueta = (pool: string, name: string | undefined): string => (name === undefined ? pool : `${name} (${pool})`);

interface Props {
  /** The repository with each process's id, name and scenarios as they are now; one object per change. */
  documento: ProjectDocument;
  role: CatalogObject;
  onCambiar: (links: readonly PoolLink[] | null) => Promise<unknown>;
}

/** The pools a process offers; `incompleta` when not all of them are listed. */
interface Oferta {
  readonly pools: ReadonlyMap<string, string | undefined>;
  readonly visibles: readonly (readonly [string, string | undefined])[];
  readonly incompleta: boolean;
}
const SIN_OFERTA: Oferta = { pools: new Map(), visibles: [], incompleta: false };

export function EnlacesPool({ documento, role, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel.pools;
  const base = useId();
  const anadir = useRef<HTMLButtonElement>(null);
  /** «Replace» was pressed: its button goes, and «Add link», which appears, takes the focus. */
  const reemplazado = useRef(false);
  const links = poolLinksOf(role);
  /** The row «Add link» appended; it is written on its first complete choice. */
  const [borrador, setBorrador] = useState<PoolLink | null>(null);
  const pendiente = borrador !== null && !links.some((l) => l.process === borrador.process && l.pool === borrador.pool) ? borrador : null;

  const { procesos, escenarios } = useMemo(() => {
    const lista = processesOf(documento).filter((p) => p.id !== undefined);
    return {
      procesos: lista.map((p) => ({ id: p.id!, name: p.name })),
      escenarios: new Map(lista.map((p) => [p.id!, p.scenarios] as const)),
    };
  }, [documento]);
  const enlaces = useMemo(() => rolePools(documento, role.id), [documento, role.id]);
  /** What each process offers, asked once per document: the union of the pools of its scenarios. */
  const ofertas = useMemo(() => new Map<string, Oferta>(), [documento]);
  const oferta = (processId: string): Oferta => {
    let hecha = ofertas.get(processId);
    if (hecha === undefined) {
      const union = new Map<string, string | undefined>();
      let incompleta = false;
      for (const { pools, truncated } of processResourcePools(documento, processId)) {
        if (truncated === true) incompleta = true;
        for (const { pool, name } of pools) if (!union.has(pool)) union.set(pool, name);
      }
      ofertas.set(processId, (hecha = { pools: union, visibles: [...union].slice(0, POOLS_VISIBLES), incompleta: incompleta || union.size > POOLS_VISIBLES }));
    }
    return hecha;
  };

  const nombreEscenario = (processId: string, archivo: string): string => {
    const nombre = escenarios.get(processId)?.[archivo]?.['name'];
    return typeof nombre === 'string' && nombre !== '' ? nombre : archivo;
  };
  const textoRecurso = (recurso: PoolResource | undefined): string => (recurso === undefined
    ? P.sinRecurso
    : P.recurso(typeof recurso.capacity === 'number' ? P.capacidad(recurso.capacity) : P.porTurnos, recurso.costPerHour));

  const escribir = (lista: readonly PoolLink[]): Promise<unknown> => onCambiar(lista.length > 0 ? lista : null);

  /** `i === links.length` is the pending row. A pair not touched is passed back as stored. */
  function elegir(i: number, link: PoolLink): void {
    if (i < links.length) void escribir(links.map((l, j) => (j === i ? link : l)));
    else if (link.pool === '') setBorrador(link);
    else {
      setBorrador(link);
      // Refused (another pair already there): the row stays, without its pool.
      void escribir([...links, link]).then((hecho) => setBorrador(hecho === null ? { ...link, pool: '' } : null));
    }
  }

  function quitar(i: number): void {
    if (i < links.length) void escribir(links.filter((_, j) => j !== i));
    // At once, and with any removal: «Add link» is disabled while a new row is there, so it could not
    // take the focus, which would stay on the «×» of another link.
    flushSync(() => setBorrador(null));
    anadir.current?.focus();
  }

  /** The pairs the role has, to disable them in the pickers. */
  const tiene = new Set(links.map((l) => JSON.stringify([l.process, l.pool])));
  // With the index each row has in `links`; the pending row is the one after the last.
  const filas = links.slice(0, FILAS_VISIBLES).map((link, i) => [link, i] as const);
  if (pendiente !== null) filas.push([pendiente, links.length]);
  return (
    <div className="campo catalogo-pools" role="group" aria-labelledby={`${base}-titulo`}>
      <span id={`${base}-titulo`}>{P.titulo}</span>
      {hasMalformedPoolLinks(role) ? (
        <>
          <small className="catalogo-aviso">{P.malformado}</small>
          <button type="button" className="boton" onClick={() => { reemplazado.current = true; void onCambiar(null); }}>{P.reemplazar}</button>
        </>
      ) : (
        <>
          {filas.map(([link, i]) => {
            const guardado = i < links.length;
            const conocido = procesos.some((p) => p.id === link.process);
            const { pools, visibles, incompleta } = conocido ? oferta(link.process) : SIN_OFERTA;
            const resuelto = guardado ? enlaces[i] : undefined;
            // `truncated`: not evaluated, which says nothing about whether the pool exists.
            const marca = resuelto === undefined || resuelto.truncated === true || resuelto.scenarios.some((s) => s.resource !== undefined)
              ? null
              : conocido ? P.sinPool(link.process, link.pool) : P.sinProceso(link.pool, link.process);
            const nota = `${base}-nota-${i}`;
            return (
              <div className="catalogo-pool" key={i}>
                <div className="catalogo-atributo">
                  <select
                    // A row just added takes the focus: «Add link» disables itself.
                    autoFocus={!guardado}
                    aria-label={P.proceso(i + 1)}
                    aria-describedby={marca !== null ? nota : undefined}
                    value={link.process}
                    onChange={(e) => elegir(i, { process: e.target.value, pool: guardado ? link.pool : '' })}
                  >
                    {link.process === '' && <option value="">{P.elegirProceso}</option>}
                    {link.process !== '' && !conocido && <option value={link.process}>{link.process}</option>}
                    {procesos.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <select
                    aria-label={P.pool(i + 1)}
                    aria-describedby={marca !== null ? nota : undefined}
                    value={link.pool}
                    onChange={(e) => elegir(i, { process: link.process, pool: e.target.value })}
                  >
                    {link.pool === '' && <option value="">{P.elegirPool}</option>}
                    {link.pool !== '' && !visibles.some(([pool]) => pool === link.pool) && (
                      <option value={link.pool}>{etiqueta(link.pool, pools.get(link.pool))}</option>
                    )}
                    {visibles.map(([pool, name]) => (
                      // A pair the role already has cannot be picked twice.
                      <option key={pool} value={pool} disabled={pool !== link.pool && tiene.has(JSON.stringify([link.process, pool]))}>
                        {etiqueta(pool, name)}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="boton" aria-label={P.quitar(i + 1)} title={P.quitar(i + 1)} onClick={() => quitar(i)}>
                    <span aria-hidden="true">×</span>
                  </button>
                </div>
                {marca !== null && <small className="catalogo-aviso" id={nota}>{marca}</small>}
                {incompleta && <small className="catalogo-nota">{P.poolsIncompletos}</small>}
                {resuelto?.truncated === true && <small className="catalogo-nota">{P.noEvaluado}</small>}
                {marca === null && resuelto !== undefined && resuelto.scenarios.length > 0 && (
                  <ul className="catalogo-pool-escenarios">
                    {resuelto.scenarios.slice(0, ESCENARIOS_VISIBLES).map(({ scenario, resource }) => (
                      <li key={scenario}>{nombreEscenario(link.process, scenario)}: {textoRecurso(resource)}</li>
                    ))}
                    {resuelto.scenarios.length > ESCENARIOS_VISIBLES && <li>{P.masEscenarios(resuelto.scenarios.length - ESCENARIOS_VISIBLES)}</li>}
                  </ul>
                )}
              </div>
            );
          })}
          {links.length > FILAS_VISIBLES && <small className="catalogo-nota">{P.masVinculos(links.length - FILAS_VISIBLES)}</small>}
          <button
            ref={anadir}
            autoFocus={reemplazado.current}
            type="button"
            className="boton"
            disabled={pendiente !== null || procesos.length === 0}
            onClick={() => setBorrador({ process: '', pool: '' })}
          >
            {P.anadir}
          </button>
        </>
      )}
    </div>
  );
}
