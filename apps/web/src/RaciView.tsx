/**
 * The RACI view (#94, RM-01 § 4, scenario S3): tasks × roles for the process on the canvas or for
 * every process of the repository, with the roles' catalog names, a way to each element, and the
 * CSV/XLSX exports. Read-only: nothing is written to the model or the catalog.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K (`App.tsx`), as `CatalogPanel`: the browser
 * traps the focus and closes on Esc, and closing puts the focus back where it was. The data is the
 * engine's `raciView` (#731) over the document `leer` gives — the canvas process read live, the
 * others as stored — so each process's cells are its `raciMatrix`. The exports are
 * `raciViewCsv`/`raciViewWorkbook` of the view shown. The filter by unit (#736) is `raciView`'s
 * `unit`: the roles of that unit and of the units under it.
 *
 * The role report (#737) is offered on each column of a catalog role: `buildRoleReport` over that
 * role's column of `raciView` of every process, whatever the scope and the unit filter show.
 */
import { buildRoleReport, toDocx, toHtml } from '@lila-modeler/engine/process-document';
import { formatVersionOf, raciView, roleAssignments, raciViewCsv, raciViewWorkbook, type ProjectDocument, type RaciView as Vista } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { externalText, unitRows } from './catalogo';
import { useLocale, useStrings } from './i18n';

/** One array for every render, so its marks are read once. */
const SIN_CATALOGO: NonNullable<ProjectDocument['catalog']> = [];

export type AlcanceRaci = 'proceso' | 'todos';

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** Settings → Advanced: each element shows its id too. */
  mostrarIds: boolean;
  /** Saves an export of what is shown: the CSV text or the XLSX bytes. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array) => void;
  /** #737: saves a role report, the Word bytes or the HTML text, named `nombre` (the role's). */
  onInforme: (tipo: 'docx' | 'html', datos: string | Uint8Array, nombre: string) => void;
  /** Opens the process `slug` and selects `element`; the view has closed by then. */
  onIr: (destino: { readonly slug: string; readonly element: string }) => void;
  onCerrar: () => void;
}

