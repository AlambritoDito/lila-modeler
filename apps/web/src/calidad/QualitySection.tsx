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
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useLocale, useStrings } from '../i18n';
import { Ventana } from '../versiones/Ventana';
import { qualityTexts } from './comun';
import type { QualityHost } from './host';
import { QualityForm, type FormTarget, type QualityFormHandle } from './QualityForm';
import './calidad.css';

/** What the app gives a card or the panel so that it shows the records; without it there is no section. */
export interface QualityCards {
  readonly host: QualityHost;
  /** Opens the list of § 7.1 with these filters. The card has closed by then. */
  readonly onShowAll: (filters: QualityFilters) => void;
  /** Goes to what an entry of a record is about, asked for from its form. The card has closed by then. */
  readonly onGoTo: (target: QualityTarget) => void;
  /** Opens a saved version read-only (#1236). Without it the form offers no button for it. */
  readonly onOpenVersion?: ((version: string, element?: string) => void) | undefined;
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
function useProject(host: QualityHost, wait: number): ProjectDocument | null {
  const [document, setDocument] = useState<ProjectDocument | null>(null);
  const first = useRef(true);
  useEffect(() => {
    let live = true;
    const read = (): void => {
      // A project that cannot be read draws no section; the card says its own refusal.
      host.current().then((now) => { if (live) setDocument(now); }, () => { if (live) setDocument(null); });
    };
    const timer = first.current ? undefined : setTimeout(read, wait);
    if (first.current) read();
    first.current = false;
    return () => { live = false; clearTimeout(timer); };
  }, [host.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  // StrictMode runs the effects twice on mount.
  useEffect(() => () => { first.current = true; }, []);
  return document;
}

export function QualitySection({ host, subject, onShowAll, onGoTo, onOpenVersion, onLeave, className = '', wait = SECTION_WAIT }: QualityCards & {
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
  const [open, setOpen] = useState<(RecordKey & { readonly name: string }) | null>(null);
  const project = useProject(host, wait);
  const key = JSON.stringify(subject);
  const today = host.today();
  // By what it reads, not by the document: a new one with the same records costs nothing.
  const view = useMemo(
    () => (project === null ? null : sectionOf(project, subject, today, locale)),
    [project?.quality, project?.qualityRecords, project?.versions, project?.problems, project === null, key, today, locale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const window_ = open === null ? null : createPortal(
    <RecordWindow
      key={`${open.type}/${open.id}`} host={host} record={open} opensVersions={onOpenVersion !== undefined}
      onClose={(deleted) => { setOpen(null); if (deleted) heading.current?.focus(); }}
      onGoTo={(target) => {
        flushSync(() => setOpen(null));
        onLeave?.();
        if ('version' in target && target.version !== undefined && onOpenVersion !== undefined) onOpenVersion(target.version.id, target.element?.id);
        else onGoTo(target);
      }}
    />,
    window.document.body,
  );
  if (view === null) return window_;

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
          <button type="button" className="calidad-enlace calidad-nombre" onClick={() => setOpen({ type: r.type, id: r.id, name: r.name })}>{r.name}</button>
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
      {(view.overdue > 0 || view.pending > 0) && (
        <p className="calidad-seccion-resumen">
          {view.overdue > 0 && <strong className="calidad-vencido">{T.vencidos(view.overdue)}</strong>}
          {view.pending > 0 && <span>{T.pendientes(view.pending)}</span>}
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
      {window_}
    </section>
  );
}

/** React bubbles `cancel` too; its types do not say a `div` can hear it. */
const WITHOUT_CANCEL: object = { onCancel: (e: React.SyntheticEvent) => e.stopPropagation() };

/** The form of one record in a window of its own, over the card or the panel; linked records open over it. */
function RecordWindow({ host, record, opensVersions, onClose, onGoTo }: {
  readonly host: QualityHost;
  readonly record: RecordKey & { readonly name: string };
  readonly opensVersions: boolean;
  readonly onClose: (deleted: boolean) => void;
  readonly onGoTo: (target: QualityTarget) => void;
}): React.JSX.Element {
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

  async function open(target: FormTarget): Promise<void> {
    const name = 'id' in target ? (await host.current()).qualityRecords?.find((r) => r.type === target.type && r.id === target.id)?.name ?? target.id : F.nuevos[target.type];
    setWritten(null);
    setForms((all) => [...all, { target, n: ++opened.current, name }]);
  }

  return (
    // The events of the window bubble in React to the card it was opened from: Escape here is not Escape there.
    <div onKeyDown={(e) => e.stopPropagation()} {...WITHOUT_CANCEL}>
      <Ventana
        title={S.ventana.titulo} size="ancha" onClose={() => onClose(deleted.current)}
        canClose={() => leaving.current || form.current === null || form.current.mayLeave(close)}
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
