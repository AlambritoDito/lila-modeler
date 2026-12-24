/**
 * The organization chart (#790, RM-03 § 5.3): each unit, its positions (heads first) with the roles
 * they perform and whom they report to, and the persons who hold them; positions without a unit and
 * persons without a position apart. Derived from the live catalog (`orgChart`), never drawn or
 * stored; read-only. Every row opens its object in the catalog panel.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K (`App.tsx`), as `ProcessTree`: the browser
 * traps the focus and closes on Esc, and closing puts the focus back where it was. The tree has the
 * markup of the catalog panel's units tree (#736).
 */
import { orgChart, type CatalogObject } from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef } from 'react';
import { externalText, orgRows, type OrgRow } from './catalogo';
import { useStrings } from './i18n';

interface Props {
  catalogo: readonly CatalogObject[];
  /** Opens the catalog panel on `objeto`; the chart has closed by then. */
  onAbrir: (objeto: CatalogObject) => void;
  onCerrar: () => void;
}

export function OrgChart({ catalogo, onAbrir, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const O = S.organigrama;
  const dialogo = useRef<HTMLDialogElement>(null);
  const cerrarBoton = useRef<HTMLButtonElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const filas = useMemo(() => orgRows(orgChart(catalogo)), [catalogo]);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    cerrarBoton.current?.focus();
  }, []);

  /**
   * Closes and puts the focus back where it was. Opened from the File menu, that was an entry the
   * menu has hidden by now: the focus goes to the menu's own button instead.
   */
  function cerrar(): void {
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }

  /** #1014: the mark of a unit or a role outside the organization. */
  const marca = (type: string, id: string): string | undefined => externalText(S.externas, catalogo, type, id);

  function fila(row: OrgRow, i: number): React.JSX.Element {
    const externa = row.kind === 'unit' ? marca('unit', row.object.id) : undefined;
    const nota = row.kind === 'unit' && row.cycleWith !== undefined ? `${base}-ciclo-${i}` : undefined;
    return (
      <li key={i} aria-level={row.level} style={{ '--nivel': row.level - 1 } as React.CSSProperties}>
        <button type="button" className={`catalogo-objeto org-${row.kind}`} aria-describedby={nota} onClick={() => { cerrar(); onAbrir(row.object); }}>
          {externa === undefined ? <span className="nombre">{row.object.name}</span> : (
            <span className="con-marca"><span className="nombre">{row.object.name}</span>{' '}<span className="marca-externa">{externa}</span></span>
          )}
          {row.kind === 'unit' && row.cycle && <span className="ciclo">{S.catalogo.panel.ciclo}</span>}
          {row.kind === 'position' && <>
            {row.head && <span className="org-jefe">{O.jefe}</span>}
            {row.roles.length + row.unresolvedRoles.length > 0 && <span className="org-dato">
              {O.desempena([
                ...row.roles.map((r) => { const mark = marca('role', r.id); return mark === undefined ? r.name : `${r.name} · ${mark}`; }),
                ...row.unresolvedRoles.map((id) => S.catalogo.noEnCatalogo(id)),
              ].join(', '))}
            </span>}
            {row.reportsTo !== '' && <span className="org-dato">{O.reportaA(row.reportsTo)}{row.moreReportsTo > 0 && ` ${O.yOtros(row.moreReportsTo)}`}</span>}
          </>}
        </button>
        {row.kind === 'unit' && row.cycleWith !== undefined && <small className="catalogo-aviso" id={nota}>{S.catalogo.panel.cicloNota(row.object.name, row.cycleWith.name)}</small>}
      </li>
    );
  }

  const lista = (rows: readonly OrgRow[], etiqueta: string): React.JSX.Element => (
    <ul className="catalogo-arbol" aria-labelledby={etiqueta}>{rows.map(fila)}</ul>
  );
  const seccion = (rows: readonly OrgRow[], id: string, titulo: string): React.JSX.Element | false => rows.length > 0 && (
    <section aria-labelledby={id}>
      <h3 id={id}>{titulo}</h3>
      {lista(rows, id)}
    </section>
  );

  const hayPuestos = filas.unplacedPositions.length > 0 || filas.tree.some((r) => r.kind === 'position');

  return (
    <dialog
      ref={dialogo}
      className="catalogo organigrama"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{O.titulo}</h2>
        <button ref={cerrarBoton} type="button" className="boton" onClick={cerrar}>{O.cerrar}</button>
      </header>
      <div className="catalogo-lista organigrama-cuerpo">
        {!hayPuestos && <p className="catalogo-vacio">{filas.tree.length === 0 ? O.vacio : O.sinPuestos}</p>}
        {filas.tree.length > 0 && lista(filas.tree, `${base}-titulo`)}
        {seccion(filas.unplacedPositions, `${base}-puestos`, O.puestosSinUnidad)}
        {seccion(filas.unplacedPersons, `${base}-personas`, O.personasSinPuesto)}
      </div>
    </dialog>
  );
}
