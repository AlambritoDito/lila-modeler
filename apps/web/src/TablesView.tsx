/**
 * The tables view (#824, RM-03 § 10): the catalog as one table per type and the element table of
 * the canvas process or of every process, each sortable, filterable, with columns to show or hide
 * and an export of what is shown (the visible columns, in order, of the filtered rows) to XLSX or
 * CSV. #809: a catalog cell is written through `onEditarCatalogo` (the app's catalog operation and
 * undo, as the catalog panel), its refusals worded here per reason; ⌘Z in a catalog tab is «Undo last
 * catalog change». The catalog tabs read the live catalog (`catalogo`), so an edit shows at once.
 * #810: the `Elements` rows of the canvas process are written through `lienzo` (`tablaElementos.ts`:
 * the Properties panel's writers inside one `escritor.lote`, one canvas command); ⌘Z there is the
 * canvas's, and the rows of the canvas process are read again on each change of its `revision`.
 * #811: a bulk change (paste, fill down, clear, one text into all selected cells) goes through the
 * same paths with all its cells: one `applyCatalogEdits` call in a catalog tab (one undo entry), one
 * `escritor.lote` in `Elements` (one ⌘Z). Every cell is checked first; one refusal writes nothing and
 * every refused cell is listed. A name cell (`<key>.name`) is never parsed from a paste (RM-03 § 10).
 * #812: after `attributes`, one column per extended attribute definition (#509) of the canvas
 * process (`attribute:<definition id>`), read live from the canvas on each change of its `revision`;
 * written through the same paths (`edicionDeCelda` → `escribirEdicion` → `escribirValor`). They are
 * the view's own columns: the exports carry the engine's columns only, as before.
 * #881: one tab per catalog type. A list of ids is picked by name (`CeldaLista`), a token from a
 * native select, a boolean is a checkbox. A risk's assessment and the JSON lists are read-only here
 * (the panel's forms set them); JSON lists read as words.
 *
 * A modal `<dialog>` opened from the File menu and ⌘K (`App.tsx`), as `RaciView`: the browser
 * traps the focus and closes on Esc, and closing puts the focus back where it was. The data is the
 * engine's — `catalogTable` per type, `repositoryElementTable` for the elements — over the document
 * `leer` gives (the canvas process read live). The UI only labels the engine's column keys.
 *
 * The exports go through the engine's table writers given the projection: `catalogTableCsv` and
 * `catalogTableWorkbook` (#820) take any columns and rows, so they also write the element table's
 * projection, its cells as `elementTableCells` (#821) flattens them; with every column shown and no
 * filter that is byte for byte what `elementTableCsv`/`elementTableWorkbook` write. On screen an id
 * cell shows `formatIdListCell` (QA of #870), which differs from the export only for an id outside
 * the id grammar (shown as a JSON array, so editing it reads the same ids back).
 */
import { categoryOf, formatIdListCell, parseIdListCell, REF_KINDS, validateAttributeValue, type AttributeDefinition, type AttributeValue, type ElementCategory } from '@lila-modeler/engine/bpmn';
import {
  applyCatalogEdits, CATALOG_TABLE_COLUMNS, CATALOG_TABLE_TYPES, catalogColumns, catalogTable, CONTROL_TOKENS, formatCatalogCell, isEditableCatalogObject, processesOf, catalogTableCsv, catalogTableWorkbook, elementTableCells, elementTableColumns, formatVersionOf, isKnownCatalogType, isSilentWhenAbsent, KPI_TOKENS,
  expectedTypeOf, parseEntryLines, REFERENCE_FIELDS, refOfEntry, repositoryElementTable,
  type CatalogColumn, type CatalogEdit, type ElementRefs, type CatalogEditRefusal, type CatalogEditsResult, type CatalogObject, type CatalogTable, type ElementRow, type KnownCatalogType,
  type PlannedRow, type ProjectDocument, type RepositoryElementTable, type TableExportReport,
} from '@lila-modeler/engine/project';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { pickerOptions, type PickerOption } from './catalogPicker';
import { externalText, isPanelType, repeatsName, unitDescendants } from './catalogo';
import { CeldaLista } from './CeldaLista';
import { CeldaReferencia, type OpcionReferencia } from './CeldaReferencia';
import { leerDefiniciones } from './atributos';
import { retenerGuardado, saltosMezclados } from './edicionEnCurso';
import { DataTable, plegar, type CommitResult, type DataCell, type DataColumn, type DataTableView, type EditorProps, type PeticionLote, type RechazoLote, type ResultadoLote } from './DataTable';
import { ImportarCatalogo, type ResultadoImportacion } from './ImportarCatalogo';
import { strings, useStrings } from './i18n';
import type { ElementoLienzo, Escritor } from './PropertiesPanel';
import type { AlcanceRaci } from './RaciView';
import {
  caracterNoXml, celdaElemento, conValor, edicionDeCelda, escribirEdicion, idsActuales, leerElemento, PREFIJO_ATRIBUTO, textoAtributo, tipoConocido, tipoEsperado, valoresAtributo,
  type EstadoElemento, type RechazoElemento,
} from './tablaElementos';

type Pestana = string;
const ELEMENTOS = 'elements';

/**
 * #881: the columns of a risk's assessment (RM-03 § 6.1). The engine's table takes them one cell at
 * a time, but one typed cell cannot be a complete assessment: read-only here, set in the risk form.
 */
const EVALUACION: ReadonlySet<string> = new Set(['scaleRef', 'scaleRef.name', 'inherentLikelihood', 'inherentImpact', 'residualLikelihood', 'residualImpact', 'assessedOn']);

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
   * #811: a bulk change gives all its cells in one call.
   */
  onEditarCatalogo?: ((ediciones: readonly CatalogEdit[]) => Promise<CatalogEditsResult | null>) | undefined;
  /** #809: «Undo last catalog change» has an entry, and runs it (⌘Z in a catalog tab). */
  puedeDeshacerCatalogo?: boolean | undefined;
  /** Answers whether the change was undone (it may be refused, or the file be busy). */
  onDeshacerCatalogo?: (() => boolean | Promise<boolean>) | undefined;
  /** #810: the process on the canvas; with it, the `Elements` cells of that process are written. */
  lienzo?: LienzoTabla | undefined;
  onCerrar: () => void;
}

/** #810: what the `Elements` tab writes the canvas process through. */
export interface LienzoTabla {
  /** Goes up on every change of the canvas model (`commandStack.changed`): the rows of the canvas process are read again. */
  readonly revision: number;
  /** #1043: goes up when a document is put on the canvas (a reload from disk). */
  readonly carga?: number;
  /** #1043: a file operation is running (a reload may load two processes, one after the other): the rows are read after it. */
  readonly ocupado?: boolean;
  /** The canvas element whose id is `id` in the exported XML (`originalIds`). */
  elemento: (id: string) => ElementoLienzo | undefined;
  /** The canvas's `modeling`, `bpmnFactory` and `lote`; `null` when there is no canvas. */
  escritor: () => Escritor | null;
  /** The canvas's ⌘Z and ⇧⌘Z: whether there was a step to undo or redo. */
  deshacer: () => boolean;
  rehacer: () => boolean;
}

interface FilaCatalogo { readonly cells: readonly DataCell[] }
interface FilaElemento { readonly row: ElementRow; readonly cells: readonly (string | null)[] }

/** #812: the canvas process's attribute definitions, and each of its rows' category and values, read live. */
interface AtributosLeidos {
  readonly definiciones: readonly AttributeDefinition[];
  readonly porId: ReadonlyMap<string, AttributeDefinition>;
  readonly filas: ReadonlyMap<string, { readonly categoria: ElementCategory | undefined; readonly valores: readonly AttributeValue[] }>;
}

/** #812: a date attribute's editor: the text (`YYYY-MM-DD`, checked on commit) and a date picker that fills it. */
function editorFecha(p: EditorProps, elegir: string, pista: string): React.JSX.Element {
  const valida = p.value !== '' && validateAttributeValue({ type: 'date' }, p.value) === null;
  return (
    <span className="tabla-fecha">
      <input type="text" className="tabla-editor" inputMode="numeric" placeholder={pista} value={p.value} readOnly={p.busy}
        aria-invalid={p.invalid ? true : undefined} aria-describedby={p.describedBy} aria-label={p.label} ref={p.focusRef}
        onChange={(e) => p.onChange(e.target.value)} />
      <input type="date" tabIndex={-1} aria-label={elegir} value={valida ? p.value : ''} disabled={p.busy}
        onChange={(e) => { if (e.target.value !== '') p.onChange(e.target.value); }} />
    </span>
  );
}

/**
 * #881: a boolean cell's editor. The edit's text is the cell's (`TRUE` or empty); Space typed on the
 * cell toggles it at once, any other character leaves it as it is.
 */
