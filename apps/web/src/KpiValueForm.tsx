/**
 * Entering and correcting one value of a KPI, and confirming what deletes or relabels several (#970,
 * RM-05 § 4). Data in and callbacks out, so another interface can mount them. What may be written is
 * the engine's; this keeps what was typed, words the refusals and asks before a stored value goes.
 */
import { parseCatalogCell, type KpiPlace, type Measurement, type MeasurementProblem } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AvisoConfirmacion, sinDobleClic, type Aviso } from './confirmacion';
import { useFormularioPendiente } from './edicionEnCurso';
import { useStrings } from './i18n';
import { texto } from './KpiBoard';
import type { Busy, DeleteAttempt, DeleteStatement, RecordAttempt, RecordStatement, RelabelAttempt, RelabelStatement } from './kpiWrite';
import type { Strings } from './strings.types';

/** What was refused; `any`: nothing tried yet, no value can be recorded. */
export type RefusedAction = keyof Strings['valoresKpi']['rechazo']['inicio'];

/** Why a write was refused, in words that fit what was being done. */
export function refusalText(S: Strings, problem: MeasurementProblem, action: RefusedAction): string {
  return `${S.valoresKpi.rechazo.inicio[action]}: ${reasonText(S.valoresKpi.rechazo.motivo, problem, action)}`;
}

function reasonText(R: Strings['valoresKpi']['rechazo']['motivo'], problem: MeasurementProblem, action: RefusedAction): string {
  switch (problem.reason) {
    case 'unreadable': return R.unreadable(problem.file);
    case 'invalid': return R.invalid(action);
    case 'no-process': return R['no-process'](problem.process, action);
    case 'unit-mismatch': return R['unit-mismatch'](problem.unit ?? null, problem.expected ?? null, action);
    case 'limit': return problem.scope === 'kpi' ? R.limitKpi(problem.limit) : R.limitRepository(problem.limit);
    case 'no-kpi': case 'read-only': case 'simulated': case 'no-source': return R[problem.reason];
    default: return R.invalid(action);
  }
}

/** A stored value on one line. The number is exact: two that differ never read the same. */
export function ValueLine({ value }: { value: Measurement }): React.JSX.Element {
  const S = useStrings();
  return <>
    {String(value.value)}{value.unit !== undefined && <> {texto(value.unit)}</>}, {S.tableroKpi.fuentes[value.source]}{value.origin !== undefined && <>, {texto(value.origin)}</>}
  </>;
}

export interface NamedPlace { readonly place: KpiPlace | null; readonly name: string }
export interface Named { readonly id: string; readonly name: string }

export interface KpiValueFormProps {
  /** Which opened document the form is of (`kpiWrite.ts`). */
  opened: number;
  kpi: string;
  /** The unit and the source of the KPI as it is now. */
  unit: string | undefined;
  source: 'manual' | 'observed' | undefined;
  /** The place of the value: where a new one starts (`undefined`: to be chosen), or the one of the value being corrected. */
  place: KpiPlace | null | undefined;
  /** The value being corrected, and everything stored for its date; a new value without it. */
  correcting?: { readonly entry: Measurement; readonly stored: readonly Measurement[] } | undefined;
  /** The places offered by name: the whole indicator, those with values and those that link the KPI. */
  places: readonly NamedPlace[];
  /** Every process, and the elements of one (`null`: its model cannot be read). */
  processes: readonly Named[];
  elementsOf: (process: string) => Promise<readonly Named[] | null>;
  /** The device's date. */
  today: string;
  /** What leaving would drop: `true` while something typed was not recorded. */
  draft: { current: (() => boolean) | null };
  /** Something was typed after a warning about leaving. */
  onEdit: () => void;
  onRecord: (seen: RecordStatement) => RecordAttempt | Busy;
  /** Recorded (`entry`), or already stored as it was (`null`). */
  onDone: (entry: Measurement | null) => void;
  onCancel: () => void;
}

