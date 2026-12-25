/**
 * The list of audits, findings and actions (#1303, RM-10 §§ 7.1, 7.2): the filters, the number of
 * overdue items, the excluded files and the rows. It filters, orders and computes nothing of its own:
 * rows, order, overdue and what an action concerns are `qualityList`'s. Nothing here writes.
 */
import {
  QUALITY_STATES, qualityList, recordModels, versionModelReader,
  type ProjectDocument, type QualityFilters, type QualityReference, type QualityRow, type QualityTarget, type RecordModels, type RecordType,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type Ref } from 'react';
import { useLocale, useStrings } from '../i18n';
import { BotonMas } from '../ProcessCard';
import { FILAS_POR_TANDA } from '../RiskRegister';
import { qualityTexts, reason } from './comun';
import type { QualityHost } from './host';

export interface RecordKey { readonly type: RecordType; readonly id: string }

export interface QualityListHandle {
  /** Puts the focus on the row of the record, or on the number of records when it is not listed. */
  readonly focusRecord: (key: RecordKey) => void;
}

export interface QualityListProps {
  readonly host: QualityHost;
  /** The project as the view read it for this revision. */
  readonly document: ProjectDocument;
  /** Opens a record; without it the names of the rows are text. */
  readonly onOpenRecord?: ((key: RecordKey) => void) | undefined;
  /** Goes to what a record is about: a process or an element of it, a risk or a control. Only what resolves is offered. */
  readonly onGoTo: (target: QualityTarget) => void;
  /** Opens the saved version a target names; without it such a target is text (#1236). */
  readonly onOpenVersion?: ((target: QualityTarget) => void) | undefined;
  /** The filters to open with (#1307); every state is then shown, unless it says one. */
  readonly initialFilter?: QualityFilters | undefined;
  readonly handle?: Ref<QualityListHandle> | undefined;
}

interface Filters {
  /** `unfinished` (the first view), `all`, or a state token or `pending` of the engine. */
  readonly show: string;
  readonly type: RecordType | '';
  readonly kind: string;
  readonly overdue: boolean;
  readonly process: string;
  readonly element: string;
  readonly version: string;
  readonly object: string;
  readonly audit: string;
  readonly finding: string;
}

const FIRST: Filters = { show: 'unfinished', type: '', kind: '', overdue: false, process: '', element: '', version: '', object: '', audit: '', finding: '' };
/** The filters that are behind "More filters", in the order they are shown in. */
const MORE = ['kind', 'process', 'element', 'version', 'object', 'audit', 'finding'] as const;
type More = (typeof MORE)[number];
const TYPES: readonly RecordType[] = ['quality-audit', 'quality-finding', 'quality-action'];
const KINDS: Readonly<Record<RecordType, readonly ('nonconformity' | 'observation' | 'corrective' | 'preventive')[]>> = {
  'quality-audit': [], 'quality-finding': ['nonconformity', 'observation'], 'quality-action': ['corrective', 'preventive'],
};
const STATES = ['pending', 'planned', 'open', 'done', 'closed', 'dismissed', 'verified', 'cancelled'] as const;

function filtersOf(given: QualityFilters | undefined): Filters {
  if (given === undefined) return FIRST;
  return {
    show: given.state ?? 'all', type: given.type ?? '', kind: given.kind ?? '', overdue: given.overdue === true,
    process: given.process ?? '', element: given.element ?? '', version: given.version ?? '', object: given.object ?? '',
    audit: given.audit ?? '', finding: given.finding ?? '',
  };
}

interface Data {
  readonly document: ProjectDocument;
  readonly models: RecordModels;
}

/** The filters without an audit or finding the project does not have: what is shown as a filter is what filters. */
function kept(f: Filters, project: ProjectDocument): Filters {
  const has = (type: RecordType, id: string): boolean => project.qualityRecords?.some((r) => r.type === type && r.id === id) === true;
  const audit = has('quality-audit', f.audit) ? f.audit : '';
  const finding = has('quality-finding', f.finding) ? f.finding : '';
  return audit === f.audit && finding === f.finding ? f : { ...f, audit, finding };
}

