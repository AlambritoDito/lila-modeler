/**
 * «Import Excel/CSV…» of the tables view (#825, RM-03 § 10): a catalog sheet brought back in. A
 * modal `<dialog>` over the tables view: pick a file, see what each row would do (the engine's plan,
 * `planCatalogImport`, made against the document the view shows), and apply the accepted rows as
 * one catalog change through the app (`aplicar`, one entry of «Undo last catalog change»).
 *
 * - The plan already holds every refusal (the engine runs the batch dry), so what is listed before
 *   Apply is what is not applied. Accepted rows apply even when others are refused (#822's default).
 * - Apply is single-shot: applying the same plan twice would create the generated-id rows again.
 * - The plan is made against `documento`; the app refuses it (`'cambiado'`) when the catalog changed
 *   since, and the file has to be imported again.
 * - The sheet is untrusted: every name, id, header and message renders as text; rows are kept in
 *   arrays and `Map`s, never looked up on a plain object (`constructor`, `__proto__`). The rows are
 *   listed in a `DataTable`, which draws only those in view.
 */
import {
  CATALOG_TABLE_TYPES, isKnownCatalogType, parseEntryLines, planCatalogImport, processesOf, readCatalogSheets, REFERENCE_FIELDS, refOfEntry,
  type CatalogBatchResult, type CatalogImportPlan, type PlannedRow, type ProjectDocument, type RefusedRow,
} from '@lila-modeler/engine/project';
import { parseIdListCell } from '@lila-modeler/engine/bpmn';
import { WorkbookReadError, type ReadSheet } from '@lila-modeler/engine/scenario-sheets';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { DataTable, type DataColumn } from './DataTable';
import { useStrings } from './i18n';
import { leerArchivo } from './ImportarExcel';
import { recortar } from './TablesView';
import { nameTaken } from './catalogo';

/** The reader's limit (`MAX_UNCOMPRESSED` of the engine's XLSX reader): a CSV has no other, so a larger file is refused before it is read. */
export const MAX_BYTES = 50 * 1024 * 1024;

/** What the app answers to Apply: the batch, `'cambiado'` when the catalog changed since the plan, `null` when nothing was applied (an upgrade cancelled). */
export type ResultadoImportacion = CatalogBatchResult | 'cambiado' | null;

interface Props {
  /** The document the plan is made against: the one the tables view shows. */
  documento: ProjectDocument;
  /** The type a CSV holds until the user picks another: the tab the view was on. */
  tipoInicial: string;
  mostrarIds: boolean;
  aplicar: (planeado: ProjectDocument, filas: readonly PlannedRow[]) => Promise<ResultadoImportacion>;
  /** The catalog changed (applied here or underneath): the view reads it again. */
  onReleer: () => void;
  onCerrar: () => void;
}

interface Informe {
  readonly nombre: string;
  readonly formato: 'xlsx' | 'csv';
  readonly hojas: readonly ReadSheet[];
  readonly tipo: string;
  readonly crearConIds: boolean;
  readonly planeado: ProjectDocument;
  readonly plan: CatalogImportPlan;
}

/** A line of the preview: a row to create or update, or a refused one. */
interface Linea {
  readonly clave: string;
  readonly donde: string;
  readonly accion: string;
  readonly objeto: string;
  readonly detalle: string;
}

/**
 * The engine's refusal of a sheet without an `id` column (`planCatalogImport`: row 1, the header,
 * column `id`). The tables export leaves the id columns out unless Settings → Advanced is on, so
 * this is what an export made with the default settings gets: said once, by sheet, not as a row.
 */
const sinColumnaId = (r: RefusedRow): boolean => r.row === 1 && r.column === 'id' && r.reason === 'invalid';

/** Lets «Reading the file…» paint before the read and the plan, which are one long task. */
export function unCuadro(): Promise<void> {
  return new Promise((listo) => { requestAnimationFrame(() => { setTimeout(listo, 0); }); });
}

