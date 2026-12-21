/**
 * The tables view (#824, RM-03 § 10): the catalog as one table per type and the element table of
 * the canvas process or of every process, each sortable, filterable, with columns to show or hide
 * and an export of what is shown (the visible columns, in order, of the filtered rows) to XLSX or
 * CSV. #809: a catalog cell is written through `onEditarCatalogo` (the app's catalog operation and
 * undo, as the catalog panel), its refusals worded here per reason; ⌘Z in a catalog tab is «Undo last
 * catalog change». The catalog tabs read the live catalog (`catalogo`), so an edit shows at once.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K (`App.tsx`), as `RaciView`: the browser
 * traps the focus and closes on Esc, and closing puts the focus back where it was. The data is the
 * engine's — `catalogTable` per type, `repositoryElementTable` for the elements — over the document
 * `leer` gives (the canvas process read live). The UI only labels the engine's column keys.
 *
 * The exports go through the engine's table writers given the projection: `catalogTableCsv` and
 * `catalogTableWorkbook` (#820) take any columns and rows, so they also write the element table's
 * projection, its cells as `elementTableCells` (#821) flattens them; with every column shown and no
 * filter that is byte for byte what `elementTableCsv`/`elementTableWorkbook` write.
 */
import {
  CATALOG_TABLE_COLUMNS, CATALOG_TYPES, catalogColumns, catalogTable, processesOf, catalogTableCsv, catalogTableWorkbook, elementTableCells, formatVersionOf, isKnownCatalogType,
  REFERENCE_FIELDS, repositoryElementTable,
  type CatalogColumn, type CatalogEdit, type CatalogEditRefusal, type CatalogEditsResult, type CatalogObject, type CatalogTable, type ElementRow, type KnownCatalogType,
  type PlannedRow, type ProjectDocument, type RepositoryElementTable, type TableExportReport,
} from '@lila-modeler/engine/project';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { pickerOptions } from './catalogPicker';
import { repeatsName, unitDescendants } from './catalogo';
import { CeldaReferencia } from './CeldaReferencia';
import { DataTable, type CommitResult, type DataCell, type DataColumn, type DataTableView } from './DataTable';
import { ImportarCatalogo, type ResultadoImportacion } from './ImportarCatalogo';
import { strings, useStrings } from './i18n';
import type { AlcanceRaci } from './RaciView';

type Pestana = string;
const ELEMENTOS = 'elements';

/**
 * The notice shown above a type's table (RM-03 § 4.3): personal data travels with every copy of the
 * file. Only the `person` type (#781/#789) has one; none of the four A1 types does.
 */
export function avisoDeTipo(type: string): string | null {
  return type === 'person' ? strings().catalogo.panel.datosPersonales : null;
}

interface Props {
  /** The repository as it is now, and the slug of the process on the canvas. */
  leer: () => Promise<{ readonly documento: ProjectDocument; readonly enLienzo: string }>;
  /** Settings → Advanced: the id columns can be shown. */
  mostrarIds: boolean;
  /** The notice above a type's table; `avisoDeTipo` by default. */
  avisoDeTipo?: ((type: string) => string | null) | undefined;
  /** Saves an export of what is shown: the CSV text or the XLSX bytes, `nombre` the table's. */
  onExportar: (tipo: 'csv' | 'xlsx', datos: string | Uint8Array, nombre: string) => void;
  /** Opens the catalog panel on the object; the view has closed by then. */
  onAbrirObjeto: (objeto: { readonly type: string; readonly id: string }) => void;
  /** Opens the process `slug` and selects `element`; the view has closed by then. */
  onIr: (destino: { readonly slug: string; readonly element: string }) => void;
  /** #826: opens the textual view of the canvas process; the view has closed by then. */
  onLeerComoTexto?: (() => void) | undefined;
  /** #825: applies a catalog import planned against `planeado` as one catalog change; the view reads the catalog again after it. */
  onImportar?: ((planeado: ProjectDocument, filas: readonly PlannedRow[]) => Promise<ResultadoImportacion>) | undefined;
  /**
   * #807: the columns edit mode can enter, per table (a catalog type, or `elements`); none by
   * default. A cell with a read-only reason stays read-only whatever this says.
   */
  editable?: ((tabla: string, columna: string) => boolean) | undefined;
  /** #807: writes an edited cell of table `tabla`; wired by the issues that make columns editable. */
  onCommit?: ((tabla: string, rowKey: string, columnKey: string, text: string) => Promise<CommitResult>) | undefined;
  /** #809: the catalog as the app holds it now; the catalog tabs read it instead of the one `leer` gave. */
  catalogo?: readonly CatalogObject[] | undefined;
  /**
   * #809: applies one catalog cell (`applyCatalogEdits`) through the app's catalog path: the
   * result, or `null` when nothing was applied (the upgrade was declined, or the catalog changed
   * meanwhile). With it, the catalog tabs' name, description, URL and reference cells are editable.
   */
  onEditarCatalogo?: ((edicion: CatalogEdit) => Promise<CatalogEditsResult | null>) | undefined;
  /** #809: «Undo last catalog change» has an entry, and runs it (⌘Z in a catalog tab). */
  puedeDeshacerCatalogo?: boolean | undefined;
  /** Answers whether the change was undone (it may be refused, or the file be busy). */
  onDeshacerCatalogo?: (() => boolean | Promise<boolean>) | undefined;
  onCerrar: () => void;
}