function CeldaBooleana({ editor, actual }: { readonly editor: EditorProps; readonly actual: string }): React.JSX.Element {
  useEffect(() => {
    if (editor.value !== actual) editor.onChange(editor.value !== ' ' ? actual : actual === 'TRUE' ? '' : 'TRUE');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <input type="checkbox" className="tabla-editor" checked={editor.value === 'TRUE'} aria-label={editor.label}
    aria-invalid={editor.invalid ? true : undefined} aria-describedby={editor.describedBy} ref={editor.focusRef}
    onChange={(e) => { if (!editor.busy) editor.onChange(e.target.checked ? 'TRUE' : ''); }} />;
}

/**
 * #881: a token cell's editor (RM-03 § 4.6): a native select of the translated labels that writes
 * the token. A typed letter picks the first label that starts with it, else leaves the cell as it is.
 */
function CeldaOpcion({ editor, actual, opciones, ninguno }: {
  readonly editor: EditorProps; readonly actual: string;
  readonly opciones: readonly (readonly [token: string, label: string])[]; readonly ninguno: string;
}): React.JSX.Element {
  const conocida = (v: string): boolean => v === '' || opciones.some(([token]) => token === v);
  useEffect(() => {
    if (editor.value === actual || conocida(editor.value)) return;
    const aguja = plegar(editor.value.trim());
    editor.onChange((aguja === '' ? undefined : opciones.find(([, label]) => plegar(label).startsWith(aguja))?.[0]) ?? actual);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <select className="tabla-editor" value={conocida(editor.value) ? editor.value : actual} aria-label={editor.label}
      aria-invalid={editor.invalid ? true : undefined} aria-describedby={editor.describedBy} ref={editor.focusRef}
      onChange={(e) => { if (!editor.busy) editor.onChange(e.target.value); }}>
      <option value="">{ninguno}</option>
      {opciones.map(([token, label]) => <option key={token} value={token}>{label}</option>)}
    </select>
  );
}

/** The tokens of an enum column of `type`, or `undefined`: the engine's, never a list of the app's. */
function tokensDe(type: string, key: string): readonly string[] | undefined {
  const tokens: Readonly<Record<string, readonly string[]>> = type === 'kpi' ? KPI_TOKENS : CONTROL_TOKENS;
  return Object.hasOwn(tokens, key) ? tokens[key] : undefined;
}

/** The label of a column key; a key this build does not name reads as itself. */
function etiqueta(S: ReturnType<typeof useStrings>, key: string): string {
  const C = S.tablas.encabezados;
  return Object.hasOwn(C, key) ? C[key as keyof typeof C] : key;
}

/** The element columns the diagram owns (#807): shown, never edited in the table. */
const DEL_DIAGRAMA = new Set(['process', 'id', 'type', 'lane', 'subprocess', 'calls', 'next', 'uses', 'uses.name', 'makes', 'makes.name']);
/** The multi-line columns (#807): edited in a textarea. */
const MULTILINEA = new Set(['description', 'documentation', 'dataFields', 'relatesTo']);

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

/** #810: the rows of the canvas process as last read, and the repository's process order. */
interface ProcesoLeido { readonly slug: string; readonly orden: readonly string[]; readonly tabla: RepositoryElementTable }

/** #810: `tabla` with the rows (and the unreadable entry) of `propio.slug` replaced by `propio.tabla`'s, in repository order. */
function conProceso(tabla: RepositoryElementTable, propio: ProcesoLeido): RepositoryElementTable {
  const porProceso = new Map<string, ElementRow[]>();
  for (const row of tabla.rows) {
    if (row.process === propio.slug) continue;
    let lista = porProceso.get(row.process);
    if (lista === undefined) porProceso.set(row.process, (lista = []));
    lista.push(row);
  }
  const rows: ElementRow[] = [];
  for (const slug of propio.orden) {
    if (slug === propio.slug) rows.push(...propio.tabla.rows);
    else rows.push(...porProceso.get(slug) ?? []);
    porProceso.delete(slug);
  }
  for (const resto of porProceso.values()) rows.push(...resto);
  const posicion = (slug: string): number => { const i = propio.orden.indexOf(slug); return i < 0 ? propio.orden.length : i; };
  const unreadable = [...tabla.unreadable.filter((u) => u.slug !== propio.slug), ...propio.tabla.unreadable]
    .sort((a, b) => posicion(a.slug) - posicion(b.slug));
  return { ...tabla, columns: elementTableColumns(rows), rows, unreadable };
}

/** The id-list columns of an element row. */
const IDS_DE_LISTA: ReadonlySet<string> = new Set<string>(['R', 'A', 'C', 'I', ...REF_KINDS]);

/** The reference cells of a row and the reference kind their ids are of. */
const CLAVES_REF: readonly (readonly [keyof ElementRow & string, 'responsibility' | (typeof REF_KINDS)[number]])[] = [
  ...(['R', 'A', 'C', 'I'] as const).map((k) => [k, 'responsibility'] as const),
  ...REF_KINDS.map((k) => [k, k] as const),
];

/**
 * #810 (the gap #809 left): the names of the reference cells from `catalogo`, as `elementTable`
 * names them (`[id]` when unresolved), so a catalog rename shows in the rows read before it. The
 * same table when nothing changes.
 */
function conNombres(tabla: RepositoryElementTable, catalogo: readonly CatalogObject[]): RepositoryElementTable {
  const porTipo = new Map<string, Map<string, string>>();
  for (const o of catalogo) {
    let deTipo = porTipo.get(o.type);
    if (deTipo === undefined) porTipo.set(o.type, (deTipo = new Map()));
    if (!deTipo.has(o.id)) deTipo.set(o.id, o.name);
  }
  let alguna = false;
  const rows = tabla.rows.map((row) => {
    let nueva: Record<string, ElementRefs> | null = null;
    for (const [key, kind] of CLAVES_REF) {
      const refs = row[key] as ElementRefs;
      const type = expectedTypeOf({ kind })!;
      const deTipo = porTipo.get(type);
      if (refs.ids.length === 0 || (deTipo === undefined && isSilentWhenAbsent(type))) continue;
      const names = refs.ids.map((id) => deTipo?.get(id) ?? `[${id}]`);
      if (names.every((n, i) => n === refs.names[i])) continue;
      (nueva ??= {})[key] = { ids: refs.ids, names };
    }
    // `uses` and `makes` (RM-08 § 11): each id says its type, and an unknown one is in no map.
    for (const list of ['uses', 'makes'] as const) {
      const refs = row[list];
      if (refs === undefined) continue;
      const names = refs.ids.map((id) => {
        const at = id.indexOf('/');
        const type = id.slice(0, at);
        const deTipo = type === 'product' || type === 'data-entity' ? porTipo.get(type) : undefined;
        return deTipo?.get(id.slice(at + 1)) ?? `[${id}]`;
      });
      if (names.every((n, i) => n === refs.names[i])) continue;
      (nueva ??= {})[list] = { ids: refs.ids, names };
    }
    if (nueva === null) return row;
    alguna = true;
    return { ...row, ...nueva };
  });
  return alguna ? { ...tabla, rows } : tabla;
}

export function TablesView({
  leer, mostrarIds, avisoDeTipo: aviso = avisoDeTipo, onExportar, onAbrirObjeto, onIr, onLeerComoTexto, onImportar, editable, onCommit,
  catalogo: catalogoVivo, onEditarCatalogo, puedeDeshacerCatalogo = false, onDeshacerCatalogo, lienzo, onCerrar,
}: Props): React.JSX.Element {
  const S = useStrings();
  const T = S.tablas;
  const dialogo = useRef<HTMLDialogElement>(null);
  const primero = useRef<HTMLButtonElement>(null);
  // Captured on the first render, before `showModal` moves the focus into the dialog.
  const previo = useRef(document.activeElement as HTMLElement | null);
  const base = useId();
  const [pestana, setPestana] = useState<Pestana>(CATALOG_TABLE_TYPES[0]!);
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
  /** The hold's sentence leaves the live region once the edit it was about is saved or discarded. */
  const alPendiente = (t: string | null): void => {
    const antes = pendiente.current;
    pendiente.current = t;
    if (t === null && antes !== null) {
      setVivo((v) => (v.replace(/\u00a0$/, '') === antes ? '' : v));
      setInforme((v) => (v === antes ? null : v));
    }
  };
  /** Told in view and in the live region. */
  const decir = (t: string): void => { setInforme(t); anunciar(t); };
  /**
   * #1043: an open edit with typed text holds what would lose it, cover it or leave it out (a save, an
   * export, the close, an import): says so in view and goes back to the editor; Enter saves, Esc discards.
   */
  function retener(despejar?: () => void): boolean {
    const t = pendiente.current;
    if (t === null) return false;
    despejar?.();
    decir(t);
    const d = dialogo.current;
    const campo = d?.querySelector<HTMLElement>('.tabla-editor');
    campo?.focus();
    // Another modal on top (Settings, About) makes the cell inert: the tables go above it.
    if (d && campo && document.activeElement !== campo) {
      d.close();
      d.showModal();
      campo.focus();
    }
    // It may have the focus already, scrolled out of view.
    campo?.scrollIntoView?.({ block: 'nearest' });
    return true;
  }
  useEffect(() => retenerGuardado(retener), []); // eslint-disable-line react-hooks/exhaustive-deps
  /** #825: the import dialog is open over the view. */
  const [importando, setImportando] = useState(false);
  const botonImportar = useRef<HTMLButtonElement>(null);
  // The element table: read the first time its tab is open in a scope, then kept for this opening;
  // a result that comes after the scope or tab changed, or after the view closed, is dropped.
  const leidas = useRef(new Map<AlcanceRaci, RepositoryElementTable>());
  const montada = useRef(true);
  /** #810: the canvas process as last read again after a change; spliced into each table read later. */
  const propioLeido = useRef<ProcesoLeido | null>(null);
  const lecturas = useRef(0);
  /** #1043: the canvas load (`lienzo.carga`) the rows of the canvas process were read from. */
  const cargaLeida = useRef(lienzo?.carga);
  /** Takes `l` as the only reading: nothing read before it is shown or written. */
  function tomar(l: NonNullable<typeof leido>): void {
    leidas.current = new Map();
    propioLeido.current = null;
    cargaLeida.current = lienzo?.carga;
    setElementos(null);
    setLeido(l);
  }
  /** #810: reads the canvas process again (its rows only) and splices them into the tables kept for this opening. */
  async function releerLienzo(): Promise<void> {
    const n = ++lecturas.current;
    try {
      const l = await leer();
      if (!montada.current || n !== lecturas.current) return;
      // #1043: another process is on the canvas (a reload took the other one away): its rows and open cell go.
      if (l.enLienzo !== leido?.enLienzo) {
        if (dialogo.current?.querySelector('.tabla-datos')?.contains(document.activeElement)) dialogo.current.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
        tomar(l);
        setError(null);
        return;
      }
      const tabla = await repositoryElementTable(l.documento, { processes: [l.enLienzo] });
      if (!montada.current || n !== lecturas.current) return;
      const propio = { slug: l.enLienzo, orden: processesOf(l.documento).map((p) => p.slug), tabla };
      propioLeido.current = propio;
      cargaLeida.current = lienzo?.carga;
      const nuevas = new Map<RepositoryElementTable, RepositoryElementTable>();
      for (const [a, t] of leidas.current) {
        const u = conProceso(t, propio);
        nuevas.set(t, u);
        leidas.current.set(a, u);
      }
      setElementos((antes) => (antes === null ? null : nuevas.get(antes) ?? antes));
      setError(null); // #1043: a read crossed by a reload fails; this one came after it.
    } catch (e) {
      if (montada.current) setError(e instanceof Error ? e.message : String(e));
    }
  }
  /** Reads the repository; again after an import (#825), when the kept element tables are dropped too. */
  function releer(): void {
    leer().then((l) => { if (montada.current) tomar(l); }, (e: unknown) => { if (montada.current) setError(e instanceof Error ? e.message : String(e)); });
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
    const destino = leidas.current;
    // #824 (N1): the read is one long task; let «Reading the processes…» paint before it starts.
    new Promise<void>((listo) => { requestAnimationFrame(() => { setTimeout(listo, 0); }); })
      .then(() => (vigente ? repositoryElementTable(leido.documento, alcance === 'proceso' ? { processes: [leido.enLienzo] } : {}) : null))
      .then((leida) => {
        if (leida === null) return;
        // #810: read before the last change of the canvas process: its rows as read after it.
        const t = propioLeido.current === null ? leida : conProceso(leida, propioLeido.current);
        destino.set(alcance, t);
        if (vigente) setElementos(t);
      }, (e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : String(e)); });
    return () => { vigente = false; };
  }, [leido, alcance, enElementos]);

  // #810: every change of the canvas model (a commit here, ⌘Z, a catalog change that rewrites it) reads its rows again.
  // #1043: and so does a reload from disk, which starts `revision` again.
  const revisionLienzo = lienzo && `${lienzo.carga ?? 0}/${lienzo.revision}`;
  const revisionVista = useRef(revisionLienzo);
  useEffect(() => {
    if (lienzo?.ocupado === true || revisionVista.current === revisionLienzo) return;
    revisionVista.current = revisionLienzo;
    void releerLienzo();
  }, [revisionLienzo, lienzo?.ocupado]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Closes and puts the focus back where it was. Opened from the File menu, that was an entry the
   * menu has hidden by now: the focus goes to the menu's own button instead.
   */
  function cerrar(): boolean {
    if (retener()) return false; // QA of #869.
    dialogo.current?.close();
    const menu = previo.current?.closest('details:not([open])');
    (menu?.querySelector<HTMLElement>(':scope > summary') ?? previo.current)?.focus?.();
    onCerrar();
    return true;
  }

  /** #809: the repository read, with the catalog as the app holds it now. */
  const documento = useMemo(() => (leido === null ? null
    : catalogoVivo === undefined || catalogoVivo === leido.documento.catalog ? leido.documento : { ...leido.documento, catalog: catalogoVivo }), [leido, catalogoVivo]);
  // A repository without a catalog (version 1 or 2): the catalog tabs have only their header.
  const conCatalogo = documento !== null && formatVersionOf(documento) === 3;
  const tablas = useMemo(() => {
    const porTipo = new Map<string, CatalogTable>();
    if (documento !== null) for (const type of CATALOG_TABLE_TYPES) porTipo.set(type, catalogTable(documento, type));
    return porTipo;
  }, [documento]);

  const pestanas: Pestana[] = [...CATALOG_TABLE_TYPES, ELEMENTOS];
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
    if (retener()) return;
    // #812: the view's own columns (the attributes) are not exported: the engine's `attributes` column carries them.
    const exportadas = view.columns.filter((c) => columnas.has(c.key));
    const keys = exportadas.map((c) => c.key);
    const celdas = (r: Fila): DataCell[] => exportadas.map((c) => r.cells[columnas.get(c.key)!] ?? null);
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
    // #881 (RM-03 § 4.3): an export with persons says that personal data went into the file.
    const personas = type === 'person' ? T.exportadoConPersonas(S.catalogo.panel.datosPersonales) : null;
    if (report.lossy.length === 0 && report.tooLong.length === 0) { setInforme(personas); return; }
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
    const etiquetas = new Map(exportadas.map((c) => [c.key, c.label] as const));
    const nombreDe = (i: number): string => (i < view.rows.length ? nombrar(view.rows[i]!) : recortar(ilegibles[i - view.rows.length]?.slug ?? ''));
    setInforme([personas, textoInforme(S, porFila, nombreDe, (key) => etiquetas.get(key) ?? key)].filter((t) => t !== null).join(' ') || null);
  }
  /** How a report names a row: its name (its id when it has none; both with Advanced on), cut. */
  const nombreDeFila = (name: DataCell, id: DataCell): string => {
    const n = name === null || name === undefined ? '' : String(name);
    const i = id === null || id === undefined ? '' : String(id);
    return recortar(n === '' ? i : mostrarIds && i !== '' && i !== n ? `${n} [${i}]` : n);
  };
  const nombresProceso = useMemo(() => new Map(leido === null ? [] : processesOf(leido.documento).map((p) => [p.slug, p.name] as const)), [leido]);
  const nombresPorId = useMemo(() => new Map(leido === null ? [] : processesOf(leido.documento).map((p) => [p.id, p.name] as const)), [leido]);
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
    const v = i === undefined ? null : row.cells[i] ?? null;
    // As the engine writes a boolean cell, so what is copied reads back (the export keeps the boolean).
    return typeof v === 'boolean' ? (v ? 'TRUE' : '') : v;
  }, [columnasCatalogo]);
  const filasCatalogo = useMemo(() => (catalogo?.rows ?? []).map((cells): FilaCatalogo => ({ cells })), [catalogo]);

  /**
   * #812: the attributes of the canvas process, read from the canvas when the rows or the canvas
   * change (`revision` goes up on `commandStack.changed`: an undo can change the definitions too).
   * The definitions are found from any element of the process (`leerDefiniciones` climbs to the root).
   */
  const atributos = useMemo((): AtributosLeidos | null => {
    if (lienzo === undefined || elementos === null || leido === null) return null;
    let alguno: ElementoLienzo | undefined;
    const filas = new Map<string, { categoria: ElementCategory | undefined; valores: readonly AttributeValue[] }>();
    for (const row of elementos.rows) {
      if (row.process !== leido.enLienzo) continue;
      const el = lienzo.elemento(row.id);
      if (el === undefined) continue;
      alguno ??= el;
      filas.set(row.id, { categoria: categoryOf(el.businessObject.$type), valores: leerElemento(el).attributes });
    }
    if (alguno === undefined) return null;
    const definiciones = leerDefiniciones(alguno);
    return { definiciones, porId: new Map(definiciones.map((d) => [d.id, d] as const)), filas };
  }, [elementos, leido, lienzo?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  /** #812: the definition of an attribute column, and what the canvas holds for a row (only the canvas process's rows). */
  const definicionDe = (key: string): AttributeDefinition | undefined =>
    (key.startsWith(PREFIJO_ATRIBUTO) ? atributos?.porId.get(key.slice(PREFIJO_ATRIBUTO.length)) : undefined);
  const atributosDeFila = (fila: FilaElemento) => (leido !== null && fila.row.process === leido.enLienzo ? atributos?.filas.get(fila.row.id) : undefined);

  const columnasElementos = useMemo(() => {
    const keys = elementos?.columns ?? [];
    const referencias = new Set(keys.filter((key) => keys.includes(`${key}.name`)));
    const kind = (key: string): string => (key === 'id' ? 'id' : referencias.has(key) ? 'reference' : key.endsWith('.name') && referencias.has(key.slice(0, -5)) ? 'companion' : 'text');
    // #810: without a catalog (version 1 or 2) the written id cells are the only way in: shown without Advanced.
    const idsEscritos = lienzo !== undefined && !conCatalogo;
    const columnas = keys
      .filter((key) => mostrarIds || (kind(key) !== 'id' && kind(key) !== 'reference') || (idsEscritos && kind(key) === 'reference' && celdaElemento(key) !== null))
      .map((key): DataColumn => ({ key, label: etiqueta(S, key), kind: kind(key), defaultVisible: true, ...(MULTILINEA.has(key) ? { multiline: true } : {}) }));
    // #812: one column per definition, after `attributes`, headed by its name; its id too with Advanced,
    // or when the name is another column's (names are free text: `Name`, or two names told apart by case).
    const defs = atributos?.definiciones ?? [];
    const plegado = (t: string): string => t.trim().toLowerCase();
    const usadas = new Map<string, number>();
    for (const t of [...columnas.map((c) => c.label), ...defs.map((d) => d.name || d.id)]) usadas.set(plegado(t), (usadas.get(plegado(t)) ?? 0) + 1);
    const deAtributos = defs.map((d): DataColumn => {
      const nombre = d.name === '' ? d.id : d.name;
      const conId = nombre !== d.id && (mostrarIds || (usadas.get(plegado(nombre)) ?? 0) > 1);
      return { key: `${PREFIJO_ATRIBUTO}${d.id}`, label: conId ? `${nombre} [${d.id}]` : nombre, kind: 'attribute', defaultVisible: true,
        ...(d.type === 'number' ? { align: 'end' as const } : {}) };
    });
    return { columnas: [...columnas, ...deAtributos], indice: new Map(keys.map((key, i) => [key, i] as const)) };
  }, [elementos, mostrarIds, S, lienzo !== undefined, conCatalogo, atributos]); // eslint-disable-line react-hooks/exhaustive-deps
  const filasElementos = useMemo(() => {
    if (elementos === null) return [];
    const tabla = conCatalogo && catalogoVivo !== undefined ? conNombres(elementos, catalogoVivo) : elementos;
    const cells = elementTableCells(tabla);
    return tabla.rows.map((row, i): FilaElemento => ({ row, cells: cells[i]! }));
  }, [elementos, conCatalogo, catalogoVivo]);
  const valorElemento = useCallback((fila: FilaElemento, key: string): DataCell => {
    // An id cell shows (and F2 starts from) the id-list cell format, which reads back to the same ids
    // whatever they hold (QA of #870: `z;w` joined by `; ` came back as two ids).
    if (IDS_DE_LISTA.has(key)) {
      const ids = (fila.row[key as 'R'] as ElementRefs).ids;
      return ids.length === 0 ? null : formatIdListCell(ids);
    }
    const i = columnasElementos.indice.get(key);
    if (i !== undefined) return fila.cells[i] ?? null;
    // #812: an attribute cell is the element's own values (its default is shown, never written by a copy or a fill).
    if (!key.startsWith(PREFIJO_ATRIBUTO) || leido === null || fila.row.process !== leido.enLienzo) return null;
    const f = atributos?.filas.get(fila.row.id);
    return f === undefined ? null : textoAtributo(f.valores, key.slice(PREFIJO_ATRIBUTO.length));
  }, [columnasElementos, atributos, leido]);

  const nota = pestana !== ELEMENTOS ? aviso(pestana) : null;

  /** #809: the catalog cells are written through the app's catalog operation. */
  const editaCatalogo = onEditarCatalogo !== undefined && conCatalogo;
  /** A known type is read-only for a field it holds; only an unknown one is «from a newer version» (RM-03 § 12). */
  const soloLectura = (t: string, id: string): string => (isKnownCatalogType(t) ? S.catalogo.panel.soloLecturaCampo(t, id) : S.catalogo.panel.soloLectura(t));
  /** #881: the objects this build cannot change (RM-03 § 2.6), by `<type>/<id>`. */
  const noEditables = useMemo(() => new Set((documento?.catalog ?? []).filter((o) => !isEditableCatalogObject(o)).map((o) => `${o.type}/${o.id}`)), [documento]);
  /** #807: why a catalog cell is not edited in the table (RM-03 § 2.6, RM-04). */
  const razonCatalogo = (row: FilaCatalogo, column: DataColumn): string | null => {
    const key = column.key;
    if (key === 'id' || key === 'revision') return S.tabla.identidad;
    const id = String(valorCatalogo(row, 'id'));
    if (catalogo !== undefined && noEditables.has(`${catalogo.type}/${id}`)) return soloLectura(catalogo.type, id);
    if (catalogo?.type === 'risk' && EVALUACION.has(key)) return S.tabla.evaluacionEnFormulario;
    if (key === 'poolLinks') return S.tabla.poolsEnFormulario;
    if (catalogo?.type === 'risk-scale' && column.kind === 'json' && key !== 'attributes') return S.tabla.escalaEnFormulario;
    if (column.kind === 'companion') return editaCatalogo && !esRelaciones(catalogo?.type ?? '', key.slice(0, -'.name'.length)) ? null : S.tabla.mostradoDe(key.slice(0, -'.name'.length));
    if (column.kind === 'attachmentName' || column.kind === 'attachmentSize') return S.tabla.adjuntoEnPanel;
    if (key === 'attributes') return S.tabla.atributosEnPanel;
    return null;
  };
  /** #807: only the canvas process is edited here (its ⌘Z is the canvas's); the diagram's own columns never are. */
  const razonElemento = (fila: FilaElemento, column: DataColumn): string | null => {
    if (leido !== null && fila.row.process !== leido.enLienzo) return S.tabla.abrirParaEditar(nombresProceso.get(fila.row.process) ?? fila.row.process);
    if (DEL_DIAGRAMA.has(column.key)) return S.tabla.delDiagrama;
    // #810: risk, control and KPI references are picked in Properties (#798); attributes have their own columns (#812).
    const ref = column.key.endsWith('.name') ? column.key.slice(0, -'.name'.length) : column.key;
    if (ref === 'riskRef' || ref === 'controlRef' || ref === 'kpiRef') return S.tabla.enPropiedades;
    if (column.key === 'attributes') return S.tabla.enColumnasAtributo;
    if (lienzo !== undefined && !conCatalogo && column.kind === 'companion') return S.tabla.idsSinCatalogo;
    // #812: a type this build does not know is shown, not written; another element type's cell is greyed and says why.
    const definicion = definicionDe(column.key);
    if (definicion !== undefined) {
      if (!tipoConocido(definicion)) return S.tabla.tipoDesconocido(definicion.type);
      const f = atributosDeFila(fila);
      if (f === undefined) return S.tabla.motivo.sinElemento;
      if (f.categoria !== definicion.appliesTo) return f.categoria === undefined ? S.tabla.noAplica : S.tabla.noAplicaA(S.tabla.categorias[f.categoria]);
      // #1043: one cell writes one value: over several it would drop all but that one.
      const propios = f.valores.filter((v) => v.ref === definicion.id);
      if (propios.length > 1) return S.atributos.varios(propios.length);
      if (saltosMezclados(propios[0]?.value ?? '')) return S.atributos.saltosMezclados;
    }
    return null;
  };
  /** #812: an attribute cell of a row of another element type than the definition's (ADONIS's grey cells). */
  const noAplicaAtributo = (fila: FilaElemento, column: DataColumn): boolean => {
    const definicion = definicionDe(column.key);
    const f = definicion === undefined ? undefined : atributosDeFila(fila);
    return f !== undefined && f.categoria !== definicion!.appliesTo;
  };

  /** #810: a refusal of an `Elements` cell in the UI language. */
  function rechazoElemento(r: RechazoElemento): string {
    const M = S.tabla.motivo;
    const tipo = (t: string): string => (Object.hasOwn(S.tabla.tipos, t) ? S.tabla.tipos[t]! : t);
    switch (r.motivo) {
      case 'control': return M.control(r.codigo);
      case 'invalida': return M.listaInvalida;
      case 'repetida': return M.repetida(tipo(r.tipo), r.id);
      case 'sin-referencia': return r.encontrado === undefined ? M.sinReferencia(tipo(r.tipo), r.id) : M.sinReferenciaOtroTipo(tipo(r.tipo), r.id, tipo(r.encontrado));
      case 'atributo': return S.atributos.problemas[r.problema];
      case 'varios': return M.variosValores;
      case 'tiene-varios': return S.atributos.varios(r.n);
    }
  }
  /** #1043: a row is written only to the process and the canvas load it was read from: its element, or why there is none. */
  function elementoDe(fila: FilaElemento): ElementoLienzo | string {
    if (fila.row.process !== leido?.enLienzo || cargaLeida.current !== lienzo?.carga) return S.tabla.motivo.otraLectura;
    return lienzo?.elemento(fila.row.id) ?? S.tabla.motivo.sinElemento;
  }
  /**
   * #810: one `Elements` cell of the canvas process committed (RM-03 § 10): the element's new value
   * built from what it holds now (`tablaElementos.ts`), checked, and — when it differs — written with
   * the Properties panel's writers as one canvas command (`escritor.lote`). Equal: no command at all.
   * The rows of the canvas process are read again before answering, so the cell shows it at once.
   */
  async function confirmarElemento(columnKey: string, texto: string, fila: FilaElemento): Promise<CommitResult> {
    const celda = celdaElemento(columnKey, atributos?.porId);
    const escritor = lienzo?.escritor() ?? null;
    const elemento = elementoDe(fila);
    if (typeof elemento === 'string') return { refused: elemento };
    if (celda === null || escritor === null) return { refused: S.tabla.motivo.sinElemento };
    const estado = leerElemento(elemento);
    const nombre = (n: string): string => (n === '' ? fila.row.id : n);
    // A list picker whose picks did not change hands back the cell's own names: nothing to write.
    if ((celda.campo === 'raci' || celda.campo === 'ref') && celda.nombres && texto === actualesLista(fila, columnKey).map((a) => a.nombre).join('; ')) return { ok: true, rowName: nombre(estado.name), unchanged: true };
    const hecha = edicionDeCelda(estado, celda, texto, conCatalogo ? documento?.catalog ?? [] : undefined);
    if ('rechazo' in hecha) return { refused: rechazoElemento(hecha.rechazo) };
    if (!hecha.cambia) return { ok: true, rowName: nombre(estado.name), unchanged: true };
    const escribir = (): void => { escribirEdicion(escritor, elemento, hecha.edit); };
    if (escritor.lote !== undefined) escritor.lote(escribir);
    else escribir();
    await releerLienzo();
    return { ok: true, rowName: nombre(hecha.edit.name ?? estado.name) };
  }
  /** A picker's option; a unit or a role outside the organization says so (#1014). */
  const opcion = (objetos: readonly CatalogObject[], o: PickerOption): OpcionReferencia => {
    const marca = externalText(S.externas, objetos, o.object.type, o.object.id);
    return { id: o.object.id, label: o.label, ...(marca !== undefined ? { marca } : {}) };
  };
  /** #810: what a list companion's picker offers: the objects of the cell's type. */
  const opcionesLista = (columnKey: string): OpcionReferencia[] => {
    const celda = celdaElemento(columnKey);
    const tipo = celda === null ? '' : tipoEsperado(celda);
    if (!isKnownCatalogType(tipo)) return [];
    const objetos = documento?.catalog ?? [];
    return pickerOptions(objetos, tipo as KnownCatalogType).map((o) => opcion(objetos, o));
  };
  const actualesLista = (fila: FilaElemento, columnKey: string): { id: string; nombre: string }[] => {
    const ref = columnKey.slice(0, -'.name'.length);
    const refs = Object.hasOwn(fila.row, ref) ? fila.row[ref as 'R'] : undefined;
    return (refs?.ids ?? []).map((id, i) => ({ id, nombre: refs!.names[i] ?? id }));
  };

  /** #809: the columns of each type's rows, by key (`catalogColumns` of an object it can change): which can be typed into. */
  const columnasDeTipo = useMemo(() => {
    const porTipo = new Map<string, ReadonlyMap<string, CatalogColumn>>();
    for (const o of documento?.catalog ?? []) {
      if (!porTipo.has(o.type) && isEditableCatalogObject(o)) porTipo.set(o.type, new Map(catalogColumns(o).map((c) => [c.key, c] as const)));
    }
    return porTipo;
  }, [documento]);
  /** A cell typed into, or picked (a reference's or a list's name cell, #809, #881). Read-only ones have a reason (`razonCatalogo`). */
  const celdaEditable = (_row: FilaCatalogo, column: DataColumn): boolean => {
    const c = catalogo === undefined ? undefined : columnasDeTipo.get(catalogo.type)?.get(column.key);
    return c !== undefined && (c.editable || (c.reason === 'companion' && (c.field ?? c.listField) !== undefined));
  };
  /** #881: whether `campo` of the tab's type is a list of ids. */
  const esLista = (tipo: string, campo: string): boolean =>
    Object.hasOwn(REFERENCE_FIELDS, tipo) && Object.hasOwn(REFERENCE_FIELDS[tipo]!, campo) && REFERENCE_FIELDS[tipo]![campo]!.many === true;
  /** Whether `campo` is a list of entries with an id and more (`relatesTo`, RM-08 § 3.3): text of its own cell, never a list of ids. */
  function esRelaciones(tipo: string, campo: string): boolean {
    return Object.hasOwn(REFERENCE_FIELDS, tipo) && Object.hasOwn(REFERENCE_FIELDS[tipo]!, campo) && REFERENCE_FIELDS[tipo]![campo]!.many === 'entries';
  }
  /** The ids a `relatesTo` cell names (RM-08 § 4), for its name cell; none for a text that does not read. */
  function idsDeRelaciones(texto: string): { ids: string[] } | { ids?: never } {
    try {
      const entradas = parseEntryLines(texto, 'ref', 'label');
      return Array.isArray(entradas) ? { ids: entradas.map((e) => String((e as { ref?: unknown } | null)?.ref)) } : {};
    } catch {
      return {};
    }
  }
  /** The type a reference field of `tipo` names (RM-01 § 3.1). */
  const destinoDe = (tipo: string, campo: string): string | undefined =>
    (Object.hasOwn(REFERENCE_FIELDS, tipo) && Object.hasOwn(REFERENCE_FIELDS[tipo]!, campo) ? REFERENCE_FIELDS[tipo]![campo]!.type : undefined);
  const textoDe = (row: FilaCatalogo, key: string): string => { const v = valorCatalogo(row, key); return v === null || v === undefined ? '' : String(v); };
  /** What a reference's picker offers (RM-01 § 3.1): the objects of the expected type; for a parent unit, not the unit itself nor one under it. */
  const opcionesDe = (row: FilaCatalogo, campo: string): OpcionReferencia[] => {
    const tipo = catalogo?.type ?? '';
    const destino = Object.hasOwn(REFERENCE_FIELDS, tipo) && Object.hasOwn(REFERENCE_FIELDS[tipo]!, campo) ? REFERENCE_FIELDS[tipo]![campo]!.type : undefined;
    if (destino === undefined || !isKnownCatalogType(destino)) return [];
    const objetos = documento?.catalog ?? [];
    const id = textoDe(row, 'id');
    const actual = textoDe(row, campo);
    const debajo = campo === 'parentRef' ? unitDescendants(objetos, id) : new Set<string>();
    return pickerOptions(objetos, destino as KnownCatalogType)
      .filter((o) => o.object.id === actual || !((o.object.type === tipo && o.object.id === id) || debajo.has(o.object.id)))
      .map((o) => opcion(objetos, o));
  };
  const actualDe = (row: FilaCatalogo, key: string): { id: string; nombre: string } => ({ id: textoDe(row, key.slice(0, -'.name'.length)), nombre: textoDe(row, key) });
  /** #881: the catalog by `<type>/<id>`: a row's object without a scan per cell. */
  const objetosPorClave = useMemo(() => new Map((documento?.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o] as const)), [documento]);
  /** #881: the ids a list holds, each named as its name cell names it, from the object (never from the joined names). */
  const actualesDe = (tipo: string, row: FilaCatalogo, campo: string): { id: string; nombre: string }[] => {
    const objeto = objetosPorClave.get(`${tipo}/${textoDe(row, 'id')}`);
    const lista = objeto !== undefined && Object.hasOwn(objeto, campo) ? objeto[campo] : undefined;
    const ids = Array.isArray(lista) && esRelaciones(tipo, campo) ? lista.map(refOfEntry) : lista;
    // Text entries only: a malformed list (RM-07 § 5) may hold anything, and `String` of an object can throw.
    return Array.isArray(ids) ? ids.filter((x: unknown) => typeof x === 'string').map((x) => ({ id: x, nombre: nombreDeRef(destinoDe(tipo, campo), x) })) : [];
  };

  /** #881: a JSON list cell as text to read (its cell's value stays the JSON, which pastes and filters). */
  function legible(clave: string, valor: string): string | null {
    let lista: unknown;
    try { lista = JSON.parse(valor); } catch { return null; }
    if (!Array.isArray(lista)) return null;
    const textos = lista.map((e: unknown): string | null => {
      if (clave === 'likelihoodLevels' || clave === 'impactLevels') return typeof e === 'string' ? e : null;
      if (typeof e !== 'object' || e === null) return null;
      const o = e as Record<string, unknown>;
      if (clave === 'bands') return typeof o['name'] === 'string' && typeof o['from'] === 'number' ? S.tabla.banda(o['name'], o['from']) : null;
      if (clave !== 'poolLinks' || typeof o['process'] !== 'string' || typeof o['pool'] !== 'string') return null;
      return `${nombresPorId.get(o['process']) ?? o['process']}: ${o['pool']}`;
    });
    return textos.every((t) => t !== null) ? textos.join('; ') : null;
  }
  /** #881: what a catalog cell shows when it is not its value: a boolean, a token or a JSON list, in words. */
  const enPalabras = (row: FilaCatalogo, column: DataColumn): string | null => {
    const valor = textoDe(row, column.key);
    if (column.kind === 'boolean') return valor === 'TRUE' ? S.catalogo.panel.si : valor === '' ? S.catalogo.panel.no : null;
    if (column.kind === 'enum') {
      const etiquetas = Object.hasOwn(S.catalogo.panel.opciones, column.key) ? (S.catalogo.panel.opciones as Record<string, Record<string, string>>)[column.key]! : {};
      return Object.hasOwn(etiquetas, valor) ? etiquetas[valor]! : null;
    }
    return column.kind === 'json' && column.key !== 'attributes' && valor !== '' ? legible(column.key, valor) : null;
  };

  /** #809: a refusal in the UI language, per reason (the engine's English is only the last resort). */
  function motivo(doc: ProjectDocument, r: CatalogEditRefusal, base: number, texto: string): string {
    const M = S.tabla.motivo;
    const P = S.catalogo.panel;
    const objeto = doc.catalog?.find((o) => o.type === r.type && o.id === r.id);
    const destino = Object.hasOwn(REFERENCE_FIELDS, r.type) && Object.hasOwn(REFERENCE_FIELDS[r.type]!, r.key) ? REFERENCE_FIELDS[r.type]![r.key]!.type : undefined;
    const tipo = (t: string): string => (Object.hasOwn(S.tabla.tipos, t) ? S.tabla.tipos[t]! : t);
    if (destino !== undefined && esLista(r.type, r.key)) {
      const leida = parseIdListCell(texto);
      if (r.reason === 'duplicate-reference' && 'refusal' in leida) return M.repetida(tipo(destino), leida.detail);
      if (r.reason === 'invalid') return M.listaInvalida;
      if (r.reason === 'no-reference' && 'ids' in leida) {
        // The ids the list adds that name nothing: those it already holds are never re-checked (RM-03 § 8.2).
        const antes = objeto !== undefined && Object.hasOwn(objeto, r.key) && Array.isArray(objeto[r.key]) ? objeto[r.key] as unknown[] : [];
        return M.sinReferencia(tipo(destino), leida.ids.filter((id) => !nombresCatalogo.has(`${destino}/${id}`) && !antes.includes(id)).join(', '));
      }
    }
    if (destino !== undefined && esRelaciones(r.type, r.key)) {
      if (r.reason === 'duplicate-reference') return M.relacionRepetida;
      if (r.reason === 'no-reference') {
        const antes = new Set(objeto !== undefined && Array.isArray(objeto[r.key]) ? (objeto[r.key] as unknown[]).map(refOfEntry) : []);
        const refs = (parseEntryLines(texto, 'ref', 'label') as unknown[]).map(refOfEntry);
        return M.sinReferencia(tipo(destino), [...new Set(refs)].filter((id) => typeof id === 'string' && !nombresCatalogo.has(`${destino}/${id}`) && !antes.has(id)).join(', '));
      }
      if (r.reason === 'invalid') return M.otro(r.message);
    }
    if (r.reason === 'cell-type' && (r.key === 'head' || r.key === 'key' || r.key === 'external')) return M.noEsBooleano;
    const opciones = tokensDe(r.type, r.key);
    if (r.reason === 'invalid' && opciones !== undefined) return M.noEsOpcion(opciones.join(', '));
    if (r.type === 'kpi' && (r.reason === 'invalid' || r.reason === 'cell-type') && Object.hasOwn(S.kpi.invalido, r.key)) return S.kpi.invalido[r.key as keyof typeof S.kpi.invalido];
    switch (r.reason) {
      case 'revision': return objeto === undefined ? M.noExiste : M.revision(objeto.name, base, objeto.revision);
      case 'invalid':
        if (r.key === 'name') return P.nombreVacio;
        if (r.key === 'url') return P.urlInvalida;
        if (destino !== undefined) return M.noEsId(tipo(destino), etiqueta(S, `${r.key}.name`));
        return M.otro(r.message);
      case 'no-reference': return destino === undefined ? M.otro(r.message) : M.sinReferencia(tipo(destino), texto);
      case 'parent-cycle': return M.ciclo(objeto?.name ?? r.id, doc.catalog?.find((o) => o.type === 'unit' && o.id === texto)?.name ?? texto);
      case 'component-cycle': return M.cicloComponentes;
      case 'self-reference': return M.dependeDeSi(`${r.type}/${r.id}`);
      case 'read-only': return soloLectura(r.type, r.id);
      case 'read-only-column':
        return r.token === 'identity' ? S.tabla.identidad : r.token === 'attachment' ? S.tabla.adjuntoEnPanel
          : r.token === 'edit-in-panel' ? S.tabla.atributosEnPanel : r.token === 'read-only' ? soloLectura(r.type, r.id) : M.otro(r.message);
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
    if (campo !== key && !esLista(tipo, campo) && texto !== '' && !opcionesDe(row, campo).some((o) => o.id === texto)) return { refused: S.tabla.motivo.sinOpcion(texto) };
    const resultado = await onEditarCatalogo!([{ type: tipo, id, baseRevision: base, key: campo, text: campo === 'url' ? texto.trim() : texto }]);
    if (resultado === null) return { refused: S.tabla.motivo.noAplicado };
    const rechazo = resultado.refusals[0];
    if (rechazo !== undefined) return { refused: motivo(resultado.document, rechazo, base, texto), ...(rechazo.reason === 'revision' ? { rebase: true } : {}) };
    const objeto = resultado.document.catalog?.find((o) => o.type === tipo && o.id === id);
    if (objeto === undefined) return { ok: true };
    if (!resultado.changed) return { ok: true, rowName: objeto.name, unchanged: true };
    // A repeated name is a warning, never a refusal (RM-01 § 2.2), shown under the cell as the panel shows it.
    const repetido = campo === 'name' && resultado.changed && repeatsName(resultado.document.catalog ?? [], tipo, objeto.name, id);
    return { ok: true, rowName: objeto.name, ...(repetido ? { warning: S.catalogo.panel.nombreRepetido(isPanelType(tipo) ? S.catalogo.panel.tipo[tipo] : tipo) } : {}) };
  }

  /** #811: the catalog's names by `<type>/<id>`, as the tables name a reference (`[id]` when unresolved). */
  const nombresCatalogo = useMemo(() => new Map((documento?.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o.name] as const)), [documento]);
  const nombreDeRef = (tipo: string | undefined, id: string): string => (tipo === undefined ? undefined : nombresCatalogo.get(`${tipo}/${id}`)) ?? `[${id}]`;

  /**
   * #811: a bulk change of a catalog tab as ONE `applyCatalogEdits` call (#809's path: one undo
   * entry). A pasted name cell is never parsed: it is left out, and counted when it is not the name
   * of the id its row ends with. A fill or a clear of a name cell sets its reference (the top row's
   * id, or none). A pasted cell with a character XML 1.0 cannot hold is refused, as in `Elements`.
   * With any refusal (or `soloComprobar`) nothing is written: the engine is asked for its refusals
   * on the side, so the list has every refused cell.
   */
  async function loteCatalogo(tipo: string, { modo, celdas }: PeticionLote<FilaCatalogo>, soloComprobar: boolean): Promise<ResultadoLote> {
    const rechazos: RechazoLote[] = [];
    const ediciones: CatalogEdit[] = [];
    const donde: { readonly row: string; readonly column: string; readonly texto: string; readonly base: number }[] = [];
    const vistas = new Set<string>();
    let ignoradas = 0;
    // A paste: the id each reference cell gives its row, for the name cell of the same row.
    const pegados = new Map<string, string>();
    if (modo === 'paste') for (const c of celdas) if (c.column.kind === 'reference' || c.column.kind === 'idList' || esRelaciones(tipo, c.column.key)) pegados.set(`${c.rowKey}\u0000${c.column.key}`, c.text.trim());
    for (const c of celdas) {
      const id = textoDe(c.row, 'id');
      const base = Number(valorCatalogo(c.row, 'revision'));
      const companera = c.column.kind === 'companion';
      const campo = companera ? c.column.key.slice(0, -'.name'.length) : c.column.key;
      let texto = c.text;
      if (companera) {
        if (modo === 'paste') {
          const ref = pegados.get(`${c.rowKey}\u0000${campo}`) ?? textoDe(c.row, campo);
          const leida = esLista(tipo, campo) ? parseIdListCell(ref) : esRelaciones(tipo, campo) ? idsDeRelaciones(ref) : null;
          const nombrada = leida === null ? (ref === '' ? '' : nombreDeRef(destinoDe(tipo, campo), ref))
            : 'ids' in leida ? leida.ids.map((x) => nombreDeRef(destinoDe(tipo, campo), x)).join('; ') : '';
          if (c.text !== nombrada) ignoradas += 1;
          continue;
        }
        if (modo === 'fill' || (modo === 'all' && c.origen !== undefined && c.text === textoDe(c.origen, c.column.key))) {
          texto = c.origen === undefined ? '' : textoDe(c.origen, campo);
        } else if (modo === 'all' && !esLista(tipo, campo) && texto !== '' && !opcionesDe(c.row, campo).some((o) => o.id === texto)) {
          rechazos.push({ row: c.rowKey, column: c.column.key, motivo: S.tabla.motivo.sinOpcion(texto) });
          continue;
        }
      }
      const malo = modo === 'paste' ? caracterNoXml(texto) : null;
      if (malo !== null) { rechazos.push({ row: c.rowKey, column: c.column.key, motivo: S.tabla.lote.controlCatalogo(malo) }); continue; }
      // The reference and its name cell, both filled or cleared: the same field, once.
      const clave = `${id}\u0000${campo}`;
      if (vistas.has(clave)) continue;
      vistas.add(clave);
      ediciones.push({ type: tipo, id, baseRevision: base, key: campo, text: campo === 'url' ? texto.trim() : texto });
      donde.push({ row: c.rowKey, column: c.column.key, texto, base });
    }
    const doc = documento;
    if (doc === null) return { noAplicado: S.tabla.lote.noAplicado };
    const deMotor = (r: CatalogEditsResult): RechazoLote[] => r.refusals.map((x) => {
      const d = donde[x.index]!;
      return { row: d.row, column: d.column, motivo: motivo(r.document, x, d.base, d.texto) };
    });
    if (rechazos.length > 0 || soloComprobar) return { rechazos: [...rechazos, ...(ediciones.length === 0 ? [] : deMotor(applyCatalogEdits(doc, ediciones)))] };
    if (ediciones.length === 0) return { escritas: 0, ignoradas };
    const resultado = await onEditarCatalogo!(ediciones);
    if (resultado === null) return { noAplicado: S.tabla.lote.noAplicado };
    if (resultado.refusals.length > 0) return { rechazos: deMotor(resultado) };
    if (!resultado.changed) return { escritas: 0, ignoradas };
    // The cells whose text changed.
    const antes = new Map((doc.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o] as const));
    const despues = new Map((resultado.document.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o] as const));
    let escritas = 0;
    for (const e of ediciones) {
      const a = antes.get(`${e.type}/${e.id}`);
      const d = despues.get(`${e.type}/${e.id}`);
      if (a !== undefined && d !== undefined && formatCatalogCell(a, e.key) !== formatCatalogCell(d, e.key)) escritas += 1;
    }
    return { escritas, ignoradas };
  }

  /**
   * #811: a bulk change of `Elements` as ONE canvas command (#810's path: `escritor.lote`, one ⌘Z).
   * Each cell is built and checked by #810's `edicionDeCelda` against what its element holds after
   * the cells before it, so every refused cell is found (not only the first, as `annotateElements`
   * would). A pasted name cell is never parsed: it is left out, and counted when it is not the names
   * of the ids its row ends with. Cells equal to what the element holds make no `modeling` call; with
   * none left, no command at all.
   */
  async function loteElementos({ modo, celdas }: PeticionLote<FilaElemento>, soloComprobar: boolean): Promise<ResultadoLote> {
    const escritor = lienzo?.escritor() ?? null;
    const catalogo = conCatalogo ? documento?.catalog ?? [] : undefined;
    const definiciones = atributos?.porId;
    const rechazos: RechazoLote[] = [];
    let ignoradas = 0;
    let escritas = 0;
    const idsDeFila = (fila: FilaElemento, ref: string): readonly string[] => (Object.hasOwn(fila.row, ref) ? fila.row[ref as 'R'].ids : []);
    // A paste: the ids each id-list cell gives its row, for the name cell of the same row.
    const pegados = new Map<string, readonly string[]>();
    if (modo === 'paste') {
      for (const c of celdas) {
        const celda = celdaElemento(c.column.key, definiciones);
        if (celda === null || (celda.campo !== 'raci' && celda.campo !== 'ref') || celda.nombres) continue;
        const leida = parseIdListCell(c.text);
        if ('ids' in leida) pegados.set(`${c.rowKey}\u0000${c.column.key}`, leida.ids.map((id) => id.trim()));
      }
    }
    type Edicion = { name?: string; documentation?: string; responsibilities?: EstadoElemento['responsibilities']; refs?: Record<string, readonly string[]>; attributes?: Record<string, string> };
    const porElemento = new Map<string, { readonly elemento: NonNullable<ReturnType<LienzoTabla['elemento']>>; estado: EstadoElemento; readonly edit: Edicion }>();
    for (const c of celdas) {
      const celda = celdaElemento(c.column.key, definiciones);
      const elemento = elementoDe(c.row);
      if (typeof elemento === 'string') { rechazos.push({ row: c.rowKey, column: c.column.key, motivo: elemento }); continue; }
      if (celda === null || escritor === null) { rechazos.push({ row: c.rowKey, column: c.column.key, motivo: S.tabla.motivo.sinElemento }); continue; }
      let p = porElemento.get(c.row.row.id);
      if (p === undefined) porElemento.set(c.row.row.id, (p = { elemento, estado: leerElemento(elemento), edit: {} }));
      let texto = c.text;
      if (celda.campo === 'raci' || celda.campo === 'ref') {
        const ref = celda.nombres ? c.column.key.slice(0, -'.name'.length) : c.column.key;
        if (celda.nombres && modo === 'paste') {
          const ids = pegados.get(`${c.rowKey}\u0000${ref}`) ?? idsActuales(p.estado, celda);
          if (c.text !== ids.map((id) => nombreDeRef(tipoEsperado(celda), id)).join('; ')) ignoradas += 1;
          continue;
        }
        const propios = celda.nombres && modo === 'all' && c.origen !== undefined && c.text === actualesLista(c.origen, c.column.key).map((a) => a.nombre).join('; ');
        if (c.origen !== undefined && (modo === 'fill' || propios)) texto = formatIdListCell(idsDeFila(c.origen, ref));
        // QA of #811: the ids are compared as held, before #810's builder trims them. The same list is
        // unchanged (not written, not refused, not counted); a new list with an id that has spaces around
        // it is refused naming it, since writing it would trim it into another id.
        const leida = celda.nombres && texto === c.text ? null : parseIdListCell(texto);
        if (leida !== null && 'ids' in leida) {
          const actuales = idsActuales(p.estado, celda);
          if (leida.ids.length === actuales.length && leida.ids.every((id, i) => id === actuales[i])) continue;
          const espaciado = leida.ids.find((id) => id !== id.trim() && id.trim() !== '');
          if (espaciado !== undefined) { rechazos.push({ row: c.rowKey, column: c.column.key, motivo: S.tabla.lote.espacios(espaciado) }); continue; }
        }
      }
      const hecha = edicionDeCelda(p.estado, celda, texto, catalogo);
      if ('rechazo' in hecha) { rechazos.push({ row: c.rowKey, column: c.column.key, motivo: rechazoElemento(hecha.rechazo) }); continue; }
      if (!hecha.cambia) continue;
      escritas += 1;
      const { name, documentation, responsibilities, refs, attributes } = hecha.edit;
      if (name !== undefined) { p.edit.name = name; p.estado = { ...p.estado, name }; }
      if (documentation !== undefined) { p.edit.documentation = documentation; p.estado = { ...p.estado, documentation }; }
      if (responsibilities !== undefined) { p.edit.responsibilities = responsibilities; p.estado = { ...p.estado, responsibilities }; }
      if (refs !== undefined) {
        p.edit.refs = { ...p.edit.refs, ...refs };
        const mapa = new Map(p.estado.refs);
        for (const [kind, ids] of Object.entries(refs)) mapa.set(kind as never, ids);
        p.estado = { ...p.estado, refs: mapa };
      }
      if (attributes !== undefined) {
        // #812: `Object.entries` and spreads only: definition ids such as `__proto__` stay own keys.
        p.edit.attributes = { ...p.edit.attributes, ...attributes };
        let valores = p.estado.attributes;
        for (const [ref, valor] of Object.entries(attributes)) valores = conValor(valores, ref, valor);
        p.estado = { ...p.estado, attributes: valores };
      }
    }
    if (rechazos.length > 0 || soloComprobar) return { rechazos };
    const cambios = [...porElemento.values()].filter((p) => Object.keys(p.edit).length > 0);
    if (cambios.length === 0 || escritor === null) return { escritas: 0, ignoradas };
    const escribir = (): void => { for (const p of cambios) escribirEdicion(escritor, p.elemento, p.edit); };
    if (escritor.lote !== undefined) escritor.lote(escribir);
    else escribir();
    await releerLienzo();
    return { escritas, ignoradas };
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
          readOnlyReason={razonCatalogo}
          // #1254: the names beside `relatesTo` are left out of a paste, as those beside a list of ids.
          pegable={(row, column) => editaCatalogo && column.kind === 'companion' && esRelaciones(catalogo.type, column.key.slice(0, -'.name'.length)) && !noEditables.has(`${catalogo.type}/${textoDe(row, 'id')}`)}
          editable={(row, column) => (editaCatalogo ? celdaEditable(row, column) : editable?.(catalogo.type, column.key) === true) && razonCatalogo(row, column) === null}
          filterText={(row, key) => { const c = columnasCatalogo.columnas.find((x) => x.key === key); return c === undefined ? null : enPalabras(row, c); }}
          onCommit={editaCatalogo ? (_rowKey, columnKey, text, row) => confirmarCatalogo(catalogo.type, columnKey, text, row)
            : onCommit === undefined ? undefined : (rowKey, columnKey, text) => onCommit(catalogo.type, rowKey, columnKey, text)}
          renderEditor={(row, column, props) => {
            if (!editaCatalogo) return null;
            if (column.kind === 'boolean') return <CeldaBooleana editor={props} actual={textoDe(row, column.key)} />;
            const tokens = column.kind === 'enum' ? tokensDe(catalogo.type, column.key) : undefined;
            if (tokens !== undefined) {
              const etiquetas = (S.catalogo.panel.opciones as Record<string, Record<string, string>>)[column.key]!;
              return <CeldaOpcion editor={props} actual={textoDe(row, column.key)} ninguno={S.tabla.ninguno}
                opciones={tokens.map((t) => [t, etiquetas[t] ?? t] as const)} />;
            }
            if (column.kind !== 'companion') return null;
            const campo = column.key.slice(0, -'.name'.length);
            return esLista(catalogo.type, campo)
              ? <CeldaLista editor={props} opciones={opcionesDe(row, campo)} actuales={actualesDe(catalogo.type, row, campo)} />
              : <CeldaReferencia editor={props} opciones={opcionesDe(row, campo)} actual={actualDe(row, column.key)} />;
          }}
          onUndo={onDeshacerCatalogo === undefined ? undefined : async (redo) => {
            if (redo) return S.tabla.sinRehacer;
            if (!puedeDeshacerCatalogo) return S.tabla.nadaQueDeshacer;
            return (await onDeshacerCatalogo()) ? S.tabla.deshecho : S.tabla.noDeshecho;
          }}
          onDiscard={decir}
          onPending={alPendiente}
          onHeld={retener}
          onLote={editaCatalogo ? (peticion, soloComprobar) => loteCatalogo(catalogo.type, peticion, soloComprobar) : undefined}
          renderCell={(row, column) => {
            const valor = valorCatalogo(row, column.key);
            if (column.kind !== 'companion' || typeof valor !== 'string') return enPalabras(row, column) ?? (valor === null ? '' : String(valor));
            const campo = column.key.slice(0, -'.name'.length);
            if (esLista(catalogo.type, campo) || esRelaciones(catalogo.type, campo)) {
              const refs = actualesDe(catalogo.type, row, campo);
              return refs.length === 0 ? valor : nombres(refs.map((r) => r.id), refs.map((r) => r.nombre));
            }
            const ref = valorCatalogo(row, campo);
            return nombres([typeof ref === 'string' ? ref : ''], [valor]);
          }}
          onActivate={(row) => { const id = valorCatalogo(row, 'id'); if (typeof id === 'string') { if (cerrar()) onAbrirObjeto({ type: catalogo.type, id }); } }}
          empty={conCatalogo ? T.vacio : T.sinCatalogo}
          toolbar={(view) => <>
            {botonesExportar((tipo) => exportar(tipo, catalogo.type, view, columnasCatalogo.indice,
              (row) => nombreDeFila(valorCatalogo(row, 'name'), valorCatalogo(row, 'id'))))}
            {onImportar !== undefined && <button type="button" className="boton" ref={botonImportar} onClick={() => { if (!retener()) setImportando(true); }}>{T.importar}</button>}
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
            inapplicable={(fila, column) => (column.key === 'calls' && fila.row.type !== 'callActivity') || noAplicaAtributo(fila, column)}
            readOnlyReason={razonElemento}
            editable={(fila, column) => razonElemento(fila, column) === null
              && (lienzo !== undefined ? celdaElemento(column.key, atributos?.porId) !== null : editable?.(ELEMENTOS, column.key) === true)}
            onCommit={lienzo !== undefined ? (_rowKey, columnKey, text, fila) => confirmarElemento(columnKey, text, fila)
              : onCommit === undefined ? undefined : (rowKey, columnKey, text) => onCommit(ELEMENTOS, rowKey, columnKey, text)}
            renderEditor={(fila, column, props) => {
              if (lienzo !== undefined && conCatalogo && column.kind === 'companion') return <CeldaLista editor={props} opciones={opcionesLista(column.key)} actuales={actualesLista(fila, column.key)} />;
              // #812: a list attribute is picked from its options (`None` empties it); a date is typed or picked.
              const definicion = definicionDe(column.key);
              if (definicion?.type === 'date') return editorFecha(props, S.tabla.elegirFecha(column.label), S.tabla.pistaFecha);
              if (definicion?.type !== 'list') return null;
              const actual = String(valorElemento(fila, column.key) ?? '');
              const opciones = [...new Set(definicion.options ?? [])].filter((o) => o !== '').map((o) => ({ id: o, label: o }));
              return <CeldaReferencia editor={props} opciones={opciones} actual={{ id: actual, nombre: actual }} />;
            }}
            onUndo={lienzo === undefined ? undefined : async (redo) => {
              if (redo) return lienzo.rehacer() ? S.tabla.rehechoLienzo : S.tabla.nadaQueRehacerLienzo;
              return lienzo.deshacer() ? S.tabla.deshechoLienzo : S.tabla.nadaQueDeshacerLienzo;
            }}
            onDiscard={decir}
            onPending={alPendiente}
            onHeld={retener}
            onLote={lienzo !== undefined ? loteElementos : undefined}
            renderCell={(fila, column) => {
              // #812: an element with no value of its own shows the definition's default, muted.
              const definicion = definicionDe(column.key);
              if (definicion?.default !== undefined && definicion.default !== '' && valorElemento(fila, column.key) === '' && !noAplicaAtributo(fila, column)) {
                return <span className="atributo-defecto">{definicion.default} <span className="atributo-marca">({S.tabla.porDefecto})</span></span>;
              }
              // Several values read `a, b` on screen; the cell's text (F2, copy, fill) is the lossless JSON array.
              const deFila = definicion === undefined ? undefined : atributosDeFila(fila);
              if (deFila !== undefined) return valoresAtributo(deFila.valores, definicion!.id).join(', ');
              if (column.kind === 'companion') {
                const ref = column.key.slice(0, -'.name'.length);
                const refs = Object.hasOwn(fila.row, ref) ? fila.row[ref as 'R'] : undefined;
                if (refs !== undefined) return nombres(refs.ids, refs.names);
              }
              const valor = valorElemento(fila, column.key);
              return valor === null ? '' : String(valor);
            }}
            onActivate={(fila) => { if (cerrar()) onIr({ slug: fila.row.process, element: fila.row.id }); }}
            empty={T.sinElementos}
            toolbar={(view) => <>
              {botonesExportar(
                (tipo) => exportar(tipo, ELEMENTOS, view, columnasElementos.indice,
                  (fila) => T.filaElemento(recortar(nombresProceso.get(fila.row.process) ?? fila.row.process), nombreDeFila(fila.row.name, fila.row.id)),
                  elementos.unreadable),
              )}
              {onLeerComoTexto !== undefined && <button type="button" className="boton" onClick={() => { if (cerrar()) onLeerComoTexto(); }}>{S.texto.abrir}</button>}
            </>}
          />}
        </>}
      </div>
      <p className="tablas-vivo" role="status" aria-live="polite">{vivo}</p>
    </dialog>
  );
}
