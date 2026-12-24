/**
 * "Quality records" on a card or in the panel of an element (#1307, RM-10 § 5.4): beside what the card
 * says, never part of it or of its export. The records that concern what is shown are `qualityList`'s,
 * in its order, with what came through a finding marked; this view filters and computes nothing of its
 * own. While the switch is off, and until it is known, it draws nothing at all. A row opens the form in
 * a window over the card.
 */
import {
  processesOf, qualityEnabled, qualityList,
  type ProjectDocument, type QualityFilters, type QualityRow, type QualityTarget, type RecordKey, type RecordModels, type RecordType,
} from '@lila-modeler/engine/project';
import { createRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useLocale, useStrings } from '../i18n';
import { Ventana } from '../versiones/Ventana';
import { qualityTexts } from './comun';
import type { QualityHost } from './host';
import { QualityForm, type FormTarget, type QualityFormHandle } from './QualityForm';
import './calidad.css';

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
  /** Goes to what an entry of a record is about, asked for from its form. The card has closed by then. */
  readonly onGoTo: (target: QualityTarget) => void;
  /** Opens a saved version read-only (#1236). Without it the form offers no button for it. */
  readonly onOpenVersion?: ((target: QualityTarget) => void) | undefined;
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

export function QualitySection({ on, host, subject, onShowAll, onGoTo, onOpenVersion, onLeave, className = '', wait = SECTION_WAIT }: QualityCards & {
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
  const opened = useRef<ReturnType<typeof openRecordWindow> | null>(null);
  const key = JSON.stringify(subject);
  const today = host.today();
  // By what it reads, not by the document: a new one with the same records costs nothing.
  const view = useMemo(
    () => (project === null ? null : sectionOf(project, subject, today, locale)),
    [project?.quality, project?.qualityRecords, project?.versions, project?.problems, project === null, key, today, locale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const windowProps: Omit<RecordWindowProps, 'record' | 'handle'> = {
    host, opensVersions: onOpenVersion !== undefined,
    onClose: (deleted) => { opened.current = null; if (deleted) heading.current?.focus(); },
    onGoTo: (target) => {
      // The window first: the app may look for an open dialog.
      opened.current?.close();
      onLeave?.();
      // From the form: a version is opened read-only or not at all, never its working draft in its place.
      if ('version' in target && target.version !== undefined) onOpenVersion?.(target);
      else onGoTo(target);
    },
  };
  useEffect(() => { opened.current?.update(windowProps); });
  // A section that goes takes its window along, unless something was typed there: then the window asks.
  useEffect(() => () => { opened.current?.release(); }, []);
  if (view === null) return null;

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
          <button type="button" className="calidad-enlace calidad-nombre" onClick={() => { opened.current = openRecordWindow({ ...windowProps, record: { type: r.type, id: r.id, name: r.name } }); }}>{r.name}</button>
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
    <section className={`ficha-seccion calidad-seccion ${className}`} data-seccion="quality" aria-labelledby={id}>
      <h3 ref={heading} id={id} tabIndex={-1}>{S.ventana.titulo}{view.total > 0 && <span className="ficha-conteo">{view.total}</span>}</h3>
      {view.pending > 0 && (
        <p className="calidad-seccion-resumen">
          <span>{T.pendientes(view.pending)}</span>
          {view.overdue > 0 && <>, <strong className="calidad-vencido">{T.vencidos(view.overdue)}</strong></>}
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

interface RecordWindowHandle {
  /** The person can lose nothing by it. */
  readonly close: () => void;
  /** Closes, or asks about what was typed. */
  readonly release: () => void;
}

interface RecordWindowProps {
  readonly host: QualityHost;
  readonly record: RecordKey & { readonly name: string };
  readonly opensVersions: boolean;
  readonly handle: Ref<RecordWindowHandle>;
  readonly onClose: (deleted: boolean) => void;
  readonly onGoTo: (target: QualityTarget) => void;
}

/**
 * The window of a record in a React root of its own: a card or the panel may drop the section at any
 * moment (its element is no longer selected, the card can no longer be read), and what is typed in
 * the form must not go with it.
 */
function openRecordWindow(first: Omit<RecordWindowProps, 'handle'>) {
  const box = window.document.body.appendChild(window.document.createElement('div'));
  const root = createRoot(box);
  const handle = createRef<RecordWindowHandle>();
  let props = first;
  let gone = false;
  const draw = (): void => root.render(
    <RecordWindow
      {...props} handle={handle}
      onClose={(deleted) => {
        gone = true;
        // Not from inside its own event.
        queueMicrotask(() => { root.unmount(); box.remove(); });
        props.onClose(deleted);
      }}
    />,
  );
  // At once, so that what follows the click finds the window there.
  flushSync(draw);
  return {
    update: (next: Omit<RecordWindowProps, 'record' | 'handle'>): void => { if (!gone) { props = { ...next, record: props.record }; draw(); } },
    close: (): void => handle.current?.close(),
    release: (): void => { queueMicrotask(() => handle.current?.release()); },
  };
}

/** The form of one record in a window of its own, over the card or the panel; linked records open over it. */
function RecordWindow({ host, record, opensVersions, handle, onClose, onGoTo }: RecordWindowProps): React.JSX.Element {
  const S = useStrings().calidad;
  const F = S.formulario;
  const [forms, setForms] = useState<readonly { readonly target: FormTarget; readonly n: number; readonly name: string }[]>(() => [{ target: { type: record.type, id: record.id }, n: 0, name: record.name }]);
  const [written, setWritten] = useState<string | null>(null);
  const opened = useRef(0);
  const form = useRef<QualityFormHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  /** What was typed is discarded or saved: the close goes on. */
  const leaving = useRef(false);
  const deleted = useRef(false);
  // Through the button of the window, which shows the card again and gives the focus back.
  const close = (): void => {
    leaving.current = true;
    body.current?.closest('dialog')?.querySelector<HTMLButtonElement>(':scope > header button')?.click();
  };
  const shown = forms.at(-1)!;
  const mayClose = (): boolean => leaving.current || form.current === null || form.current.mayLeave(close);
  useImperativeHandle(handle, () => ({ close, release: () => { if (mayClose()) close(); } }));

  async function open(target: FormTarget): Promise<void> {
    const name = 'id' in target ? (await host.current()).qualityRecords?.find((r) => r.type === target.type && r.id === target.id)?.name ?? target.id : F.nuevos[target.type];
    setWritten(null);
    setForms((all) => [...all, { target, n: ++opened.current, name }]);
  }

  return (
    // Its keys are not the app's: nothing behind the window hears them.
    <div onKeyDown={(e) => e.stopPropagation()}>
      <Ventana
        title={S.ventana.titulo} size="ancha" onClose={() => onClose(deleted.current)}
        canClose={mayClose} onEscape={() => { form.current?.escape(); return form.current !== null; }}
      >
        <div ref={body} className="calidad-vista">
          {written !== null && <p role="status" className="calidad-nota">{written}</p>}
          <QualityForm
            key={shown.n} handle={form} host={host} target={shown.target} opensVersions={opensVersions}
            backLabel={forms.length > 1 ? F.volver(forms.at(-2)!.name) : S.seccion.volver}
            onOpen={(target) => void open(target)} onGoTo={onGoTo}
            onClose={(result) => {
              if (result !== undefined) setWritten(result.deleted === true ? S.cambios.eliminado(result.name) : F.guardado(result.name));
              if (forms.length > 1) setForms((all) => all.slice(0, -1));
              else { deleted.current = result?.deleted === true; close(); }
            }}
          />
        </div>
      </Ventana>
    </div>
  );
}
