/**
 * "Quality records" on a card or in the panel of an element (#1307, RM-10 § 5.4): beside what the card
 * says, never part of it or of its export. The records that concern what is shown are `qualityList`'s,
 * in its order, with what came through a finding marked; this view filters and computes nothing of its
 * own. While the switch is off, and until it is known, it draws nothing at all. A row asks the app for the
 * window of its record (`QualityRecordWindow`), which is not the card's to keep.
 */
import {
  processesOf, qualityEnabled, qualityList,
  type ProjectDocument, type QualityFilters, type QualityRow, type RecordKey, type RecordModels, type RecordType,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useStrings } from '../i18n';
import { ignoreHeldKey, ignoreSecondClick } from './clics';
import { qualityTexts } from './comun';
import type { QualityHost } from './host';
import { apart } from './QualityList';
import './calidad.css';

/** The record whose window a row asks for. */
export type QualityOpenRecord = RecordKey & {
  readonly name: string;
  /** Closes what the row is in, before the app goes to what an entry of the record is about. */
  readonly leave?: (() => void) | undefined;
  /** The window closed after a write: the section says what was written, as the list does. */
  readonly onWritten?: ((said: string) => void) | undefined;
};

/** What the app gives a card or the panel so that it shows the records; without it there is no section. */
export interface QualityCards {
  /**
   * The switch of the project (`qualityEnabled`), known without reading it: `host.current` is a whole
   * snapshot, and while this is `false` it is never asked for.
   */
  readonly on: boolean;
  readonly host: QualityHost;
  /** Opens the list of § 7.1 with these filters. The card has closed by then. */
  readonly onShowAll: (filters: QualityFilters) => void;
  /** A row was asked for: the app mounts its `QualityRecordWindow`, one for all the cards and the panel. */
  readonly onOpen: (record: QualityOpenRecord) => void;
}

/** What is shown: a process by its slug, one element of it, or a catalog object. */
export type QualitySubject =
  | { readonly process: string; readonly element?: string | undefined }
  | { readonly object: { readonly type: string; readonly id: string } };

/** The rows drawn (§ 5.4); the rest is said as a number. */
export const SECTION_ROWS = 50;
/** The wait after the project changed: typing on the canvas does not read it on each key. */
export const SECTION_WAIT = 300;

/** The objects whose card has the section: a risk and a control, a role for what it owns, a document for what it is evidence of. */
const OBJECTS: ReadonlySet<string> = new Set(['risk', 'control', 'role', 'document']);
/** No name of an element is shown, so no model is read. */
const NO_MODELS: RecordModels = { drafts: new Map(), versions: new Map() };

interface Group {
  /** The saved version the rows are about; `undefined` for the rest. */
  readonly version?: { readonly id: string; readonly name: string | undefined } | undefined;
  readonly rows: readonly QualityRow[];
}

/** What the section says of `subject`; `null` when there is none to draw. */
function sectionOf(document: ProjectDocument, subject: QualitySubject, today: string, locale: 'en' | 'es') {
  if (!qualityEnabled(document)) return null;
  let filters: QualityFilters;
  if ('object' in subject) {
    const { type, id } = subject.object;
    if (!OBJECTS.has(type)) return null;
    filters = { object: `${type}/${id}` };
  } else {
    const process = processesOf(document).find((p) => p.slug === subject.process)?.id;
    if (process === undefined) return null;
    filters = { process, ...(subject.element === undefined ? {} : { element: subject.element }) };
  }
  const options = { ...filters, today, locale, persons: true };
  const list = qualityList(document, NO_MODELS, { ...options, limit: SECTION_ROWS });
  const how = (more: QualityFilters): number => qualityList(document, NO_MODELS, { ...options, ...more, limit: 0 }).total;

  // Of an element: what is about a saved version goes under its name, newest version first.
  const groups: Group[] = [];
  let rest = list.records;
  if (filters.element !== undefined && rest.length > 0) {
    // The versions some record names with this element; which rows concern each is the engine's answer.
    const named = new Set((document.qualityRecords ?? []).flatMap((r) => (r.about ?? []).flatMap((e) => {
      const { process, element, version } = e as { process?: string; element?: string; version?: string };
      return process === filters.process && element === filters.element && version !== undefined ? [version] : [];
    })));
    const cards = [...document.versions ?? []].reverse();
    for (const id of [...cards.map((c) => c.id).filter((v) => named.has(v)), ...[...named].filter((v) => !cards.some((c) => c.id === v))]) {
      const of = new Set(qualityList(document, NO_MODELS, { ...options, version: id, references: 0 }).records.map((r) => `${r.type}/${r.id}`));
      const rows = rest.filter((r) => of.has(`${r.type}/${r.id}`));
      if (rows.length === 0) continue;
      rest = rest.filter((r) => !rows.includes(r));
      groups.push({ version: { id, name: cards.find((c) => c.id === id)?.name }, rows });
    }
  }
  if (rest.length > 0) groups.unshift({ rows: rest });

  return {
    filters,
    groups,
    total: list.total,
    pending: list.total === 0 ? 0 : how({ state: 'pending' }),
    overdue: list.total === 0 ? 0 : how({ overdue: true }),
    unreadable: list.counts.unreadable,
  };
}