export function ImportarCatalogo({ documento, tipoInicial, mostrarIds, aplicar, onReleer, onCerrar }: Props): React.JSX.Element {
  const S = useStrings();
  const T = S.tablas.importacion;
  const P = S.catalogo.panel;
  const base = useId();
  const dialogo = useRef<HTMLDialogElement>(null);
  const entrada = useRef<HTMLInputElement>(null);
  const [informe, setInforme] = useState<Informe | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [caducado, setCaducado] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [hecho, setHecho] = useState<{ readonly resultado: CatalogBatchResult; readonly rechazadas: number } | null>(null);
  /** Set before the first await of Apply: a second click or a repeated Enter finds it already taken. */
  const usado = useRef(false);
  /** Only the last read or plan is shown: one started later wins. */
  const turno = useRef(0);

  useEffect(() => {
    if (!dialogo.current?.open) dialogo.current?.showModal();
    entrada.current?.focus();
  }, []);

  function cerrar(): void {
    dialogo.current?.close();
    onCerrar();
  }

  async function planear(siguiente: Omit<Informe, 'plan' | 'planeado'>, mio: number): Promise<void> {
    await unCuadro();
    if (mio !== turno.current) return;
    try {
      const plan = planCatalogImport(documento, siguiente.hojas, {
        format: siguiente.formato, createWithIds: siguiente.crearConIds, ...(siguiente.formato === 'csv' ? { type: siguiente.tipo } : {}),
      });
      if (mio === turno.current) setInforme({ ...siguiente, planeado: documento, plan });
    } catch (e) {
      if (mio === turno.current) setError(T.error(e instanceof Error ? e.message : String(e)));
    } finally {
      if (mio === turno.current) setLeyendo(false);
    }
  }

  function empezar(): number {
    turno.current += 1;
    usado.current = false;
    setLeyendo(true);
    setError(null);
    setCaducado(false);
    setHecho(null);
    setInforme(null);
    return turno.current;
  }

  async function importar(archivo: File): Promise<void> {
    const mio = empezar();
    await unCuadro();
    if (mio !== turno.current) return;
    const formato = /\.(csv|tsv|txt)$/i.test(archivo.name) ? 'csv' : 'xlsx';
    try {
      if (archivo.size > MAX_BYTES) throw new WorkbookReadError('too-large', `${archivo.size} bytes`);
      const hojas = readCatalogSheets(archivo.name, await leerArchivo(archivo));
      if (mio !== turno.current) return;
      await planear({ nombre: archivo.name, formato, hojas, tipo: informe?.tipo ?? tipoInicial, crearConIds: false }, mio);
    } catch (e) {
      if (mio !== turno.current) return;
      setLeyendo(false);
      const razon = e instanceof WorkbookReadError ? e.reason : 'not-a-workbook';
      setError(razon === 'too-large' ? S.escenario.importarDemasiadoGrande : razon === 'out-of-bounds' ? S.escenario.importarFueraDeLimites : S.escenario.importarIlegible);
    }
  }

  /** The same file planned again with another option (the CSV's type, «create with the ids»). */
  function replanear(cambio: Partial<Pick<Informe, 'tipo' | 'crearConIds'>>): void {
    if (informe === null) return;
    const { plan: _plan, planeado: _planeado, ...resto } = informe;
    const mio = empezar();
    void planear({ ...resto, ...cambio }, mio);
  }

  async function alAplicar(): Promise<void> {
    if (usado.current || informe === null) return;
    usado.current = true;
    setAplicando(true);
    let resultado: ResultadoImportacion = null;
    try {
      resultado = await aplicar(informe.planeado, informe.plan.rows);
    } finally {
      setAplicando(false);
    }
    if (resultado === 'cambiado') {
      setInforme(null);
      setCaducado(true);
      onReleer();
      return;
    }
    // Not applied (the upgrade was cancelled): the same plan may still be applied.
    if (resultado === null) { usado.current = false; return; }
    setHecho({ resultado, rechazadas: informe.plan.refused.filter((r) => !sinColumnaId(r)).length + resultado.refused.length });
    onReleer();
  }

  const plan = informe?.plan;
  const tipos = P.tipo as Record<string, string>;
  const tipoDe = (type: string): string => (Object.hasOwn(tipos, type) ? tipos[type]! : type);
  const etiquetaCampo = (campo: string): string => {
    const campos = P.campos as Record<string, string>;
    if (Object.hasOwn(campos, campo)) return campos[campo]!;
    if (campo === 'name') return P.nombre;
    if (campo === 'description') return P.descripcion;
    if (campo === 'attributes') return P.atributos;
    // #881: the fields the panel does not label (the assessment, the levels, the pool links) read as their column.
    const columnas = S.tablas.encabezados as Record<string, string>;
    return Object.hasOwn(columnas, campo) ? columnas[campo]! : campo;
  };

  /** Names by `<type>/<id>`: the catalog's, then those the plan gives (a rename, a create with its id). */
  const nombres = useMemo(() => {
    const mapa = new Map<string, string>();
    if (informe === null) return mapa;
    for (const o of informe.planeado.catalog ?? []) mapa.set(`${o.type}/${o.id}`, o.name);
    for (const r of informe.plan.rows) if (r.id !== undefined && typeof r.changes.name === 'string') mapa.set(`${r.type}/${r.id}`, r.changes.name.trim());
    return mapa;
  }, [informe]);
  const objetos = useMemo(() => new Map((informe?.planeado.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o] as const)), [informe]);

  const lineas = useMemo((): Linea[] => {
    if (informe === null) return [];
    const { plan: p, hojas } = informe;
    /** The text of a cell of the file, by its sheet, row and column key. */
    const celda = (hoja: string, fila: number, clave: string | undefined): string | null => {
      const s = hojas.find((h) => h.name === hoja);
      if (s === undefined || clave === undefined) return null;
      const i = (s.rows[0] ?? []).findIndex((c) => c !== null && String(c).trim() === clave);
      const v = i < 0 ? null : s.rows[fila - 1]?.[i];
      return v === null || v === undefined ? null : String(v).trim();
    };
    const tipoDeHoja = (hoja: string): string => (informe.formato === 'csv' ? informe.tipo : hoja);
    const nombreDe = (type: string, id: string): string => {
      const nombre = nombres.get(`${type}/${id}`);
      if (nombre === undefined) return `[${id}]`;
      return mostrarIds ? `${nombre} [${id}]` : nombre;
    };
    const valor = (type: string, campo: string, v: unknown): string => {
      if (v === undefined || v === null || v === '') return '—';
      const destinos = Object.hasOwn(REFERENCE_FIELDS, type) ? REFERENCE_FIELDS[type]! : {};
      const destino = Object.hasOwn(destinos, campo) ? destinos[campo]!.type : undefined;
      if (destino !== undefined && typeof v === 'string') return nombreDe(destino, v);
      // An entry of `relatesTo`: the entity and its words; one that holds anything else, as it is.
      if (destino !== undefined && destinos[campo]!.many === 'entries' && Array.isArray(v)) {
        return v.map((e: unknown) => {
          const { ref, label, ...mas } = (e ?? {}) as { ref?: unknown; label?: unknown };
          if (typeof ref !== 'string' || (label !== undefined && typeof label !== 'string') || Object.keys(mas).length > 0) return JSON.stringify(e);
          return label === undefined ? nombreDe(destino, ref) : `${nombreDe(destino, ref)}: ${label}`;
        }).join('; ');
      }
      if (destino !== undefined && Array.isArray(v)) return v.map((id) => (typeof id === 'string' ? nombreDe(destino, id) : JSON.stringify(id))).join('; ');
      if (typeof v === 'boolean') return v ? P.si : P.no;
      const opciones = P.opciones as Record<string, Record<string, string>>;
      if (typeof v === 'string' && Object.hasOwn(opciones, campo)) return Object.hasOwn(opciones[campo]!, v) ? opciones[campo]![v]! : v;
      if (campo === 'attributes' && Array.isArray(v)) return v.map((a: { name?: unknown; value?: unknown }) => `${String(a.name)}: ${String(a.value)}`).join('; ');
      return typeof v === 'string' ? v : JSON.stringify(v);
    };
    const motivo = (r: RefusedRow): string => {
      const M = T.motivos;
      const type = tipoDeHoja(r.sheet);
      switch (r.reason) {
        case 'unknown-id': {
          const id = celda(r.sheet, r.row, 'id') ?? '';
          return informe.crearConIds ? M.idNoCreable(id, r.message) : M.idDesconocido(id);
        }
        case 'revision': {
          const exportada = celda(r.sheet, r.row, 'revision');
          const actual = objetos.get(`${type}/${celda(r.sheet, r.row, 'id') ?? ''}`)?.revision;
          return exportada !== null && actual !== undefined ? M.revision(exportada, String(actual)) : M.invalido(r.message);
        }
        case 'no-reference': {
          const escrito = celda(r.sheet, r.row, r.column) ?? '';
          const campo = r.column ?? '';
          if (campo === 'poolLinks') {
            const hay = new Set(processesOf(informe.planeado).map((x) => x.id));
            let enlaces: unknown;
            try { enlaces = JSON.parse(escrito); } catch { return M.invalido(r.message); }
            const faltan = (Array.isArray(enlaces) ? enlaces as { process?: unknown }[] : []).map((x) => String(x?.process)).filter((id) => !hay.has(id));
            return M.sinProceso([...new Set(faltan)].join(', '));
          }
          // #881: of a list, only the ids that name nothing, here or among the rows the plan creates.
          const destinos = Object.hasOwn(REFERENCE_FIELDS, type) ? REFERENCE_FIELDS[type]! : {};
          if (Object.hasOwn(destinos, campo) && destinos[campo]!.many === 'entries') {
            const refs = new Set((parseEntryLines(escrito, 'ref', 'label') as unknown[]).map(refOfEntry));
            return M.sinReferencia(etiquetaCampo(campo), [...refs].filter((id) => typeof id === 'string' && !nombres.has(`${destinos[campo]!.type}/${id}`)).join(', '));
          }
          const leida = Object.hasOwn(destinos, campo) && destinos[campo]!.many === true ? parseIdListCell(escrito) : null;
          const faltan = leida !== null && 'ids' in leida ? leida.ids.filter((id) => !nombres.has(`${destinos[campo]!.type}/${id}`)) : [];
          return M.sinReferencia(etiquetaCampo(campo), faltan.length > 0 ? faltan.join(', ') : escrito);
        }
        case 'parent-cycle':
          return M.cicloPadre(nombreDe('unit', celda(r.sheet, r.row, 'parentRef') ?? ''));
        case 'component-cycle':
          return M.cicloComponentes;
        case 'self-reference':
          return S.tabla.motivo.dependeDeSi(`${type}/${celda(r.sheet, r.row, 'id') ?? ''}`);
        case 'read-only':
          // As in the panel (RM-03 § 12): a known type is read-only for a field it holds.
          return isKnownCatalogType(type) ? S.catalogo.panel.soloLecturaCampo(type, celda(r.sheet, r.row, 'id') ?? '') : M.soloLectura;
        case 'cell-type':
          return M.celda(r.message);
        default:
          return M.invalido(r.message);
      }
    };
    const planeadas = p.rows.filter((r) => r.action !== 'nothing').map((r: PlannedRow, i): Linea => {
      const actual = r.id === undefined ? undefined : objetos.get(`${r.type}/${r.id}`);
      const cambios = r.changes as Readonly<Record<string, unknown>>;
      const detalle = r.fields.map((campo) => {
        const antes = actual !== undefined && Object.hasOwn(actual, campo) ? actual[campo] : undefined;
        return `${etiquetaCampo(campo)}: ${valor(r.type, campo, antes)} → ${valor(r.type, campo, Object.hasOwn(cambios, campo) ? cambios[campo] : undefined)}`;
      }).join('; ');
      const nombre = actual?.name ?? (typeof r.changes.name === 'string' ? r.changes.name : '');
      return {
        clave: `p${i}`, donde: T.donde(r.sheet, r.row), accion: T.acciones[r.action as 'create' | 'update'],
        objeto: `${tipoDe(r.type)} ${nombre}${mostrarIds && r.id !== undefined ? ` [${r.id}]` : ''}`, detalle,
      };
    });
    const rechazadas = p.refused.filter((r) => !sinColumnaId(r)).map((r, i): Linea => ({
      clave: `r${i}`, donde: T.donde(r.sheet, r.row), accion: T.acciones.refused,
      // Row 1 is the header: a refusal there is about the sheet, not an object.
      objeto: r.row === 1 ? tipoDe(tipoDeHoja(r.sheet)) : `${tipoDe(tipoDeHoja(r.sheet))} ${celda(r.sheet, r.row, 'name') ?? ''}`.trim(),
      detalle: T.rechazada(r.sheet, r.row, r.column ?? null, motivo(r)),
    }));
    return [...rechazadas, ...planeadas];
  }, [informe, nombres, objetos, mostrarIds, T]); // eslint-disable-line react-hooks/exhaustive-deps

  const columnas = useMemo((): DataColumn[] => (['donde', 'accion', 'objeto', 'detalle'] as const)
    .map((key) => ({ key, label: T.columnas[key], kind: 'text', defaultVisible: true })), [T]);

  // #1050: a sheet without ids imported again would create every object a second time: said, not refused.
  const repetidos = useMemo(() => {
    /** How many rows, and each name once, as its first row writes it. */
    const nombres = new Map<string, string>();
    let filas = 0;
    if (informe !== null) {
      const existe = nameTaken(informe.planeado.catalog ?? []);
      for (const r of informe.plan.rows) {
        if (r.action !== 'create' || r.id !== undefined || typeof r.changes.name !== 'string') continue;
        const clave = existe(r.type, r.changes.name);
        if (clave === undefined) continue;
        filas += 1;
        if (!nombres.has(clave)) nombres.set(clave, r.changes.name.trim());
      }
    }
    return { filas, nombres: [...nombres.values()] };
  }, [informe]);
  const crear = plan?.rows.filter((r) => r.action === 'create').length ?? 0;
  const actualizar = plan?.rows.filter((r) => r.action === 'update').length ?? 0;
  const igual = plan?.rows.filter((r) => r.action === 'nothing').length ?? 0;
  const hojasSinId = [...new Set((plan?.refused ?? []).filter(sinColumnaId).map((r) => r.sheet))];
  const rechazadas = (plan?.refused.length ?? 0) - (plan?.refused ?? []).filter(sinColumnaId).length;
  const cuentas = T.cuentas(actualizar, crear, igual, rechazadas);
  const nada = crear + actualizar === 0;
  const verCrearConIds = informe !== null && (informe.crearConIds || informe.plan.refused.some((r) => r.reason === 'unknown-id'));

  return (
    <dialog
      ref={dialogo}
      className="catalogo importar-catalogo"
      aria-labelledby={`${base}-titulo`}
      onCancel={(e) => { e.preventDefault(); cerrar(); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); } }}
    >
      <header className="catalogo-encabezado">
        <h2 id={`${base}-titulo`}>{T.titulo}</h2>
      </header>
      <div className="raci-cuerpo tablas-cuerpo">
        <div className="acciones">
          <label>
            {T.archivo}{' '}
            <input
              ref={entrada}
              type="file"
              accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
              onChange={(e) => {
                const elegido = e.target.files?.[0];
                e.target.value = '';
                if (elegido !== undefined) void importar(elegido);
              }}
            />
          </label>
          {informe?.formato === 'csv' && (
            <label>
              {T.tipoCsv}{' '}
              <select required value={informe.tipo} disabled={hecho !== null} onChange={(e) => replanear({ tipo: e.target.value })}>
                {CATALOG_TABLE_TYPES.map((type) => <option key={type} value={type}>{P.tipos[type]}</option>)}
              </select>
            </label>
          )}
        </div>
        {leyendo && <p className="catalogo-vacio" role="status">{T.leyendo}</p>}
        {error !== null && <p className="catalogo-error" role="alert">{error}</p>}
        {caducado && <p className="catalogo-error" role="alert">{T.caducado}</p>}
        {informe !== null && plan !== undefined && <>
          <p role="status"><strong>{S.escenario.importarTitulo(informe.nombre)}</strong>{cuentas === '' ? '' : ' — '}{nada ? (rechazadas > 0 ? T.nadaQueAplicar(cuentas) : cuentas === '' ? '' : T.sinCambios(cuentas)) : `${cuentas}.`}</p>
          {hojasSinId.length > 0 && <p className="catalogo-aviso" role="alert">{T.sinColumnaId(hojasSinId.map((h) => recortar(h)))}</p>}
          {/* RM-05 § 10.4: the sheet of objects carries definitions only. */}
          {plan.rows.some((r) => r.type === 'kpi' && r.action === 'create') && <p className="catalogo-aviso">{S.kpi.sinMediciones}</p>}
          {plan.wouldUpgrade && !nada && hecho === null && <p className="catalogo-aviso">{S.catalogo.mejoraTexto(__LILA_VERSION__)}</p>}
          {!nada && rechazadas > 0 && hecho === null && <p className="catalogo-aviso">{T.parcial}</p>}
          {repetidos.filas > 0 && hecho === null && <p id={`${base}-repetidos`} className="catalogo-aviso importar-repetidos" role="status">
            {T.repetidos(repetidos.filas, repetidos.nombres.slice(0, 20).map((n) => recortar(n)).join(', ')
              + (repetidos.nombres.length > 20 ? `; ${S.tablas.yMas(repetidos.nombres.length - 20)}` : ''))}
          </p>}
          {verCrearConIds && (
            <label>
              <input type="checkbox" checked={informe.crearConIds} disabled={hecho !== null} onChange={(e) => replanear({ crearConIds: e.target.checked })} />
              {' '}{T.crearConIds}
            </label>
          )}
          {plan.ignoredSheets.length > 0 && <p>{T.hojasIgnoradas(plan.ignoredSheets.map((h) => recortar(h)).join(', '))}</p>}
          {plan.ignoredColumns.length > 0 && <p>{T.columnasIgnoradas(plan.ignoredColumns.map((c) => `${recortar(c.sheet)} › ${recortar(c.column)}`).join(', '))}</p>}
          {[{ texto: T.companeras, celdas: plan.companionEdits.filter((c) => !c.column.startsWith('attachment.')) },
            { texto: T.adjuntos, celdas: plan.companionEdits.filter((c) => c.column.startsWith('attachment.')) }]
            .filter((g) => g.celdas.length > 0)
            .map((g) => <p key={g.texto('')}>{g.texto(g.celdas.slice(0, 20).map((c) => T.donde(recortar(c.sheet), c.row) + ` (${recortar(c.column)})`).join('; ')
              + (g.celdas.length > 20 ? `; ${S.tablas.yMas(g.celdas.length - 20)}` : ''))}</p>)}
          {hecho !== null && <p className="importado" role="status">{T.resumen(hecho.resultado.change.updated.length, hecho.resultado.change.created.length, hecho.rechazadas)}</p>}
          {lineas.length > 0 && <DataTable<Linea>
            id="importar-catalogo"
            label={T.filas}
            columns={columnas}
            rows={lineas}
            rowKey={(l) => l.clave}
            cellValue={(l, key) => l[key as keyof Linea]}
            rowHeader="donde"
            // Values are data and may be long: cut in the cell, whole in its tooltip and in the filter.
            renderCell={(l, column) => { const v = l[column.key as keyof Linea]; return <span title={v}>{recortar(v, 160)}</span>; }}
          />}
        </>}
        <div className="acciones">
          {informe !== null && hecho === null && (
            <button type="button" className="boton primario" disabled={nada || aplicando} aria-describedby={repetidos.filas > 0 ? `${base}-repetidos` : undefined} onClick={() => void alAplicar()}>
              {nada ? T.nadaQueCambiar : T.aplicar}
            </button>
          )}
          <button type="button" className="boton" onClick={cerrar}>{hecho === null ? T.cancelar : T.cerrar}</button>
        </div>
      </div>
    </dialog>
  );
}