interface FilaCatalogo { readonly cells: readonly DataCell[] }
interface FilaElemento { readonly row: ElementRow; readonly cells: readonly (string | null)[] }

/** The label of a column key; a key this build does not name reads as itself. */
function etiqueta(S: ReturnType<typeof useStrings>, key: string): string {
  const C = S.tablas.encabezados;
  return Object.hasOwn(C, key) ? C[key as keyof typeof C] : key;
}

/** The element columns the diagram owns (#807): shown, never edited in the table. */
const DEL_DIAGRAMA = new Set(['process', 'id', 'type', 'lane', 'subprocess', 'calls', 'next']);
/** The multi-line columns (#807): edited in a textarea. */
const MULTILINEA = new Set(['description', 'documentation']);

/** Entries a report names before «and N more». */
const EN_INFORME = 5;
/** A name in a report, cut: names are data and may be long. */
export function recortar(texto: string, max = 60): string {
  const una = texto.replace(/\s+/g, ' ').trim();
  return una.length <= max ? una : `${una.slice(0, max - 1)}…`;
}

/**
 * The export's report as one line, or `null` when nothing was lost. Each entry names its row with
 * `fila` (by its index in what was exported) and its column with `columna` (its header).
 */
function textoInforme(
  S: ReturnType<typeof useStrings>,
  informe: TableExportReport,
  fila: (indice: number) => string,
  columna: (key: string) => string,
): string | null {
  const T = S.tablas;
  const lista = (entradas: TableExportReport['lossy']): string => {
    const nombres = entradas.slice(0, EN_INFORME).map((e) => {
      const i = /^\d+$/.test(e.id) ? Number(e.id) : -1;
      const nombre = i >= 0 ? fila(i) : '';
      return nombre === '' ? columna(e.column) : T.celda(nombre, columna(e.column));
    });
    return nombres.join('; ') + (entradas.length > EN_INFORME ? `; ${T.yMas(entradas.length - EN_INFORME)}` : '');
  };
  const partes: string[] = [];
  if (informe.lossy.length > 0) partes.push(T.informePerdidas(informe.lossy.length, lista(informe.lossy)));
  if (informe.tooLong.length > 0) partes.push(T.informeLargas(informe.tooLong.length, lista(informe.tooLong)));
  return partes.length === 0 ? null : partes.join(' ');
}

