/**
 * KPI readings as rows (#972, RM-05 § 4.5, § 6.3): the KPIs of one process on its card, and the line
 * beside each picked KPI in Properties. Data and callbacks by props. Nothing about KPIs is computed
 * here: the readings are `kpiReadings`'s and the series a row opens `kpiSeriesPlace`'s. The board
 * words its rows with the same helpers.
 */
import {
  kpiReadings, kpiSeriesPlace, processesOf, processIds, usageOfReadable, withProcesses,
  type CardElementUse, type CardEntry, type CatalogObject, type KpiPlace, type KpiReading, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { annotatableElements } from '@lila-modeler/engine/bpmn';
import { useEffect, useState } from 'react';
import { useLocale, useStrings, type Locale } from './i18n';
import { numero } from './KpiLine';
import { KpiStatusMark } from './KpiStatusMark';
import { ceder, unaLinea } from './RiskRegister';
import type { Strings } from './strings.types';

/** The device's calendar date of `instant`: "today", and the date of a simulated value. */
export function fechaLocal(instant: Date | string): string {
  const d = new Date(instant);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A text of the user's: only an unbroken run longer than any word (an id, a URL) may be cut. */
export const texto = (t: string): React.ReactNode => t.split(/(\S{31,})/).map((s, i) => (i % 2 === 1 ? <span key={i} className="kpi-corrido">{s}</span> : s));

/** By process id, the names of the elements of those in `procesos`; no entry when its model cannot be read. */
export async function nombresDeElementos(documento: ProjectDocument, procesos: ReadonlySet<string>, vigente: () => boolean): Promise<ReadonlyMap<string, ReadonlyMap<string, string>>> {
  const elementos = new Map<string, ReadonlyMap<string, string>>();
  for (const p of processesOf(documento)) {
    if (p.id === undefined || !procesos.has(p.id)) continue;
    await ceder();
    if (!vigente()) break;
    try {
      const roots = new Set(processIds(p.model.xml));
      elementos.set(p.id, new Map(Object.entries(await annotatableElements(p.model.xml)).flatMap(([id, e]) => (roots.has(id) ? [] : [[id, e.name] as const]))));
    } catch { /* Unreadable: the board lists it; whether an element is there is not known. */ }
  }
  return elementos;
}

/** A run that could not be read may have been the newest one (as `lila kpi status`). */
export const corridaSinLeer = (documento: ProjectDocument, slug: string | undefined): boolean =>
  slug !== undefined && (documento.problems ?? []).some((p) => /(^|\/)runs\//.test(p.file) && (p.file.startsWith(`processes/${slug}/runs/`) || p.file.startsWith('runs/')));

/** The series a row shows: a row of a process without a value names the place asked about, not the series read. */
export const serieDeLectura = (documento: ProjectDocument, today: string, r: KpiReading, kpi: CatalogObject): KpiPlace | null =>
  (r.at === undefined || r.value !== null || kpi['source'] === 'simulated' ? r.place : kpiSeriesPlace(documento, { kpi: r.kpi, ...r.at, today }));

/** The date of a reading as it is said; empty without a value. */
export function fechaDeLectura({ value }: KpiReading, K: Strings['tableroKpi']): string {
  return value === null ? '' : value.date === null ? K.sinFecha : value.source === 'simulated' ? fechaLocal(value.date) : value.date;
}

/** Why a reading has no value or no status, in words. */
export function motivoDeLectura({ reason }: KpiReading, K: Strings['tableroKpi']): string {
  return reason === undefined ? '' : Object.hasOwn(K.motivos, reason) ? K.motivos[reason as keyof typeof K.motivos] : reason;
}

export interface LecturasDeProceso {
  /** `documento` with this process alone. */
  readonly documento: ProjectDocument;
  readonly today: string;
  readonly readings: readonly KpiReading[];
  /** The linked ids with no KPI object, one entry per id. */
  readonly sinObjeto: readonly CardEntry[];
  /** By id, the names of its elements; `undefined` when the model cannot be read. */
  readonly elementos: ReadonlyMap<string, string> | undefined;
  /** The process could not be read: which KPIs it links to is not known. */
  readonly ilegible: boolean;
}

/** The readings of one process: only its model is read, so the others cost nothing. */
export async function lecturasDeProceso(documento: ProjectDocument, slug: string, locale: Locale, vigente: () => boolean): Promise<LecturasDeProceso | null> {
  const proceso = processesOf(documento).find((p) => p.slug === slug);
  if (proceso === undefined) return null;
  const solo = withProcesses(documento, [proceso], { repository: true });
  const today = fechaLocal(new Date());
  await ceder();
  const { index, unreadable } = await usageOfReadable(solo, { locale, pause: ceder });
  const id = proceso.id;
  const readings = id === undefined ? [] : await kpiReadings(solo, index, { today, process: id });
  const elementos = id === undefined ? undefined : (await nombresDeElementos(solo, new Set([id]), vigente)).get(id);
  const raices = new Set(processIds(proceso.model.xml));
  const sinObjeto = new Map<string, CardElementUse[]>();
  for (const use of index.unresolved) {
    // A row added in the panel and not filled in yet holds an empty id: nothing to show, as in the engine's card.
    if (!('element' in use) || use.relation !== 'kpiRef' || use.id === '') continue;
    const usos = sinObjeto.get(use.id) ?? [];
    if (usos.some((u) => u.element === use.element)) continue;
    const processLevel = raices.has(use.element);
    usos.push({ element: use.element, elementName: processLevel ? '' : elementos?.get(use.element) ?? '', processLevel });
    sinObjeto.set(use.id, usos);
  }
  return { documento: solo, today, readings, elementos, ilegible: unreadable.length > 0, sinObjeto: [...sinObjeto].map(([ref, uses]) => ({ id: ref, resolved: false, uses })) };
}

/** A reading in words: value and status, or why there is none; its source, date and origin. */
export function KpiDato({ lectura: r, sinLeer = false }: { lectura: KpiReading; sinLeer?: boolean }): React.JSX.Element {
  const K = useStrings().tableroKpi;
  const { value } = r;
  const fecha = fechaDeLectura(r, K);
  return (
    <div className="kpi-dato">
      <div className="kpi-dato-linea">
        {value !== null && <span className="kpi-valor">{numero(value.value)}{value.unit !== undefined && <> {texto(value.unit)}</>}</span>}
        <KpiStatusMark status={r.status} hasValue={value !== null} old={r.old} date={fecha} />
      </div>
      {(value === null || r.status === null) && <span className="kpi-nota">{motivoDeLectura(r, K)}</span>}
      {value !== null && <span className="kpi-nota">{K.fuentes[value.source]} · <span className="kpi-fecha">{fecha}</span>{value.origin !== undefined && <> · {texto(value.origin)}</>}</span>}
      {r.place === null && <span className="kpi-nota">{K.completo}</span>}
      {sinLeer && <span className="kpi-nota">{K.corridaSinLeer}</span>}
    </div>
  );
}

export interface KpiListProps {
  readings: readonly KpiReading[];
  /** By id, the KPI objects of the readings. */
  kpis: ReadonlyMap<string, CatalogObject>;
  /** Where the reading is asked about. */
  lugar: (r: KpiReading) => React.ReactNode;
  /** A saved run of the process could not be read. */
  sinLeer: boolean;
  onAbrir: (r: KpiReading, kpi: CatalogObject) => void;
  /** Settings → Advanced: the KPI shows its id too. */
  mostrarIds: boolean;
}

export function KpiList({ readings, kpis, lugar, sinLeer, onAbrir, mostrarIds }: KpiListProps): React.JSX.Element {
  const K = useStrings().tableroKpi;
  return (
    <ul className="ficha-filas">
      {readings.map((r) => {
        const kpi = kpis.get(r.kpi)!;
        return (
          <li key={JSON.stringify([r.kpi, r.at?.element ?? null])}>
            <div className="kpi-fila-nombre">
              <button type="button" className="catalogo-uso" title={K.abrirKpi(kpi.name)} onClick={() => onAbrir(r, kpi)}>
                {texto(kpi.name)}{mostrarIds && kpi.name !== kpi.id && <span className="registro-id">{texto(kpi.id)}</span>}
              </button>
              <div>{lugar(r)}</div>
            </div>
            <div>
              <KpiDato lectura={r} sinLeer={sinLeer && kpi['source'] === 'simulated'} />
              {typeof kpi['target'] === 'number' && <span className="kpi-nota">{K.columnas.meta}: {numero(kpi['target'])}{typeof kpi['unit'] === 'string' && <> {texto(kpi['unit'])}</>}</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** What the Properties panel needs to read the KPIs of the canvas process. */
export interface FuenteKpi {
  /** The repository with the canvas process alone, read live. */
  leer: () => Promise<ProjectDocument>;
  /** A new object when the model, the catalog, the measurements or the runs changed. */
  revision: object;
  /** Which opened document and process: readings of another one are never shown. */
  clave: string;
  onAbrir: (kpi: string, lugar: KpiPlace | null) => void;
}

/** Read once per `revision`, however often the panel mounts. */
const leidas = new WeakMap<object, LecturasDeProceso>();
/** Typing on the canvas or in the panel changes the model at each key: it is read once it pauses. */
const ESPERA_MS = 250;

/** The readings of the canvas process, `null` while first read; after a change the last ones stay until the new ones are. */
export function useLecturasKpi(fuente: FuenteKpi | undefined, activa: boolean): { readonly lecturas: LecturasDeProceso | null; readonly error: string | null } {
  const locale = useLocale();
  const [estado, setEstado] = useState<{ readonly clave: string; readonly lecturas: LecturasDeProceso | null; readonly error: string | null } | null>(null);
  const revision = activa ? fuente?.revision : undefined;
  useEffect(() => {
    if (revision === undefined) return undefined;
    const { clave, leer } = fuente!;
    const hechas = leidas.get(revision);
    // A day later the ages differ: read again.
    if (hechas !== undefined && hechas.today === fechaLocal(new Date())) { setEstado({ clave, lecturas: hechas, error: null }); return undefined; }
    let vigente = true;
    const espera = setTimeout(() => {
      void (async () => {
        try {
          const documento = await leer();
          if (!vigente) return;
          const lecturas = await lecturasDeProceso(documento, processesOf(documento)[0]!.slug, locale, () => vigente);
          if (!vigente || lecturas === null) return;
          leidas.set(revision, lecturas);
          setEstado({ clave, lecturas, error: null });
        } catch (e) {
          if (vigente) setEstado({ clave, lecturas: null, error: unaLinea(e) });
        }
      })();
    }, ESPERA_MS);
    return () => { vigente = false; clearTimeout(espera); };
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps
  const actual = estado !== null && estado.clave === fuente?.clave ? estado : null;
  return { lecturas: actual?.lecturas ?? null, error: actual?.error ?? null };
}