const OTHER = 'other';
const placeId = (p: KpiPlace | null): string => JSON.stringify([p?.process ?? null, p?.element ?? null]);

/** Labels of a list to choose from: one that repeats says its id too. */
function labels(list: readonly Named[]): (item: Named) => string {
  const times = new Map<string, number>();
  for (const { name } of list) times.set(name, (times.get(name) ?? 0) + 1);
  return ({ id, name }) => (name === '' ? id : times.get(name)! > 1 ? `${name} (${id})` : name);
}

export function KpiValueForm({ opened, kpi, unit: kpiUnit, source: kpiSource, place, correcting, places, processes, elementsOf, today, draft, onEdit, onRecord, onDone, onCancel }: KpiValueFormProps): React.JSX.Element {
  const S = useStrings();
  const V = S.valoresKpi;
  const base = useId();
  const entry = correcting?.entry;
  const start = useRef({
    date: entry?.date ?? today, value: entry === undefined ? '' : String(entry.value), place: place === undefined ? OTHER : placeId(place),
    source: entry?.source ?? kpiSource ?? '', origin: entry?.origin ?? '',
  }).current;
  const [date, setDate] = useState(start.date);
  const [value, setValue] = useState(start.value);
  /** The place chosen by name; `null`: the process and element chosen under it. */
  const [chosen, setChosen] = useState<NamedPlace | null>(() => (place === undefined ? null : places.find((p) => placeId(p.place) === start.place) ?? { place, name: place === null ? '' : place.element ?? place.process }));
  const where = chosen === null ? OTHER : placeId(chosen.place);
  const [process, setProcess] = useState('');
  const [element, setElement] = useState('');
  const [elements, setElements] = useState<{ readonly of: string; readonly list: readonly Named[] | null } | null>(null);
  const [source, setSource] = useState<string>(start.source);
  const [origin, setOrigin] = useState(start.origin);
  /** The unit the number is typed under: it does not follow the KPI while there is something typed. */
  const [unit, setUnit] = useState(kpiUnit);
  /** Why it was not recorded, by field; `form` for a refusal about none of them. */
  const [error, setError] = useState<{ readonly field: 'date' | 'value' | 'place' | 'source' | 'origin' | 'form'; readonly text: string } | null>(null);
  /** The stored values the write would discard, waiting for an answer. */
  const [asked, setAsked] = useState<{ readonly attempt: Extract<RecordAttempt, { state: 'asked' }>; readonly again: Aviso | null } | null>(null);
  const [halfDate, setHalfDate] = useState(false);
  const dateField = useRef<HTMLInputElement>(null);
  const valueField = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  // A date input half typed holds no value and says so only here.
  const isHalfDate = (): boolean => dateField.current?.validity.badInput === true;
  const changed = date !== start.date || value !== start.value || where !== start.place || source !== start.source || origin !== start.origin;
  const typed = changed || halfDate;
  draft.current = () => typed || isHalfDate();
  useEffect(() => () => { draft.current = null; }, [draft]);
  useEffect(() => { valueField.current?.focus(); }, []);
  useEffect(() => { if (!typed) setUnit(kpiUnit); }, [typed, kpiUnit]);
  // The one chosen stays offered when a reload takes it from the list: the form never moves to another place by itself.
  const offered = chosen === null || places.some((p) => placeId(p.place) === where) ? places : [...places, chosen];

  useEffect(() => {
    if (process === '') return undefined;
    let alive = true;
    void elementsOf(process).then((list) => { if (alive) setElements({ of: process, list }); }, () => { if (alive) setElements({ of: process, list: null }); });
    return () => { alive = false; };
  }, [process]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (change: () => void): void => { change(); setError(null); setAsked(null); onEdit(); };

  function refuse(field: NonNullable<typeof error>['field'], text: string): void {
    flushSync(() => { setAsked(null); setError({ field, text }); });
    // A field that is not on screen (a correction draws no place) cannot say it: the form does.
    if (document.getElementById(`${base}-error`) === null) flushSync(() => setError({ field: 'form', text }));
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  function send(seen: RecordStatement, again: boolean): void {
    const attempt = onRecord(seen);
    switch (attempt.state) {
      case 'done': onDone(attempt.entry); return;
      case 'unchanged': onDone(null); return;
      case 'busy': refuse('form', V.ocupado); return;
      case 'gone': refuse('form', S.detalleKpi.otroProyecto); return;
      case 'asked': setError(null); setAsked({ attempt, again: again ? { texto: V.cambiado, fin: false } : null }); return;
      case 'refused': {
        const { problem } = attempt;
        // Said once: the number is now read in the KPI's unit, which the form shows from here on.
        if (problem.reason === 'unit-mismatch') setUnit(problem.expected);
        refuse(problem.reason === 'no-source' ? 'source' : problem.reason === 'no-process' ? 'place' : problem.reason === 'unit-mismatch' ? 'value' : 'form', refusalText(S, problem, entry === undefined ? 'add' : 'correct'));
      }
    }
  }

  function record(): void {
    if (date === '') { refuse('date', V.fechaInvalida); return; }
    if (!/^\d{4}-/.test(date)) { refuse('date', V.fechaInvalida); return; }
    const number = parseCatalogCell('number', value, { format: 'xlsx', key: 'value' });
    if (!('value' in number) || typeof number.value !== 'number') { refuse('value', V.valorInvalido); return; }
    if (origin.trim().length > 200) { refuse('origin', V.origenLargo(origin.trim().length)); return; }
    if (where === OTHER && process === '') { refuse('place', V.lugarSinElegir); return; }
    const at = chosen === null ? { process, ...(element === '' ? {} : { element }) } : chosen.place;
    send({
      opened, kpi, unit, stored: correcting?.stored ?? [],
      input: {
        ...at, date, value: number.value,
        ...(source === 'manual' || source === 'observed' ? { source } : {}),
        // Left empty, a new value over a stored one keeps its origin; emptied in a correction, it goes.
        ...(origin === start.origin ? (entry === undefined ? {} : { origin: entry.origin ?? null }) : { origin: origin.trim() === '' ? null : origin.trim() }),
      },
    }, false);
  }
  // Saving or closing the project records what is complete. A question is never answered for the person.
  useFormularioPendiente(typed, () => { if (asked === null) record(); });

  const invalid = (field: NonNullable<typeof error>['field']): { 'aria-invalid': true | undefined; 'aria-describedby': string | undefined } =>
    (error?.field === field ? { 'aria-invalid': true, 'aria-describedby': `${base}-error` } : { 'aria-invalid': undefined, 'aria-describedby': undefined });
  const why = (field: NonNullable<typeof error>['field']): React.ReactNode =>
    error?.field === field && <small className="catalogo-aviso" id={`${base}-error`} role="alert">{error.text}</small>;
  const processLabel = labels(processes);
  const known = elements !== null && elements.of === process ? elements.list : undefined;
  const elementLabel = labels(known ?? []);
  const placeLabel = labels(offered.map((p) => ({ id: placeId(p.place), name: p.name })));
  const idOf = (p: KpiPlace | null): string => (p === null ? '' : p.element ?? p.process);

  return (
    <form ref={form} className="campos kpi-formulario" noValidate aria-labelledby={`${base}-titulo`} onSubmit={(e) => { e.preventDefault(); if (asked === null) record(); }}>
      <h3 id={`${base}-titulo`}>{entry === undefined ? V.nuevo : V.corregir}</h3>
      {entry !== undefined && <>
        <div className="campo"><span>{V.fecha}</span><output>{entry.date}</output></div>
        <div className="campo"><span>{V.lugar}</span><output>{texto(chosen!.name)}</output></div>
        <div className="campo"><span>{V.guardado(correcting!.stored.length)}</span>
          <ul className="kpi-guardados">{correcting!.stored.map((m, i) => <li key={i}><ValueLine value={m} /></li>)}</ul></div>
      </>}
      {entry === undefined && <label className="campo">
        <span>{V.fecha}</span>
        <input ref={dateField} type="date" value={date} {...invalid('date')}
          onChange={(e) => edit(() => { setDate(e.target.value); setHalfDate(isHalfDate()); })}
          // A date half typed fires no change.
          onKeyUp={() => setHalfDate(isHalfDate())} onBlur={() => setHalfDate(isHalfDate())} />
        {why('date')}
        {date > today && error?.field !== 'date' && <small className="catalogo-aviso" role="status">{V.futura}</small>}
      </label>}
      <label className="campo">
        <span>{unit === undefined ? V.valor : <>{V.valor} ({texto(unit)})</>}</span>
        <input ref={valueField} type="text" inputMode="decimal" autoComplete="off" value={value} {...invalid('value')} onChange={(e) => edit(() => setValue(e.target.value))} />
        {why('value')}
        {entry !== undefined && (entry.unit?.trim() ?? '') !== (unit?.trim() ?? '') && <small className="catalogo-aviso">{V.cambiaUnidad(entry.unit ?? null, unit ?? null)}</small>}
      </label>
      {entry === undefined && <>
        <label className="campo">
          <span>{V.lugar}</span>
          <select value={where} {...invalid('place')} onChange={(e) => edit(() => setChosen(offered.find((p) => placeId(p.place) === e.target.value) ?? null))}>
            {offered.map((p) => {
              const id = placeId(p.place);
              const label = placeLabel({ id, name: p.name });
              return <option key={id} value={id}>{label === p.name ? label : `${p.name} (${idOf(p.place)})`}</option>;
            })}
            {processes.length > 0 && <option value={OTHER}>{V.otroLugar}</option>}
          </select>
          {where !== OTHER && why('place')}
        </label>
        {where === OTHER && <>
          <label className="campo">
            <span>{V.proceso}</span>
            <select value={process} {...invalid('place')} onChange={(e) => edit(() => { setProcess(e.target.value); setElement(''); })}>
              <option value="" disabled>{V.elegir}</option>
              {processes.map((p) => <option key={p.id} value={p.id}>{processLabel(p)}</option>)}
            </select>
            {why('place')}
          </label>
          {process !== '' && <label className="campo">
            <span>{V.elemento}</span>
            <select value={element} disabled={known === undefined} onChange={(e) => edit(() => setElement(e.target.value))}>
              <option value="">{V.procesoCompleto}</option>
              {(known ?? []).map((e) => <option key={e.id} value={e.id}>{elementLabel(e)}</option>)}
            </select>
            {known === null && <small className="catalogo-aviso">{V.sinElementos}</small>}
          </label>}
        </>}
      </>}
      <label className="campo">
        <span>{V.fuente}</span>
        <select value={source} {...invalid('source')} onChange={(e) => edit(() => setSource(e.target.value))}>
          {start.source === '' && <option value="">{V.elegir}</option>}
          {(['manual', 'observed'] as const).map((s) => <option key={s} value={s}>{V.fuentes[s]}</option>)}
        </select>
        {why('source')}
      </label>
      <label className="campo">
        <span>{V.origen}</span>
        <input type="text" autoComplete="off" value={origin} {...invalid('origin')} onChange={(e) => edit(() => setOrigin(e.target.value))} />
        {why('origin')}
        <small className="kpi-nota">{V.origenNota}</small>
      </label>
      {why('form')}
      {asked !== null && <div className="kpi-confirmar" role="group" aria-labelledby={`${base}-pregunta`}>
        {asked.again !== null && <AvisoConfirmacion aviso={asked.again} detalle={`${base}-pregunta`} />}
        <p id={`${base}-pregunta`}>{asked.attempt.says.stored.length === 0 ? V.yaNoEsta : V.reemplazar(asked.attempt.entry.date, asked.attempt.discarded.length)}</p>
        <dl className="kpi-ultimo">
          {asked.attempt.discarded.length > 0 && <><dt>{V.seDescarta}</dt><dd><ul className="kpi-guardados">{asked.attempt.discarded.map((m, i) => <li key={i}><ValueLine value={m} /></li>)}</ul></dd></>}
          <dt>{V.queda}</dt><dd><ValueLine value={asked.attempt.entry} /></dd>
        </dl>
        <button type="button" className="boton" onClickCapture={sinDobleClic} onClick={() => send(asked.attempt.says, true)}>{asked.attempt.says.stored.length === 0 ? V.registrar : V.reemplazarSi}</button>
        <button type="button" className="boton" autoFocus onClick={() => { flushSync(() => setAsked(null)); valueField.current?.focus(); }}>{V.conservar}</button>
      </div>}
      {asked === null && <div className="acciones">
        <button type="submit" className="boton primario">{entry === undefined ? V.registrar : V.guardar}</button>
        <button type="button" className="boton" onClick={onCancel}>{S.app.cancelar}</button>
      </div>}
      <p className="catalogo-nota">{S.detalleKpi.copias}</p>
    </form>
  );
}

export type KpiStatement =
  | { readonly kind: 'delete'; readonly seen: DeleteStatement; readonly place: string }
  | { readonly kind: 'relabel'; readonly seen: RelabelStatement };

/** Asks before values are deleted or a unit is relabelled; what it does is what it lists, or it asks again (#1045). */
export function KpiValuesConfirm({ statement, onDelete, onRelabel, onDone, onCancel }: {
  statement: KpiStatement;
  onDelete: (seen: DeleteStatement) => DeleteAttempt | Busy;
  onRelabel: (seen: RelabelStatement) => RelabelAttempt | Busy;
  /** Done, saying so in `text`. */
  onDone: (text: string) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const S = useStrings();
  const V = S.valoresKpi;
  const base = useId();
  const [says, setSays] = useState(statement);
  const [notice, setNotice] = useState<Aviso | null>(null);
  const count = says.seen.stored.length;

  function confirm(): void {
    const attempt = says.kind === 'delete' ? onDelete(says.seen) : onRelabel(says.seen);
    if (attempt.state === 'done') onDone(says.kind === 'delete' ? V.eliminados(count, S.catalogo.deshacer) : V.reetiquetados(count, S.catalogo.deshacer));
    else if (attempt.state === 'asked') {
      setSays({ ...says, seen: attempt.says } as KpiStatement);
      setNotice({ texto: V.cambiado, fin: false });
    } else if (attempt.state === 'busy') setNotice({ texto: V.ocupado, fin: false });
    else setNotice({ texto: attempt.state === 'refused' ? refusalText(S, attempt.problem, says.kind) : attempt.project ? S.detalleKpi.otroProyecto : V.nadaCambio, fin: true });
  }

  return (
    <div className="kpi-confirmar" role="group" aria-labelledby={`${base}-pregunta`}>
      {notice !== null && <AvisoConfirmacion aviso={notice} detalle={`${base}-pregunta`} />}
      {notice?.fin !== true && <>
        <p id={`${base}-pregunta`}>{says.kind === 'relabel' ? V.confirmarReetiquetar(count, says.seen.from, says.seen.to)
          : says.seen.key === 'all' ? V.confirmarTodos(count) : V.confirmarEliminar(count, says.seen.key.date, says.place)}</p>
        {says.kind === 'delete' && says.seen.key !== 'all' && <ul className="kpi-guardados">{says.seen.stored.map((m, i) => <li key={i}><ValueLine value={m} /></li>)}</ul>}
        <button type="button" className="boton" onClickCapture={sinDobleClic} onClick={confirm}>{says.kind === 'relabel' ? V.reetiquetarSi : V.eliminarSi(count)}</button>
      </>}
      <button type="button" className="boton" autoFocus onClick={onCancel}>{notice?.fin === true ? S.app.cerrar : S.app.cancelar}</button>
    </div>
  );
}