/** The project as the section uses it: what makes it read again is not what was typed on the canvas. */
function useProject(host: QualityHost, wait: number, on: boolean): ProjectDocument | null {
  const [document, setDocument] = useState<ProjectDocument | null>(null);
  const first = useRef(true);
  useEffect(() => {
    // Off: nothing is read, and once on it is read at once.
    if (!on) { first.current = true; return undefined; }
    let live = true;
    const read = (): void => {
      // A project that cannot be read draws no section; the card says its own refusal.
      host.current().then((now) => { if (live) setDocument(now); }, () => { if (live) setDocument(null); });
    };
    const timer = first.current ? undefined : setTimeout(read, wait);
    if (first.current) read();
    first.current = false;
    return () => { live = false; clearTimeout(timer); };
  }, [host.revision, on]); // eslint-disable-line react-hooks/exhaustive-deps
  // StrictMode runs the effects twice on mount.
  useEffect(() => () => { first.current = true; }, []);
  return on ? document : null;
}

export function QualitySection({ on, host, subject, onShowAll, onOpen, onLeave, className = '', wait = SECTION_WAIT }: QualityCards & {
  readonly subject: QualitySubject;
  /** Closes what the section is in, before the app goes somewhere else. */
  readonly onLeave?: (() => void) | undefined;
  readonly className?: string | undefined;
  readonly wait?: number | undefined;
}): React.JSX.Element | null {
  const S = useStrings().calidad;
  const L = S.lista;
  const T = S.seccion;
  const locale = useLocale();
  const texts = qualityTexts(locale);
  const states = texts.qualityStateLabels() as Readonly<Record<RecordType, Readonly<Record<string, string>>>>;
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const project = useProject(host, wait, on);
  const key = JSON.stringify(subject);
  const today = host.today();
  // By what it reads, not by the document: a new one with the same records costs nothing.
  const view = useMemo(
    () => (project === null ? null : sectionOf(project, subject, today, locale)),
    [project?.quality, project?.qualityRecords, project?.versions, project?.problems, project === null, key, today, locale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** The record whose window was asked for from here, so that the focus is not lost with its row. */
  const from = useRef<string | null>(null);
  /** What a window of a row last wrote: `seen` is the project as it was read then, `records` as the write left it. */
  const [written, setWritten] = useState<{ readonly of: string; readonly said: string; readonly seen: ProjectDocument | null; readonly records: ProjectDocument['qualityRecords'] } | null>(null);
  /** As it is when the window says what it wrote, which is later than the click of its row. */
  const read = useRef(project);
  read.current = project;
  // Read again without what was written («Undo last catalog change», another change): no longer said.
  const stale = written !== null && project !== written.seen && project?.qualityRecords !== written.records;
  useEffect(() => { if (stale) setWritten(null); }, [stale]);
  // A change made in the window can take that row away, or move it, a moment after the focus went back to it.
  useLayoutEffect(() => {
    const at = window.document.activeElement;
    if (from.current === null || (at !== null && at !== window.document.body)) return;
    const rows = [...heading.current?.parentElement?.querySelectorAll<HTMLElement>('[data-record]') ?? []];
    (rows.find((r) => r.dataset['record'] === from.current) ?? heading.current)?.focus();
  }, [view]);
  if (view === null) return null;

  // Two records of one name are told apart: the day of an audit or a finding (never of an action), else a number.
  const shownRows = new Map(view.groups.flatMap((g) => g.rows).map((r) => [`${r.type}/${r.id}`, r]));
  const names = new Map((host.showIds ? [] : apart(
    [...shownRows].map(([value, r]) => ({ value, label: r.name })),
    (value) => { const r = shownRows.get(value)!; return r.type === 'quality-action' ? undefined : r.foundOn ?? r.doneOn ?? r.dueOn ?? r.closedOn; },
  )).map((c) => [c.value, c.label]));

  function when(r: QualityRow): React.ReactNode {
    if (r.overdue) return <strong className="calidad-vencido">{L.vencido(r.dueOn!)}</strong>;
    if (r.verifiedOn !== undefined) return L.verificado(r.verifiedOn);
    if (r.closedOn !== undefined) return L.cerrado(r.closedOn);
    if (r.doneOn !== undefined) return L.hecho(r.doneOn);
    return r.dueOn === undefined ? null : L.vence(r.dueOn);
  }

  function row(r: QualityRow): React.JSX.Element {
    const date = when(r);
    const via = r.via === undefined ? undefined : r.findings?.find((f) => f.id === r.via);
    return (
      <li key={`${r.type}/${r.id}`}>
        <div className="calidad-seccion-que">
          <button
            type="button" className="calidad-enlace calidad-nombre" data-record={`${r.type}/${r.id}`}
            onClick={(e) => {
              // The window gives the focus back to what had it, and a click does not give it in every browser.
              e.currentTarget.focus();
              from.current = `${r.type}/${r.id}`;
              setWritten(null);
              const onWritten = (said: string): void => void host.current().then((now) => setWritten({ of: key, said, seen: read.current, records: now.qualityRecords }), () => {});
              onOpen({ type: r.type, id: r.id, name: r.name, leave: onLeave, onWritten });
            }}
          >{names.get(`${r.type}/${r.id}`) ?? r.name}</button>
          {host.showIds && <span className="registro-id">{r.id}</span>}
          {r.via !== undefined && <span className="calidad-seccion-via">{L.porHallazgo(via?.name ?? r.via)}</span>}
        </div>
        <div className="calidad-seccion-estado">
          <span>{L.tipos[r.type]}</span>
          <span>{states[r.type][r.state] ?? r.state}{r.effective === false && <> · <strong>{L.noEficaz}</strong></>}</span>
          {date !== null && <span>{date}</span>}
        </div>
      </li>
    );
  }

  const listed = view.groups.reduce((n, g) => n + g.rows.length, 0);
  return (
    // As the list: a key held on the button that closed a window over this does not press what gets the focus back.
    <section
      className={`ficha-seccion calidad-seccion ${className}`} data-seccion="quality" aria-labelledby={id}
      onClickCapture={ignoreSecondClick} onKeyDownCapture={ignoreHeldKey}
    >
      <h3 ref={heading} id={id} tabIndex={-1}>{S.ventana.titulo}{view.total > 0 && <span className="ficha-conteo">{view.total}</span>}</h3>
      {/* There before its text, so that it is announced. */}
      <p role="status" className="calidad-nota calidad-seccion-escrito">{written?.of === key && !stale ? written.said : ''}</p>
      {view.pending > 0 && (
        <p className="calidad-seccion-resumen">
          <span>{T.pendientes(view.pending)}</span>
          {/* The overdue ones are among the pending. */}
          {view.overdue > 0 && <> (<strong className="calidad-vencido">{T.vencidos(view.overdue)}</strong>)</>}
        </p>
      )}
      {view.total === 0 && <p className="calidad-seccion-vacio">{T.ninguno}</p>}
      {view.groups.map((g) => (
        <div key={g.version?.id ?? ''} className="calidad-seccion-grupo">
          {g.version !== undefined && <h4 id={`${id}-${g.version.id}`}>{g.version.name === undefined ? `${g.version.id} — ${L.versionNoEsta}` : T.version(g.version.name)}</h4>}
          <ul aria-labelledby={g.version === undefined ? id : `${id}-${g.version.id}`}>{g.rows.map(row)}</ul>
        </div>
      ))}
      {view.unreadable > 0 && <p className="calidad-seccion-ilegibles">{texts.qualityUnreadRecords(view.unreadable)}</p>}
      {view.total > 0 && (
        <p className="calidad-seccion-pie">
          {view.total > listed && <span>{T.mas(view.total - listed)}</span>}
          <button type="button" className="calidad-enlace" onClick={() => { onLeave?.(); onShowAll(view.filters); }}>{T.verLista}</button>
        </p>
      )}
    </section>
  );
}