export function RaciView({ leer, mostrarIds, onExportar, onInforme, onIr, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const R = S.raci;
  const locale = useLocale();
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLInputElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [alcance, setAlcance] = useState<AlcanceRaci>('proceso');
  /** #736: the unit whose roles (its own and its descendants') are kept; `''` keeps every role. */
  const [unidad, setUnidad] = useState('');
  const [leido, setLeido] = useState<{ readonly documento: ProjectDocument; readonly enLienzo: string } | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
    let vigente = true;
    leer().then((l) => { if (vigente) setLeido(l); }, (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vigente = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (leido === null) return undefined;
    let vigente = true;
    setVista(null);
    raciView(leido.documento, { locale, ...(alcance === 'proceso' ? { processes: [leido.enLienzo] } : {}), ...(unidad !== '' ? { unit: unidad } : {}) })
      .then((v) => { if (vigente) setVista(v); }, (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vigente = false; };
  }, [leido, alcance, unidad, locale]);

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

  /** #737: the report of a catalog role over every process, ignoring the scope and the unit filter. */
  async function informe(rolId: string, tipo: 'docx' | 'html', menu: HTMLDetailsElement | null): Promise<void> {
    if (leido === null) return;
    const catalog = leido.documento.catalog ?? [];
    const role = catalog.find((o) => o.type === 'role' && o.id === rolId);
    if (role === undefined) return;
    try {
      const todas = await raciView(leido.documento, { locale });
      const hoy = new Date();
      const date = [hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
      const doc = buildRoleReport({ role, assignments: roleAssignments(todas, rolId), date, locale, catalog, versions: leido.documento.versions });
      onInforme(tipo, tipo === 'docx' ? toDocx(doc) : toHtml(doc), role.name.trim() === '' ? role.id : role.name);
      if (menu !== null) menu.open = false;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // A repository without a catalog (version 1 or 2) has typed ids: nothing to be missing from.
  const conCatalogo = leido !== null && formatVersionOf(leido.documento) === 3;
  const cabecera = (rol: Vista['roles'][number]): string => rol.name ?? (conCatalogo ? S.catalogo.noEnCatalogo(rol.id) : rol.id);
  const filas = vista?.processes.reduce((n, p) => n + p.matrix.rows.length, 0) ?? 0;
  // In repository order, as `raciView` lists them; a process left without a row (a unit filter) is not an empty group.
  const grupos = vista?.processes.filter((p) => p.matrix.rows.length > 0) ?? [];
  const unidades = leido === null ? [] : unitRows(leido.documento.catalog ?? []);
  /** #1014: the mark of a unit or a role outside the organization. */
  const marca = (type: 'unit' | 'role', id: string): string | undefined => externalText(S.externas, leido?.documento.catalog ?? SIN_CATALOGO, type, id);

  return (
    <dialog
      ref={dialogo}
      className="catalogo raci"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{R.titulo}</h2>
        <fieldset className="raci-alcance">
          <legend>{R.alcance}</legend>
          <label><input ref={primero} type="radio" name={`${base}-alcance`} checked={alcance === 'proceso'} onChange={() => setAlcance('proceso')} />{R.esteProceso}</label>
          <label><input type="radio" name={`${base}-alcance`} checked={alcance === 'todos'} onChange={() => setAlcance('todos')} />{R.todos}</label>
        </fieldset>
        {unidades.length > 0 && <label className="raci-unidad">
          {R.unidad}
          <select value={unidad} onChange={(e) => setUnidad(e.target.value)}>
            <option value="">{R.todasUnidades}</option>
            {/* Indented as the catalog panel's tree. */}
            {unidades.map(({ unit, level }) => {
              const mark = marca('unit', unit.id);
              return <option key={unit.id} value={unit.id}>{'\u00a0\u00a0'.repeat(level - 1) + unit.name + (mark === undefined ? '' : ` · ${mark}`)}</option>;
            })}
          </select>
        </label>}
        <button type="button" className="boton" disabled={vista === null} onClick={() => vista !== null && onExportar('csv', raciViewCsv(vista, locale))}>{R.exportarCsv}</button>
        <button type="button" className="boton" disabled={vista === null} onClick={() => vista !== null && onExportar('xlsx', raciViewWorkbook(vista, locale))}>{R.exportarXlsx}</button>
        <button type="button" className="boton" onClick={cerrar}>{R.cerrar}</button>
      </header>
      <div className="raci-cuerpo">
        {error !== null && <p className="catalogo-error" role="alert">{R.error(error)}</p>}
        {error === null && vista === null && <p className="catalogo-vacio" role="status">{R.pendiente}</p>}
        {vista?.unreadable.map((p) => <p key={p.slug} className="catalogo-error" role="status">{R.ilegible(p.name, p.message)}</p>)}
        {vista !== null && filas === 0 && <p className="catalogo-vacio">{R.vacio}</p>}
        {vista !== null && filas > 0 && <table className="raci-tabla">
          <caption>{alcance === 'proceso' ? grupos[0]?.name : R.todos}</caption>
          <thead>
            <tr>
              <th scope="col">{R.elemento}</th>
              <th scope="col">{R.carril}</th>
              {vista.roles.map((rol) => {
                const mark = marca('role', rol.id);
                return (
                <th key={rol.id} scope="col" className={rol.name === undefined && conCatalogo ? 'no-resuelto' : undefined}>
                  <span className="raci-rol">{cabecera(rol)}</span>
                  {mark !== undefined && <>{' '}<span className="marca-externa">{mark}</span></>}
                  {/* #737: only a role of the catalog has a report. */}
                  {rol.name !== undefined && <details className="raci-informe">
                    <summary aria-label={R.informeDe(rol.name)}>{R.informe}</summary>
                    {(['docx', 'html'] as const).map((tipo) => (
                      <button key={tipo} type="button" aria-label={R.informeComo(R.formatos[tipo], rol.name!)}
                        onClick={(e) => void informe(rol.id, tipo, e.currentTarget.closest('details'))}>{R.formatos[tipo]}</button>
                    ))}
                  </details>}
                </th>
                );
              })}
            </tr>
          </thead>
          {grupos.map((proceso) => (
            <tbody key={proceso.slug}>
              {alcance === 'todos' && <tr className="raci-grupo"><th scope="rowgroup" colSpan={vista.roles.length + 2}>{proceso.name}</th></tr>}
              {proceso.matrix.rows.map((fila) => (
                <tr key={fila.id}>
                  <th scope="row">
                    <button type="button" className="catalogo-uso" title={R.irA(fila.name, proceso.name)} onClick={() => { cerrar(); onIr({ slug: proceso.slug, element: fila.id }); }}>
                      {fila.name}{mostrarIds && fila.name !== fila.id && <span className="raci-id">{fila.id}</span>}
                    </button>
                  </th>
                  <td>{fila.lane ?? ''}</td>
                  {vista.roles.map((rol) => <td key={rol.id} className="raci-celda">{Object.hasOwn(fila.cells, rol.id) ? fila.cells[rol.id] : ''}</td>)}
                </tr>
              ))}
            </tbody>
          ))}
        </table>}
      </div>
    </dialog>
  );
}