export function TablesView({
  leer, mostrarIds, avisoDeTipo: aviso = avisoDeTipo, onExportar, onAbrirObjeto, onIr, onLeerComoTexto, onImportar, editable, onCommit,
  catalogo: catalogoVivo, onEditarCatalogo, puedeDeshacerCatalogo = false, onDeshacerCatalogo, onCerrar,
}: Props): React.JSX.Element {
  const S = useStrings();
  const T = S.tablas;
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLButtonElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [pestana, setPestana] = useState<Pestana>(CATALOG_TYPES[0]!);
  const [alcance, setAlcance] = useState<AlcanceRaci>('proceso');
  const [leido, setLeido] = useState<{ readonly documento: ProjectDocument; readonly enLienzo: string } | null>(null);
  const [elementos, setElementos] = useState<RepositoryElementTable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [informe, setInforme] = useState<string | null>(null);
  /** #809: the dialog's own live region, always in the page so a message set later is announced. */
  const [vivo, setVivo] = useState('');
  const anunciar = (t: string): void => setVivo((antes) => (antes === t ? `${t}\u00a0` : t));
  /** #809: what an open edit with typed text would lose (`DataTable`'s `onPending`); `null` when there is none. */
  const pendiente = useRef<string | null>(null);
  /** #825: the import dialog is open over the view. */
  const [importando, setImportando] = useState(false);
  const botonImportar = useRef<HTMLButtonElement>(null);
  // The element table: read the first time its tab is open in a scope, then kept for this opening;
  // a result that comes after the scope or tab changed, or after the view closed, is dropped.
  const leidas = useRef(new Map<AlcanceRaci, RepositoryElementTable>());
  const montada = useRef(true);
  /** Reads the repository; again after an import (#825), when the kept element tables are dropped too. */
  function releer(): void {
    leer().then((l) => { if (montada.current) { leidas.current.clear(); setLeido(l); } }, (e: unknown) => { if (montada.current) setError(e instanceof Error ? e.message : String(e)); });
  }

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    primero.current?.focus();
    montada.current = true;
    releer();
    return () => { montada.current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const enElementos = pestana === ELEMENTOS;
  useEffect(() => {
    if (leido === null || !enElementos) return undefined;
    const guardada = leidas.current.get(alcance);
    setElementos(guardada ?? null);
    if (guardada !== undefined) return undefined;
    let vigente = true;
    // #824 (N1): the read is one long task; let «Reading the processes…» paint before it starts.
    new Promise<void>((listo) => { requestAnimationFrame(() => { setTimeout(listo, 0); }); })
      .then(() => (vigente ? repositoryElementTable(leido.documento, alcance === 'proceso' ? { processes: [leido.enLienzo] } : {}) : null))
      .then((t) => {
        if (t === null) return;
        leidas.current.set(alcance, t);
        if (vigente) setElementos(t);
      }, (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vigente = false; };
  }, [leido, alcance, enElementos]);

  /**
   * Closes and puts the focus back where it was. Opened from the File menu, that was an entry the
   * menu has hidden by now: the focus goes to the menu's own button instead.
   */
  function cerrar(): void {
    // An open edit with typed text holds the close (QA of #869): say so and go back to the editor; Enter saves, Esc discards.
    if (pendiente.current !== null) {
      anunciar(pendiente.current);
      dialogo.current?.querySelector<HTMLElement>('.tabla-editor')?.focus();
      return;
    }
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
  }

  /** #809: the repository read, with the catalog as the app holds it now. */
  const documento = useMemo(() => (leido === null ? null
    : catalogoVivo === undefined || catalogoVivo === leido.documento.catalog ? leido.documento : { ...leido.documento, catalog: catalogoVivo }), [leido, catalogoVivo]);
  // A repository without a catalog (version 1 or 2): the catalog tabs have only their header.
  const conCatalogo = documento !== null && formatVersionOf(documento) === 3;
  const tablas = useMemo(() => {
    const porTipo = new Map<string, CatalogTable>();
    if (documento !== null) for (const type of CATALOG_TYPES) porTipo.set(type, catalogTable(documento, type));
    return porTipo;
  }, [documento]);

  const pestanas: Pestana[] = [...CATALOG_TYPES, ELEMENTOS];
  const nombrePestana = (p: Pestana): string => {
    const tipos = S.catalogo.panel.tipos;
    return p === ELEMENTOS ? T.elementos : Object.hasOwn(tipos, p) ? tipos[p as keyof typeof tipos] : p;
  };
  function elegir(p: Pestana): void {
    setPestana(p);
    setInforme(null);
  }
  function teclaPestana(e: React.KeyboardEvent, i: number): void {
    const siguiente = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? pestanas.length - 1 : null;
    if (siguiente === null) return;
    e.preventDefault();
    const p = pestanas[(siguiente + pestanas.length) % pestanas.length]!;
    elegir(p);
    e.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-pestana="${CSS.escape(p)}"]`)?.focus();
  }

  function exportar<Fila extends { readonly cells: readonly DataCell[] }>(
    tipo: 'csv' | 'xlsx', type: string, view: DataTableView<Fila>, columnas: ReadonlyMap<string, number>,
    nombrar: (fila: Fila) => string, extra?: RepositoryElementTable['unreadable'],
  ): void {
    const keys = view.columns.map((c) => c.key);
    const celdas = (r: Fila): DataCell[] => view.columns.map((c) => r.cells[columnas.get(c.key)!] ?? null);
    const tabla = { type, columns: keys, rows: view.rows.map(celdas) };
    // #824 (N4): the two scopes of Elements are two files.
    const nombre = pestana !== ELEMENTOS ? nombrePestana(pestana)
      : `${T.elementos} ${alcance === 'proceso' ? leido?.enLienzo ?? '' : S.raci.todos}`.trim();
    let report: TableExportReport;
    if (tipo === 'csv') {
      const hecho = catalogTableCsv(tabla);
      onExportar('csv', hecho.text, nombre);
      report = hecho.report;
    } else {
      // As `elementTableWorkbook`: the processes that could not be read on a sheet of their own.
      const hojas = [tabla, ...(extra !== undefined && extra.length > 0
        ? [{ type: 'unreadable', columns: ['slug', 'id', 'name', 'message'], rows: extra.map((p) => [p.slug, p.id ?? null, p.name, p.message]) }]
        : [])];
      const hecho = catalogTableWorkbook(hojas);
      onExportar('xlsx', hecho.bytes, nombre);
      report = hecho.report;
    }
    if (report.lossy.length === 0 && report.tooLong.length === 0) { setInforme(null); return; }
    // The writers name a row by its `id` cell, which the visible columns may not have. Only when
    // something was lost: the same rows again behind a first `id` column holding each row's index,
    // through the same writer, so each entry maps back to its row whatever is shown.
    const indexada = { type, columns: ['id', ...keys], rows: view.rows.map((r, i) => [String(i), ...celdas(r)]) };
    const deFilas = tipo === 'csv' ? catalogTableCsv(indexada).report : catalogTableWorkbook([indexada]).report;
    // The sheet of unreadable processes loses cells too (QA, round 2): the same, its rows numbered
    // after the table's and named by their slug.
    const ilegibles = tipo === 'xlsx' ? extra ?? [] : [];
    const deIlegibles = ilegibles.length === 0 ? { lossy: [], tooLong: [] }
      : catalogTableWorkbook([{ type: 'unreadable', columns: ['id', 'slug', 'process id', 'name', 'message'], rows: ilegibles.map((p, i) => [String(view.rows.length + i), p.slug, p.id ?? null, p.name, p.message]) }]).report;
    const porFila = { lossy: [...deFilas.lossy, ...deIlegibles.lossy], tooLong: [...deFilas.tooLong, ...deIlegibles.tooLong] };
    const etiquetas = new Map(view.columns.map((c) => [c.key, c.label] as const));
    const nombreDe = (i: number): string => (i < view.rows.length ? nombrar(view.rows[i]!) : recortar(ilegibles[i - view.rows.length]?.slug ?? ''));
    setInforme(textoInforme(S, porFila, nombreDe, (key) => etiquetas.get(key) ?? key));
  }
  /** How a report names a row: its name (its id when it has none; both with Advanced on), cut. */
  const nombreDeFila = (name: DataCell, id: DataCell): string => {
    const n = name === null || name === undefined ? '' : String(name);
    const i = id === null || id === undefined ? '' : String(id);
    return recortar(n === '' ? i : mostrarIds && i !== '' && i !== n ? `${n} [${i}]` : n);
  };
  const nombresProceso = useMemo(() => new Map(leido === null ? [] : processesOf(leido.documento).map((p) => [p.slug, p.name] as const)), [leido]);
  const botonesExportar = (hacer: (tipo: 'csv' | 'xlsx') => void): ReactNode => (
    <>
      <button type="button" className="boton" onClick={() => hacer('xlsx')}>{T.exportarXlsx}</button>
      <button type="button" className="boton" onClick={() => hacer('csv')}>{T.exportarCsv}</button>
    </>
  );

  /** A companion cell: each name, the ones not in the catalog marked. */
  const nombres = (ids: readonly string[], names: readonly string[]): ReactNode =>
    names.map((name, i) => {
      const id = ids[i] ?? '';
      const falta = conCatalogo && name === `[${id}]`;
      return (
        <span key={i}>
          {i > 0 && '; '}
          {falta ? <span className="no-en-catalogo" title={S.catalogo.noEnCatalogo(id)}>{name}</span> : name}
        </span>
      );
    });

  const catalogo = pestana !== ELEMENTOS ? tablas.get(pestana) : undefined;
  const columnasCatalogo = useMemo(() => {
    if (catalogo === undefined) return { columnas: [] as DataColumn[], indice: new Map<string, number>() };
    const propias = new Map(CATALOG_TABLE_COLUMNS[catalogo.type].map((c) => [c.key, c.kind] as const));
    const kind = (key: string): string => propias.get(key) ?? (key === 'revision' ? 'revision' : key === 'attributes' ? 'json' : 'text');
    const esId = (key: string): boolean => key === 'id' || kind(key) === 'reference' || kind(key) === 'idList';
    const columnas = catalogo.columns
      .filter((key) => mostrarIds || !esId(key))
      .map((key): DataColumn => ({
        key, label: etiqueta(S, key), kind: kind(key), defaultVisible: true,
        ...(MULTILINEA.has(key) ? { multiline: true } : {}),
        ...(kind(key) === 'revision' || kind(key) === 'attachmentSize' || kind(key) === 'number' ? { align: 'end' as const } : {}),
      }));
    return { columnas, indice: new Map(catalogo.columns.map((key, i) => [key, i] as const)) };
  }, [catalogo, mostrarIds, S]);
  const valorCatalogo = useCallback((row: FilaCatalogo, key: string): DataCell => {
    const i = columnasCatalogo.indice.get(key);
    return i === undefined ? null : row.cells[i] ?? null;
  }, [columnasCatalogo]);
  const filasCatalogo = useMemo(() => (catalogo?.rows ?? []).map((cells): FilaCatalogo => ({ cells })), [catalogo]);

  const columnasElementos = useMemo(() => {
    const keys = elementos?.columns ?? [];
    const referencias = new Set(keys.filter((key) => keys.includes(`${key}.name`)));
    const kind = (key: string): string => (key === 'id' ? 'id' : referencias.has(key) ? 'reference' : key.endsWith('.name') && referencias.has(key.slice(0, -5)) ? 'companion' : 'text');
    const columnas = keys
      .filter((key) => mostrarIds || (kind(key) !== 'id' && kind(key) !== 'reference'))
      .map((key): DataColumn => ({ key, label: etiqueta(S, key), kind: kind(key), defaultVisible: true, ...(MULTILINEA.has(key) ? { multiline: true } : {}) }));
    return { columnas, indice: new Map(keys.map((key, i) => [key, i] as const)) };
  }, [elementos, mostrarIds, S]);
  const filasElementos = useMemo(() => {
    if (elementos === null) return [];
    const cells = elementTableCells(elementos);
    return elementos.rows.map((row, i): FilaElemento => ({ row, cells: cells[i]! }));
  }, [elementos]);
  const valorElemento = useCallback((fila: FilaElemento, key: string): DataCell => {
    const i = columnasElementos.indice.get(key);
    return i === undefined ? null : fila.cells[i] ?? null;
  }, [columnasElementos]);

  const nota = pestana !== ELEMENTOS ? aviso(pestana) : null;

  /** #809: the catalog cells are written through the app's catalog operation. */
  const editaCatalogo = onEditarCatalogo !== undefined && conCatalogo;
  /** #807: why a catalog cell is not edited in the table (RM-03 § 2.6, RM-04). */
  const razonCatalogo = (column: DataColumn): string | null => {
    const key = column.key;
    if (key === 'id' || key === 'revision') return S.tabla.identidad;
    if (column.kind === 'companion') return editaCatalogo ? null : S.tabla.mostradoDe(key.slice(0, -'.name'.length));
    if (column.kind === 'attachmentName' || column.kind === 'attachmentSize') return S.tabla.adjuntoEnPanel;
    if (key === 'attributes') return S.tabla.atributosEnPanel;
    return null;
  };
  /** #807: only the canvas process is edited here (its ⌘Z is the canvas's); the diagram's own columns never are. */
  const razonElemento = (fila: FilaElemento, column: DataColumn): string | null => {
    if (leido !== null && fila.row.process !== leido.enLienzo) return S.tabla.abrirParaEditar(nombresProceso.get(fila.row.process) ?? fila.row.process);
    return DEL_DIAGRAMA.has(column.key) ? S.tabla.delDiagrama : null;
  };

  /** #809: the columns of each type's rows, by key (`catalogColumns`): which can be typed into. */
  const columnasDeTipo = useMemo(() => {
    const porTipo = new Map<string, ReadonlyMap<string, CatalogColumn>>();
    for (const o of documento?.catalog ?? []) {
      if (!porTipo.has(o.type)) porTipo.set(o.type, new Map(catalogColumns(o).map((c) => [c.key, c] as const)));
    }
    return porTipo;
  }, [documento]);
  /** A cell typed into (name, description, URL, a reference's id) or picked (a reference's companion, #809). */
  const celdaEditable = (_row: FilaCatalogo, column: DataColumn): boolean => {
    const c = catalogo === undefined ? undefined : columnasDeTipo.get(catalogo.type)?.get(column.key);
    return c !== undefined && (c.editable || (c.reason === 'companion' && c.field !== undefined));
  };
  const textoDe = (row: FilaCatalogo, key: string): string => { const v = valorCatalogo(row, key); return v === null || v === undefined ? '' : String(v); };
  /** What a reference's picker offers (RM-01 § 3.1): the objects of the expected type; for a parent unit, not the unit itself nor one under it. */
  const opcionesDe = (row: FilaCatalogo, campo: string): { id: string; label: string }[] => {
    const tipo = catalogo?.type ?? '';
    const destino = Object.hasOwn(REFERENCE_FIELDS, tipo) && Object.hasOwn(REFERENCE_FIELDS[tipo]!, campo) ? REFERENCE_FIELDS[tipo]![campo]! : undefined;
    if (destino === undefined || !isKnownCatalogType(destino)) return [];
    const objetos = documento?.catalog ?? [];
    const id = textoDe(row, 'id');
    const actual = textoDe(row, campo);
    const debajo = campo === 'parentRef' ? unitDescendants(objetos, id) : new Set<string>();
    return pickerOptions(objetos, destino as KnownCatalogType)
      .filter((o) => o.object.id === actual || !((o.object.type === tipo && o.object.id === id) || debajo.has(o.object.id)))
      .map((o) => ({ id: o.object.id, label: o.label }));
  };
  const actualDe = (row: FilaCatalogo, key: string): { id: string; nombre: string } => ({ id: textoDe(row, key.slice(0, -'.name'.length)), nombre: textoDe(row, key) });

  /** #809: a refusal in the UI language, per reason (the engine's English is only the last resort). */
  function motivo(doc: ProjectDocument, r: CatalogEditRefusal, base: number, texto: string): string {
    const M = S.tabla.motivo;
    const P = S.catalogo.panel;
    const objeto = doc.catalog?.find((o) => o.type === r.type && o.id === r.id);
    const destino = Object.hasOwn(REFERENCE_FIELDS, r.type) && Object.hasOwn(REFERENCE_FIELDS[r.type]!, r.key) ? REFERENCE_FIELDS[r.type]![r.key]! : undefined;
    const tipo = (t: string): string => (Object.hasOwn(S.tabla.tipos, t) ? S.tabla.tipos[t]! : t);
    switch (r.reason) {
      case 'revision': return objeto === undefined ? M.noExiste : M.revision(objeto.name, base, objeto.revision);
      case 'invalid':
        if (r.key === 'name') return P.nombreVacio;
        if (r.key === 'url') return P.urlInvalida;
        if (destino !== undefined) return M.noEsId(tipo(destino), etiqueta(S, `${r.key}.name`));
        return M.otro(r.message);
      case 'no-reference': return destino === undefined ? M.otro(r.message) : M.sinReferencia(tipo(destino), texto);
      case 'parent-cycle': return M.ciclo(objeto?.name ?? r.id, doc.catalog?.find((o) => o.type === 'unit' && o.id === texto)?.name ?? texto);
      case 'read-only': return P.soloLectura(r.type);
      case 'read-only-column':
        return r.token === 'identity' ? S.tabla.identidad : r.token === 'attachment' ? S.tabla.adjuntoEnPanel
          : r.token === 'edit-in-panel' ? S.tabla.atributosEnPanel : r.token === 'read-only' ? P.soloLectura(r.type) : M.otro(r.message);
      case 'unknown-id': return M.noExiste;
      default: return M.otro(r.message);
    }
  }

  /**
   * #809: one catalog cell committed (RM-03 § 10): the cell's text as the cell of its field (a
   * companion writes the picked id under its reference), with the revision of the row when edit
   * mode began. A URL is trimmed, as the catalog panel trims it; every other text goes as typed.
   */
  async function confirmarCatalogo(tipo: string, key: string, texto: string, row: FilaCatalogo): Promise<CommitResult> {
    const id = textoDe(row, 'id');
    const base = Number(valorCatalogo(row, 'revision'));
    const campo = key.endsWith('.name') ? key.slice(0, -'.name'.length) : key;
    if (campo !== key && texto !== '' && !opcionesDe(row, campo).some((o) => o.id === texto)) return { refused: S.tabla.motivo.sinOpcion(texto) };
    const resultado = await onEditarCatalogo!({ type: tipo, id, baseRevision: base, key: campo, text: campo === 'url' ? texto.trim() : texto });
    if (resultado === null) return { refused: S.tabla.motivo.noAplicado };
    const rechazo = resultado.refusals[0];
    if (rechazo !== undefined) return { refused: motivo(resultado.document, rechazo, base, texto), ...(rechazo.reason === 'revision' ? { rebase: true } : {}) };
    const objeto = resultado.document.catalog?.find((o) => o.type === tipo && o.id === id);
    if (objeto === undefined) return { ok: true };
    if (!resultado.changed) return { ok: true, rowName: objeto.name, unchanged: true };
    // A repeated name is a warning, never a refusal (RM-01 § 2.2), shown under the cell as the panel shows it.
    const repetido = campo === 'name' && resultado.changed && repeatsName(resultado.document.catalog ?? [], tipo, objeto.name, id);
    return { ok: true, rowName: objeto.name, ...(repetido ? { warning: S.catalogo.panel.nombreRepetido(isKnownCatalogType(tipo) ? S.catalogo.panel.tipo[tipo] : tipo) } : {}) };
  }

  return (
    <dialog
      ref={dialogo}
      className="catalogo tablas"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{T.titulo}</h2>
        <div role="tablist" aria-label={T.titulo} className="tablas-pestanas">
          {pestanas.map((p, i) => (
            <button
              key={p}
              ref={i === 0 ? primero : undefined}
              type="button"
              role="tab"
              id={`${base}-pestana-${i}`}
              data-pestana={p}
              aria-selected={pestana === p}
              aria-controls={`${base}-panel`}
              tabIndex={pestana === p ? 0 : -1}
              onClick={() => elegir(p)}
              onKeyDown={(e) => teclaPestana(e, i)}
            >{nombrePestana(p)}</button>
          ))}
        </div>
        <button type="button" className="boton" onClick={cerrar}>{T.cerrar}</button>
      </header>
      <div className="raci-cuerpo tablas-cuerpo" role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-pestana-${pestanas.indexOf(pestana)}`}>
        {error !== null && <p className="catalogo-error" role="alert">{T.error(error)}</p>}
        {error === null && leido === null && <p className="catalogo-vacio" role="status">{T.pendiente}</p>}
        {nota !== null && <p className="catalogo-aviso tablas-aviso">{nota}</p>}
        {informe !== null && <p className="catalogo-aviso" role="status">{informe}</p>}
        {catalogo !== undefined && <DataTable<FilaCatalogo>
          key={catalogo.type}
          id={catalogo.type}
          label={nombrePestana(pestana)}
          columns={columnasCatalogo.columnas}
          rows={filasCatalogo}
          rowKey={(row) => `${catalogo.type}/${String(valorCatalogo(row, 'id'))}`}
          cellValue={valorCatalogo}
          rowHeader="name"
          readOnlyReason={(_row, column) => razonCatalogo(column)}
          editable={(row, column) => (editaCatalogo ? celdaEditable(row, column) : editable?.(catalogo.type, column.key) === true) && razonCatalogo(column) === null}
          onCommit={editaCatalogo ? (_rowKey, columnKey, text, row) => confirmarCatalogo(catalogo.type, columnKey, text, row)
            : onCommit === undefined ? undefined : (rowKey, columnKey, text) => onCommit(catalogo.type, rowKey, columnKey, text)}
          renderEditor={(row, column, props) => (editaCatalogo && column.kind === 'companion'
            ? <CeldaReferencia editor={props} opciones={opcionesDe(row, column.key.slice(0, -'.name'.length))} actual={actualDe(row, column.key)} />
            : null)}
          onUndo={onDeshacerCatalogo === undefined ? undefined : async (redo) => {
            if (redo) return S.tabla.sinRehacer;
            if (!puedeDeshacerCatalogo) return S.tabla.nadaQueDeshacer;
            return (await onDeshacerCatalogo()) ? S.tabla.deshecho : S.tabla.noDeshecho;
          }}
          onDiscard={(t) => { setInforme(t); anunciar(t); }}
          onPending={(t) => { pendiente.current = t; }}
          renderCell={(row, column) => {
            const valor = valorCatalogo(row, column.key);
            if (column.kind !== 'companion' || typeof valor !== 'string') return valor === null ? '' : String(valor);
            const ref = valorCatalogo(row, column.key.slice(0, -'.name'.length));
            return nombres([typeof ref === 'string' ? ref : ''], [valor]);
          }}
          onActivate={(row) => { const id = valorCatalogo(row, 'id'); if (typeof id === 'string') { cerrar(); onAbrirObjeto({ type: catalogo.type, id }); } }}
          empty={conCatalogo ? T.vacio : T.sinCatalogo}
          toolbar={(view) => <>
            {botonesExportar((tipo) => exportar(tipo, catalogo.type, view, columnasCatalogo.indice,
              (row) => nombreDeFila(valorCatalogo(row, 'name'), valorCatalogo(row, 'id'))))}
            {onImportar !== undefined && <button type="button" className="boton" ref={botonImportar} onClick={() => setImportando(true)}>{T.importar}</button>}
          </>}
        />}
        {importando && onImportar !== undefined && documento !== null && <ImportarCatalogo
          documento={documento}
          tipoInicial={pestana}
          mostrarIds={mostrarIds}
          aplicar={onImportar}
          onReleer={releer}
          onCerrar={() => { setImportando(false); botonImportar.current?.focus(); }}
        />}
        {pestana === ELEMENTOS && <>
          <fieldset className="raci-alcance">
            <legend>{S.raci.alcance}</legend>
            <label><input type="radio" name={`${base}-alcance`} checked={alcance === 'proceso'} onChange={() => setAlcance('proceso')} />{S.raci.esteProceso}</label>
            <label><input type="radio" name={`${base}-alcance`} checked={alcance === 'todos'} onChange={() => setAlcance('todos')} />{S.raci.todos}</label>
          </fieldset>
          {error === null && leido !== null && elementos === null && <p className="catalogo-vacio" role="status">{T.pendiente}</p>}
          {elementos?.unreadable.map((p) => <p key={p.slug} className="catalogo-error" role="status">{S.raci.ilegible(p.name, p.message)}</p>)}
          {elementos !== null && <DataTable<FilaElemento>
            key={ELEMENTOS}
            id={ELEMENTOS}
            label={T.elementos}
            columns={columnasElementos.columnas}
            rows={filasElementos}
            rowKey={(fila) => `${fila.row.process}/${fila.row.id}`}
            cellValue={valorElemento}
            rowHeader="name"
            inapplicable={(fila, column) => column.key === 'calls' && fila.row.type !== 'callActivity'}
            readOnlyReason={razonElemento}
            editable={(fila, column) => editable?.(ELEMENTOS, column.key) === true && razonElemento(fila, column) === null}
            onCommit={onCommit === undefined ? undefined : (rowKey, columnKey, text) => onCommit(ELEMENTOS, rowKey, columnKey, text)}
            renderCell={(fila, column) => {
              if (column.kind === 'companion') {
                const ref = column.key.slice(0, -'.name'.length);
                const refs = Object.hasOwn(fila.row, ref) ? fila.row[ref as 'R'] : undefined;
                if (refs !== undefined) return nombres(refs.ids, refs.names);
              }
              const valor = valorElemento(fila, column.key);
              return valor === null ? '' : String(valor);
            }}
            onActivate={(fila) => { cerrar(); onIr({ slug: fila.row.process, element: fila.row.id }); }}
            empty={T.sinElementos}
            toolbar={(view) => <>
              {botonesExportar(
                (tipo) => exportar(tipo, ELEMENTOS, view, columnasElementos.indice,
                  (fila) => T.filaElemento(recortar(nombresProceso.get(fila.row.process) ?? fila.row.process), nombreDeFila(fila.row.name, fila.row.id)),
                  elementos.unreadable),
              )}
              {onLeerComoTexto !== undefined && <button type="button" className="boton" onClick={() => { cerrar(); onLeerComoTexto(); }}>{S.texto.abrir}</button>}
            </>}
          />}
        </>}
      </div>
      <p className="tablas-vivo" role="status" aria-live="polite">{vivo}</p>
    </dialog>
  );
}