/** The first `limit` rows that pass, and how many pass in all. */
function listed(data: Data, today: string, f: Filters, limit: number, locale: 'en' | 'es') {
  const given = (text: string): string | undefined => (text === '' ? undefined : text);
  const process = given(f.process);
  const options = {
    today, locale,
    // On screen ids show as written (§ 11), and every reference is asked for (#1303).
    persons: true, references: Number.MAX_SAFE_INTEGER,
    type: given(f.type) as RecordType | undefined, kind: given(f.kind), overdue: f.overdue ? true : undefined,
    process, element: process === undefined ? undefined : given(f.element), version: process === undefined ? undefined : given(f.version),
    object: given(f.object),
    // `kept` has let go of one that names no record: the engine would refuse it.
    audit: given(f.audit), finding: given(f.finding),
  };
  if (f.show !== 'unfinished') {
    const answer = qualityList(data.document, data.models, { ...options, state: f.show === 'all' ? undefined : f.show, limit });
    return { ...answer, rows: answer.records };
  }
  // The first view (§ 7.2): the pending records, then the actions done and not verified. Both in the engine's order,
  // and every pending record goes before any other in it (§ 7.1), so the two answers one after the other are that order.
  const pending = qualityList(data.document, data.models, { ...options, state: 'pending', limit });
  const done = f.type === '' || f.type === 'quality-action'
    ? qualityList(data.document, data.models, { ...options, type: 'quality-action', state: 'done', limit: limit - pending.records.length })
    : null;
  return { ...pending, total: pending.total + (done?.total ?? 0), rows: done === null ? pending.records : [...pending.records, ...done.records] };
}

interface Choice { readonly value: string; readonly label: string }

/** Choices with the same label are told apart by `more` of each, and by a number when that does not do it. */
export function apart(list: readonly Choice[], more: (value: string) => string | undefined): Choice[] {
  const repeated = (all: readonly Choice[]): ((label: string) => boolean) => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const { label } of all) (seen.has(label) ? twice : seen).add(label);
    return (label) => twice.has(label);
  };
  let twice = repeated(list);
  const named = list.map((c) => (twice(c.label) ? { value: c.value, label: [c.label, more(c.value)].filter(Boolean).join(' · ') } : c));
  twice = repeated(named);
  // A number never makes the text of another choice: a name may itself end in "(1)".
  const taken = new Set(named.map((c) => c.label));
  const numbers = new Map<string, number>();
  return named.map((c) => {
    if (!twice(c.label)) return c;
    let n = numbers.get(c.label) ?? 0;
    let label: string;
    do label = `${c.label} (${++n})`; while (taken.has(label));
    numbers.set(c.label, n);
    taken.add(label);
    return { value: c.value, label };
  });
}

/**
 * What the filters can be set to: what the records name, as the engine resolves it, so that no choice
 * leads to an empty list by itself. No person: an owner is offered when it is a role of the catalog.
 */
function choices(data: Data, today: string, process: string, showIds: boolean, locale: 'en' | 'es', said: (ref: QualityReference) => string, version: (name: string) => string, gone: (id: string) => string) {
  const rows = qualityList(data.document, data.models, { today, locale, persons: true, references: Number.MAX_SAFE_INTEGER }).records;
  /** The day that tells an audit or a finding from another of the same name; by `name/id`, since another kind may have the same id. */
  const days = new Map<string, string | undefined>();
  type Name = 'process' | 'element' | 'version' | 'risk' | 'control' | 'role' | 'document' | 'audit' | 'finding';
  const found: Record<Name, Map<string, string>> = {
    process: new Map(), element: new Map(), version: new Map(), risk: new Map(), control: new Map(), role: new Map(), document: new Map(), audit: new Map(), finding: new Map(),
  };
  const add = (name: Name, id: string, label: string, better: boolean): void => {
    if (better || !found[name].has(id)) found[name].set(id, label);
  };
  for (const row of rows) {
    if (row.type !== 'quality-action') days.set(`${row.type === 'quality-audit' ? 'audit' : 'finding'}/${row.id}`, row.foundOn ?? row.doneOn ?? row.dueOn ?? row.closedOn);
    if (row.type === 'quality-audit') add('audit', row.id, row.name, true);
    if (row.type === 'quality-finding') add('finding', row.id, row.name, true);
    if (row.owner?.resolved === true) add('role', row.owner.id, said(row.owner), true);
    for (const e of row.evidence ?? []) if (e.resolved === true) add('document', e.id, said(e), true);
    for (const t of row.about ?? []) {
      if ('object' in t) {
        if (t.object.type === 'risk' || t.object.type === 'control') add(t.object.type, t.object.id, said(t.object), t.object.resolved === true);
        continue;
      }
      add('process', t.process.id, said(t.process), t.process.resolved === true);
      if (t.process.id !== process) continue;
      if (t.version !== undefined) add('version', t.version.id, t.version.resolved === true ? version(t.version.name!) : gone(t.version.id), t.version.resolved === true);
      if (t.element !== undefined) add('element', t.element.id, t.element.name ?? said(t.element), t.element.name !== null);
    }
  }
  const sorted = (name: Name): Choice[] => [...found[name]].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, locale));
  // Two of one name are two choices: each is told apart, by the day of an audit or a finding, by the id when ids show.
  const told = (name: Name): Choice[] => apart(sorted(name), (value) => (showIds ? value : days.get(`${name}/${value}`)));
  const objects = (name: 'risk' | 'control' | 'role' | 'document'): Choice[] => told(name).map((c) => ({ value: `${name}/${c.value}`, label: c.label }));
  return {
    process: told('process'), element: told('element'), version: told('version'), audit: told('audit'), finding: told('finding'),
    risk: objects('risk'), control: objects('control'), role: objects('role'), document: objects('document'),
  };
}

