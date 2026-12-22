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

import { useStrings } from './i18n';

interface Props {
  /** The repository with each process's id, name and scenarios as they are now; one object per change. */
  documento: ProjectDocument;
  role: CatalogObject;
  onCambiar: (links: readonly PoolLink[] | null) => Promise<unknown>;
}

export function EnlacesPool({ documento, role, onCambiar }: Props): React.JSX.Element {
  const S = useStrings();
  const P = S.catalogo.panel.pools;
  const base = useId();
  const anadir = useRef<HTMLButtonElement>(null);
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
  const ofertas = useMemo(() => new Map<string, ReadonlyMap<string, string | undefined>>(), [documento]);
  const oferta = (processId: string): ReadonlyMap<string, string | undefined> => {
    let pools = ofertas.get(processId);
    if (pools === undefined) {
      const union = new Map<string, string | undefined>();
      for (const { pools: deEscenario } of processResourcePools(documento, processId)) {
        for (const { pool, name } of deEscenario) if (!union.has(pool)) union.set(pool, name);
      }
      ofertas.set(processId, (pools = union));
    }
    return pools;
  };

  const nombreEscenario = (processId: string, archivo: string): string => {
    const nombre = escenarios.get(processId)?.[archivo]?.['name'];
    return typeof nombre === 'string' && nombre !== '' ? nombre : archivo;
  };
  const textoRecurso = (recurso: PoolResource | undefined): string => (recurso === undefined
    ? P.sinRecurso
    : P.recurso(typeof recurso.capacity === 'number' ? P.capacidad(recurso.capacity) : P.porTurnos, recurso.costPerHour));

  const escribir = (lista: readonly PoolLink[]): Promise<unknown> => onCambiar(lista.length > 0 ? lista : null);

  /** `i === links.length` is the pending row. */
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
    else setBorrador(null);
    anadir.current?.focus();
  }

  const filas = pendiente === null ? links : [...links, pendiente];
  return (
    <div className="campo catalogo-pools" role="group" aria-labelledby={`${base}-titulo`}>
      <span id={`${base}-titulo`}>{P.titulo}</span>
      {hasMalformedPoolLinks(role) ? (
        <>
          <small className="catalogo-aviso">{P.malformado}</small>
          <button type="button" className="boton" onClick={() => void onCambiar(null)}>{P.reemplazar}</button>
        </>
      ) : (
        <>
          {filas.map((link, i) => {
            const guardado = i < links.length;
            const conocido = procesos.some((p) => p.id === link.process);
            const pools = conocido ? oferta(link.process) : new Map<string, string | undefined>();
            const resuelto = guardado ? enlaces[i] : undefined;
            const marca = resuelto === undefined || resuelto.scenarios.some((s) => s.resource !== undefined)
              ? null
              : conocido ? P.sinPool(link.process, link.pool) : P.sinProceso(link.pool, link.process);
            const nota = `${base}-nota-${i}`;
            return (
              <div className="catalogo-pool" key={i}>
                <div className="catalogo-atributo">
                  <select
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
                    {link.pool !== '' && !pools.has(link.pool) && <option value={link.pool}>{link.pool}</option>}
                    {[...pools].map(([pool, name]) => (
                      // A pair the role already has cannot be picked twice.
                      <option key={pool} value={pool} disabled={pool !== link.pool && links.some((l) => l.process === link.process && l.pool === pool)}>
                        {name === undefined ? pool : `${name} (${pool})`}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="boton" aria-label={P.quitar(i + 1)} title={P.quitar(i + 1)} onClick={() => quitar(i)}>
                    <span aria-hidden="true">×</span>
                  </button>
                </div>
                {marca !== null && <small className="catalogo-aviso" id={nota}>{marca}</small>}
                {marca === null && resuelto !== undefined && (
                  <ul className="catalogo-pool-escenarios">
                    {resuelto.scenarios.map(({ scenario, resource }) => (
                      <li key={scenario}>{nombreEscenario(link.process, scenario)}: {textoRecurso(resource)}</li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          <button
            ref={anadir}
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