export function QualityList({ host, document: project, onOpenRecord, onGoTo, onOpenVersion, initialFilter, handle }: QualityListProps): React.JSX.Element {
  const S = useStrings().calidad;
  const L = S.lista;
  const loading = S.vista.leyendo;
  const locale = useLocale();
  const texts = qualityTexts(locale);
  const states = texts.qualityStateLabels() as Readonly<Record<RecordType, Readonly<Record<string, string>>>>;
  const id = useId();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState(() => filtersOf(initialFilter));
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(FILAS_POR_TANDA);
  const box = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLParagraphElement>(null);
  /** The record whose row has the focus, to give it back when the rows are computed again. */
  const focused = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    // The names of the elements take reading the models: the rows of before stay up meanwhile.
    recordModels(project, versionModelReader(project, host.read)).then(
      (models) => {
        if (!live) return;
        setError(null);
        setFilters((f) => kept(f, project));
        setData({ document: project, models });
      },
      (e: unknown) => { if (live) setError(reason(e, locale)); },
    );
    return () => { live = false; };
  }, [project]); // eslint-disable-line react-hooks/exhaustive-deps

  // Asked each time the list is worked out, and the window that gets the focus back works it out: it can stay open past midnight.
  const today = host.today();
  const [, look] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);

  const answer = useMemo(() => (data === null ? null : listed(data, today, filters, limit, locale)), [data, today, filters, limit, locale]);
  /** The overdue records among those the other filters keep: what pressing the button lists. */
  const overdue = useMemo(
    // Only a pending record can be overdue, so the first view asks the engine once.
    () => (data === null ? 0 : listed(data, today, { ...filters, overdue: true, show: filters.show === 'unfinished' ? 'pending' : filters.show }, 0, locale).total),
    [data, today, filters, locale],
  );

  const said = (ref: QualityReference): string => (ref.resolved === true ? ref.name ?? ref.id : ref.resolved === null ? ref.id : `${ref.id} — ${L.noEsta}`);
  const goneVersion = (version: string): string => `${version} — ${L.noEsta}`;
  const chosen = MORE.filter((name) => filters[name] !== '');
  const options = useMemo(
    () => (data === null || (!open && chosen.length === 0) ? null : choices(data, today, filters.process, host.showIds, locale, said, L.numeroDeVersion, goneVersion)),
    [data, today, filters.process, host.showIds, open, chosen.length === 0, locale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** The row of `key`, found by comparing: an id is the user's text and does not go into a selector. */
  const rowOf = (key: string): HTMLElement | undefined => [...box.current?.querySelectorAll<HTMLElement>('tr[data-record]') ?? []].find((tr) => tr.dataset['record'] === key);
  const focusRow = (key: string, options?: FocusOptions): void => {
    const row = rowOf(key);
    (row?.querySelector<HTMLElement>('th button, th[tabindex]') ?? count.current)?.focus(options);
  };
  /** A record just written whose row is not drawn yet: the rows are computed after its names are read. */
  const awaited = useRef<string | null>(null);
  useImperativeHandle(handle, () => ({
    focusRecord: (key) => {
      const wanted = `${key.type}/${key.id}`;
      awaited.current = rowOf(wanted) === undefined ? wanted : null;
      focusRow(wanted);
    },
  }));
  // Rows that moved or went take the focus with them: it goes back to the same record, or to the number of records.
  useLayoutEffect(() => {
    const at = window.document.activeElement;
    // Without scrolling: the person may have gone elsewhere in the list since.
    if (focused.current !== null && (at === null || at === window.document.body)) focusRow(focused.current, { preventScroll: true });
    // Only while the focus still waits where it was put: the person may have gone on.
    else if (awaited.current !== null && at === count.current && rowOf(awaited.current) !== undefined) {
      focusRow(awaited.current);
      awaited.current = null;
    }
  }, [answer]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A change of filter starts again from the first rows, and drops what the new one makes meaningless. */
  function set(change: Partial<Filters>): void {
    const next = { ...filters, ...change };
    if (next.process !== filters.process) Object.assign(next, { element: '', version: '' });
    if (next.type !== '') {
      if (STATES.includes(next.show as never) && next.show !== 'pending' && !QUALITY_STATES[next.type].includes(next.show)) next.show = FIRST.show;
      if (next.kind !== '' && !KINDS[next.type].includes(next.kind as never)) next.kind = '';
    }
    setFilters(next);
    setLimit(FILAS_POR_TANDA);
  }

  if (error !== null) return <p className="catalogo-error" role="alert">{error}</p>;
  if (data === null || answer === null) return <p className="calidad-nota" role="status">{loading}</p>;

  const total = answer.counts.audits + answer.counts.findings + answer.counts.actions;
  const atFirst = (Object.keys(FIRST) as (keyof Filters)[]).every((k) => filters[k] === FIRST[k]);

  const select = (label: string, value: string, onChange: (value: string) => void, children: React.ReactNode): React.JSX.Element => (
    <label className="calidad-campo">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </label>
  );
  const optionsOf = (list: readonly Choice[]): React.JSX.Element[] => list.map((c) => <option key={c.value} value={c.value}>{c.label}</option>);
  /** A choice given from outside may be in no record: it stays selected, shown by what it is. */
  const any = (name: More, list: readonly Choice[]): React.JSX.Element => (
    <>
      <option value="">{L.cualquiera}</option>
      {filters[name] !== '' && !list.some((c) => c.value === filters[name]) && <option value={filters[name]}>{labelOf(name)}</option>}
    </>
  );
  const listOf = (name: Exclude<More, 'kind'>): readonly Choice[] =>
    name === 'object' ? [...options!.risk, ...options!.control, ...options!.role, ...options!.document] : options![name];

  /** What a filter that is set says, by name where the repository has one. */
  function labelOf(name: More): string {
    const value = filters[name];
    if (name === 'kind') return L.clases[value as keyof typeof L.clases] ?? value;
    const found = listOf(name).find((c) => c.value === value)?.label;
    if (found !== undefined) return found;
    const at = value.indexOf('/');
    const bare = name === 'object' ? value.slice(at + 1) : value;
    const known = name === 'object' ? data!.document.catalog?.find((o) => `${o.type}/${o.id}` === value)?.name
      : name === 'process' ? data!.document.process?.id === value ? data!.document.process.name : data!.document.processes?.find((p) => p.id === value)?.name
        : name === 'version' ? data!.document.versions?.find((v) => v.id === value)?.name
          : undefined;
    return known ?? bare;
  }

  const words = { kind: L.clase, process: L.proceso, element: L.elemento, version: L.version, audit: L.auditoria, finding: L.hallazgo } as const;
  const kinds = filters.type === '' ? TYPES.flatMap((t) => KINDS[t]) : KINDS[filters.type];

  function target(t: QualityTarget, i: number): React.JSX.Element {
    let label: string;
    let goes: boolean;
    let go: typeof onOpenVersion = onGoTo;
    if ('object' in t) {
      const { type, resolved } = t.object;
      goes = resolved === true;
      const name = said(t.object);
      label = type === 'risk' ? L.riesgo(name) : type === 'control' ? L.control(name) : `${type}: ${name}`;
    } else {
      const { process, version, element } = t;
      if (version !== undefined) go = onOpenVersion;
      // A kept version resolves even when its process is gone.
      goes = (version === undefined ? process.resolved : version.resolved) === true && element?.resolved !== false;
      label = [
        said(process),
        ...(version === undefined ? [] : [version.resolved === true ? L.numeroDeVersion(version.name!) : `${version.id} — ${L.versionNoEsta}`]),
        ...(element === undefined ? [] : [said(element)]),
      ].join(' · ');
    }
    return (
      <li key={i}>
        {!goes ? <span className="no-resuelto">{label}</span>
          : go === undefined ? <span>{label}</span>
            : <button type="button" className="calidad-enlace" title={L.irA(label)} onClick={() => go(t)}>{label}</button>}
      </li>
    );
  }

  function date(r: QualityRow): React.ReactNode {
    if (r.overdue) return <strong className="calidad-vencido">{L.vencido(r.dueOn!)}</strong>;
    if (r.verifiedOn !== undefined) return L.verificado(r.verifiedOn);
    if (r.closedOn !== undefined) return L.cerrado(r.closedOn);
    if (r.doneOn !== undefined) return L.hecho(r.doneOn);
    return r.dueOn === undefined ? '—' : L.vence(r.dueOn);
  }

  function row(r: QualityRow): React.JSX.Element {
    const key = `${r.type}/${r.id}`;
    const cell = (column: keyof typeof L.columnas, children: React.ReactNode, className?: string): React.JSX.Element =>
      <td className={className} data-columna={`${L.columnas[column]}: `}>{children}</td>;
    const kind = r.kind === undefined ? '' : ` · ${L.clases[r.kind as keyof typeof L.clases] ?? r.kind}`;
    return (
      <tr key={key} data-record={key}>
        <th scope="row" tabIndex={onOpenRecord === undefined ? 0 : undefined}>
          <span className="calidad-tipo">{L.tipos[r.type] + kind}</span>
          {onOpenRecord === undefined ? <span className="calidad-nombre">{r.name}</span>
            : <button type="button" className="calidad-enlace calidad-nombre" onClick={() => onOpenRecord({ type: r.type, id: r.id })}>{r.name}</button>}
          {host.showIds && <span className="registro-id">{r.id}</span>}
        </th>
        {cell('estado', <>
          {states[r.type][r.state] ?? r.state}
          {r.effective === false && <span className="calidad-vencido calidad-linea">{L.noEficaz}</span>}
        </>)}
        {cell('fecha', date(r), 'calidad-fecha')}
        {cell('responsable', r.owner === undefined ? '—' : <span className={r.owner.resolved === true ? undefined : 'no-resuelto'}>{said(r.owner)}</span>)}
        {cell('sobre', r.about === undefined && r.findings === undefined ? '—' : (
          <ul className="registro-lista">
            {r.about?.map(target)}
            {r.findings?.map((f) => (
              <li key={f.id} className={f.resolved === true ? 'calidad-de' : 'no-resuelto'}>{r.via === f.id ? L.porHallazgo(said(f)) : L.delHallazgo(said(f))}</li>
            ))}
          </ul>
        ))}
      </tr>
    );
  }

  return (
    <div
      ref={box} className="calidad-lista"
      onFocus={(e) => { focused.current = (e.target as HTMLElement).closest<HTMLElement>('tr[data-record]')?.dataset['record'] ?? null; }}
    >
      {answer.unreadable.length > 0 && (
        <div className="calidad-ilegibles" role="status">
          <p>{texts.qualityUnreadableFiles()}</p>
          <ul>
            {answer.unreadable.map((u) => <li key={u.file}><code>{u.file}</code> — {u.message}</li>)}
            {answer.unreadableNotListed !== undefined && <li>{L.masIlegibles(answer.unreadableNotListed)}</li>}
          </ul>
        </div>
      )}
      {total > 0 && <>
        <div className="calidad-filtros" role="group" aria-label={L.filtros}>
          {select(L.mostrar, filters.show, (show) => set({ show }), <>
            <option value="unfinished">{L.sinTerminar}</option>
            <option value="all">{L.todosEstados}</option>
            {filters.type === ''
              ? STATES.map((s) => <option key={s} value={s}>{s === 'pending' ? L.pendientes : L.estados[s]}</option>)
              : QUALITY_STATES[filters.type].map((s) => <option key={s} value={s}>{states[filters.type as RecordType][s]}</option>)}
            {filters.show === 'pending' && filters.type !== '' && <option value="pending">{L.pendientes}</option>}
          </>)}
          {select(L.tipo, filters.type, (type) => set({ type: type as RecordType | '' }), <>
            <option value="">{L.todosTipos}</option>
            {TYPES.map((t) => <option key={t} value={t}>{L.deTipo[t]}</option>)}
          </>)}
          <button type="button" className={overdue > 0 ? 'boton calidad-vencidos hay' : 'boton calidad-vencidos'} aria-pressed={filters.overdue} onClick={() => set({ overdue: !filters.overdue })}>
            {L.vencidos(overdue)}
          </button>
          <button type="button" className="boton" aria-expanded={open} aria-controls={`${id}-mas`} onClick={() => setOpen(!open)}>
            {L.masFiltros}<span aria-hidden="true">{open ? ' ▴' : ' ▾'}</span>
          </button>
        </div>
        <div className="calidad-mas" id={`${id}-mas`} hidden={!open}>
          {open && options !== null && <>
            {kinds.length > 0 && select(L.clase, filters.kind, (kind) => set({ kind }), <>
              <option value="">{L.cualquiera}</option>
              {kinds.map((k) => <option key={k} value={k}>{L.clases[k]}</option>)}
            </>)}
            {select(L.proceso, filters.process, (process) => set({ process }), <>{any('process', options.process)}{optionsOf(options.process)}</>)}
            {filters.process !== '' && <>
              {select(L.elemento, filters.element, (element) => set({ element }), <>{any('element', options.element)}{optionsOf(options.element)}</>)}
              {select(L.version, filters.version, (version) => set({ version }), <>{any('version', options.version)}{optionsOf(options.version)}</>)}
            </>}
            {select(L.objeto, filters.object, (object) => set({ object }), <>
              {any('object', listOf('object'))}
              {([['risk', L.riesgos], ['control', L.controles], ['role', L.responsables], ['document', L.evidencias]] as const).map(([name, label]) =>
                options[name].length > 0 && <optgroup key={name} label={label}>{optionsOf(options[name])}</optgroup>)}
            </>)}
            {select(L.auditoria, filters.audit, (audit) => set({ audit }), <>{any('audit', options.audit)}{optionsOf(options.audit)}</>)}
            {select(L.hallazgo, filters.finding, (finding) => set({ finding }), <>{any('finding', options.finding)}{optionsOf(options.finding)}</>)}
          </>}
        </div>
      </>}
      <div className="calidad-resumen">
        <p ref={count} className={total === 0 ? 'calidad-vacio' : undefined} role="status" tabIndex={-1}>{total === 0 ? L.vacio : L.cuenta(answer.total)}</p>
        {total > 0 && chosen.length > 0 && options !== null && (
          <ul>
            {chosen.map((name) => {
              const text = `${name === 'object' ? objectWord(filters.object) : words[name]}: ${labelOf(name)}`;
              return (
                <li key={name}>
                  <button type="button" className="calidad-ficha" aria-label={L.quitar(text)} onClick={() => { set({ [name]: '' }); count.current?.focus(); }}>
                    <span>{text}</span><span aria-hidden="true">✕</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {total > 0 && !atFirst && <button type="button" className="boton" onClick={() => { set(FIRST); count.current?.focus(); }}>{L.limpiar}</button>}
      </div>
      {total > 0 && answer.total === 0 && (
        <p className="calidad-vacio">
          {atFirst ? L.nadaSinTerminar : L.sinCoincidencias}
          {atFirst && <> <button type="button" className="boton" onClick={() => { set({ show: 'all' }); count.current?.focus(); }}>{L.verTodos}</button></>}
        </p>
      )}
      {answer.total > 0 && (
        <div>
          <table className="registro-tabla calidad-tabla">
            <caption className="calidad-oculto">{L.titulo}</caption>
            <thead><tr>{Object.values(L.columnas).map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>{answer.rows.map(row)}</tbody>
          </table>
          <BotonMas vistos={limit} total={answer.total} paso={FILAS_POR_TANDA} texto={L.mas} onMas={setLimit} filas="tbody > tr" />
        </div>
      )}
    </div>
  );

  function objectWord(value: string): string {
    const type = value.slice(0, value.indexOf('/'));
    return type === 'risk' ? L.riesgos : type === 'control' ? L.controles : type === 'role' ? L.responsables : type === 'document' ? L.evidencias : L.objeto;
  }
}
