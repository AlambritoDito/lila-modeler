/**
 * What the form of a stored record does with its state (#1305, RM-10 §§ 4.1, 4.2): the transitions of
 * its state and no other, each with its confirmation and the dates that will be written; the two ways
 * out of `open-actions`; a new action after one that did not work; and deleting it (§ 4.4). Every
 * write is one operation of the engine, asked of the form that mounts these.
 */
import {
  deleteQualityRecord, qualityUses, RecordError, updateQualityRecord,
  type ProjectDocument, type QualityFields, type QualityRecord, type RecordType,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { useLocale, useStrings } from '../i18n';
import { BotonMas } from '../ProcessCard';
import { FILAS_POR_TANDA } from '../RiskRegister';
import { qualityTexts } from './comun';
import type { FormTarget } from './QualityForm';
import { NEXT, REQUIRED, STATE_FIELDS, type Values } from './registro';

/** Writes a change of one record through the host; `false` when nothing was written (a refusal is shown by the form). */
export type Write = (
  /** `merged` is `sent` with the lists that keep what somebody else added to them meanwhile. */
  operation: (now: ProjectDocument, merged: Values) => ProjectDocument,
  sent?: Values,
) => Promise<boolean>;

const findingsOf = (record: Values): readonly string[] => (record['findingRefs'] as readonly string[] | undefined) ?? [];
const findingOf = (document: ProjectDocument, id: string): QualityRecord | undefined =>
  document.qualityRecords?.find((r) => r.type === 'quality-finding' && r.id === id);
/** The actions that name a finding. */
const actionsOf = (document: ProjectDocument, finding: string): QualityRecord[] =>
  (document.qualityRecords ?? []).filter((r) => r.type === 'quality-action' && findingsOf(r).includes(finding));

/**
 * The date each state field will hold after going to `to` (§ 4.2): the one given, else the one typed
 * or stored when the state being left accepts it, else today, or the other date of its pair where
 * today would break their order. `given` is what the write names; a default is left to the engine.
 */
function datesAfter(type: RecordType, from: string, to: string, values: Values, typed: Values, today: string): Record<string, string> {
  const dates: Record<string, string> = {};
  for (const field of (REQUIRED[type][to] ?? []).filter((f) => f !== 'effective')) {
    const kept = (REQUIRED[type][from] ?? []).includes(field) ? (values[field] as string | undefined) : undefined;
    let date = (typed[field] as string | undefined) ?? kept;
    if (date === undefined) {
      date = today;
      const low = field === 'closedOn' ? (values['foundOn'] as string | undefined) : field === 'verifiedOn' ? dates['doneOn'] : undefined;
      if (low !== undefined && date < low) date = low;
    }
    dates[field] = date;
  }
  return dates;
}

/** What becomes of an open action when its finding is closed or dismissed. */
export type Choice = 'done' | 'unlink';
/** A transition being confirmed: the day its dates are proposed for, what was typed over them and what was chosen. */
export interface Asked {
  readonly to: string;
  readonly today: string;
  readonly typed: Values;
  readonly choices: ReadonlyMap<string, Choice>;
  /** Midnight passed and the proposed dates are others now. */
  readonly newDay?: boolean | undefined;
}
/** Whether something was answered in it, which leaving must not drop unasked. */
export const answered = (asked: Asked | null): boolean => asked !== null && (Object.keys(asked.typed).length > 0 || asked.choices.size > 0);

interface Refusal {
  readonly field?: string | undefined;
  readonly text: string;
  readonly hint?: string | undefined;
}

interface StateProps {
  readonly type: RecordType;
  readonly id: string;
  readonly document: ProjectDocument;
  /** The record as it is stored. */
  readonly record: QualityRecord;
  /** The form over it, and what of it is not saved yet (`null` removes). */
  readonly values: Values;
  readonly changed: Values;
  readonly today: () => string;
  readonly busy: boolean;
  /** The refusal of the last write, to show in the panel that asked for it. */
  readonly refused: Refusal | null;
  readonly asked: Asked | null;
  readonly onAsk: (asked: Asked | null) => void;
  /** "Keep as it is": the form asks first when something was answered. */
  readonly onDrop: () => void;
  readonly write: Write;
  readonly onRefuse: (refused: Refusal | null) => void;
  /** The action added after this one did not work, when it was added here. */
  readonly followedBy: string | undefined;
  /** Another record; the form asks first about what was typed. */
  readonly onOpen: (target: FormTarget) => void;
  /** How many times the record changed elsewhere while the form was open. */
  readonly elsewhere: number;
}

/** The notice of a change made elsewhere, said again where a question is: the top of the form may be out of sight. */
function Elsewhere(): React.JSX.Element {
  const text = useStrings().calidad.formulario.cambiado;
  const note = useRef<HTMLParagraphElement>(null);
  // The whole question first, so that its buttons stay in sight; then the notice, if the question is taller than the window.
  useEffect(() => {
    note.current?.parentElement?.scrollIntoView?.({ block: 'nearest' });
    note.current?.scrollIntoView?.({ block: 'nearest' });
    // A further change draws a new notice: the focus that was on the old one comes to it.
    if (globalThis.document.activeElement === globalThis.document.body) note.current?.focus();
  }, []);
  return <p ref={note} tabIndex={-1} className="calidad-atencion calidad-cambiado" role="alert">{text}</p>;
}

export function Estado({ type, id, document, record, values, changed, today, busy, refused, asked, onAsk, onDrop, write, onRefuse, followedBy, onOpen, elsewhere }: StateProps): React.JSX.Element {
  const S = useStrings();
  const C = S.calidad.cambios;
  const F = S.calidad.formulario;
  const locale = useLocale();
  const states = qualityTexts(locale).qualityStateLabels() as Readonly<Record<RecordType, Readonly<Record<string, string>>>>;
  const uid = useId();
  const [rows, setRows] = useState(FILAS_POR_TANDA);
  const panel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const offer = useRef<HTMLDivElement>(null);
  const label = (to: string): string => (C.acciones[type] as Readonly<Record<string, string>>)[to]!;
  const word = (field: string): string =>
    ({ doneOn: F.doneOn, closedOn: F.closedOn, verifiedOn: F.verifiedOn, effective: F.effective } as Record<string, string>)[field] ?? field;

  // Somebody else moved the record: what was asked may not be allowed now.
  useEffect(() => { if (asked !== null && !(NEXT[type][record.state] ?? []).includes(asked.to)) onAsk(null); }, [type, record.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = asked?.to;
  const was = useRef(open);
  useEffect(() => {
    if (open !== undefined) panel.current?.focus();
    // The panel went with the focus in it: the button that opened it takes it back, else what is offered next or the state.
    else if (was.current !== undefined && (globalThis.document.activeElement === null || globalThis.document.activeElement === globalThis.document.body)) {
      const opener = line.current?.parentElement?.querySelector<HTMLElement>(`[data-to="${was.current}"]`);
      (opener ?? offer.current?.querySelector('button') ?? line.current)?.focus();
    }
    was.current = open;
  }, [open]);

  const state = record.state;
  const notOpen = (finding: string): QualityRecord | undefined => {
    const found = findingOf(document, finding);
    return found !== undefined && found.state !== 'open' ? found : undefined;
  };
  // The two ways into `open-actions` (§ 4.1), derived again each time: they go as they are solved.
  const leaving = type === 'quality-finding' && state === 'open' && asked !== null && asked.to !== 'open';
  const openActions = leaving ? actionsOf(document, id).filter((a) => a.state === 'open') : [];
  const closed = type === 'quality-action' && asked?.to === 'open' ? findingsOf(values).flatMap((f) => notOpen(f) ?? []) : [];
  const choices = asked?.choices ?? new Map<string, Choice>();
  // Those already done, and those this confirmation marks done.
  const unverified = leaving && asked!.to === 'closed'
    ? actionsOf(document, id).filter((a) => a.state === 'done' || (a.state === 'open' && choices.get(a.id) === 'done')).length : 0;

  const dates = asked === null ? {} : datesAfter(type, state, asked.to, values, asked.typed, asked.today);
  const needsAnswer = asked !== null && (REQUIRED[type][asked.to] ?? []).includes('effective');
  const removed = asked === null ? [] : STATE_FIELDS.filter((f) => record[f] !== undefined && !(REQUIRED[type][asked.to] ?? []).includes(f));
  const others = Object.keys(changed).filter((f) => !STATE_FIELDS.includes(f));

  /** Some action is marked done: with today as its `doneOn`, which the panel shows. */
  const marksDone = openActions.some((a) => choices.get(a.id) === 'done');

  async function confirm(): Promise<void> {
    if (busy || asked === null) return;
    const { to, typed } = asked;
    const day = today();
    if (day !== asked.today) {
      // What is shown is what is written: other proposals are shown first.
      const newDay = marksDone || JSON.stringify(datesAfter(type, state, to, values, typed, day)) !== JSON.stringify(dates);
      onAsk({ ...asked, today: day, newDay });
      if (newDay) return;
    }
    const unchosen = openActions.find((a) => !choices.has(a.id));
    if (unchosen !== undefined) {
      onRefuse({ text: C.elige });
      panel.current?.querySelector<HTMLInputElement>(`input[name="${uid}-${unchosen.id}"]`)?.focus();
      return;
    }
    const half = Object.entries(dates).find(([, date]) => date === '');
    if (half !== undefined) { onRefuse({ field: half[0], text: F.pistaFechaReal }); return; }
    // What was typed in the form goes along. A state date is sent when somebody gave it, here or in the form,
    // and then as the panel shows it; one nobody touched is left to the engine, which proposes the same.
    const sent: Record<string, unknown> = Object.fromEntries(Object.entries(changed).filter(([f]) => !STATE_FIELDS.includes(f)));
    for (const [field, date] of Object.entries(dates)) if (Object.hasOwn(typed, field) || Object.hasOwn(changed, field)) sent[field] = date;
    if (needsAnswer && typed['effective'] !== undefined) sent['effective'] = typed['effective'];
    sent['state'] = to;
    // One function, one change: the actions and then the finding, all or nothing, taken back by one undo.
    const done = await write((now, merged) => {
      let next = now;
      if (type === 'quality-finding' && to !== 'open') {
        // One chosen to be unlinked is unlinked, whatever somebody else did to its state meanwhile.
        for (const action of actionsOf(now, id).filter((a) => a.state === 'open' || choices.get(a.id) === 'unlink')) {
          const choice = choices.get(action.id);
          if (choice === undefined) throw new RecordError({ reason: 'open-actions', id, state: to, actions: [action.id] });
          const change = choice === 'done' ? { state: 'done', doneOn: day } : { findingRefs: findingsOf(action).filter((f) => f !== id) };
          next = updateQualityRecord(next, { type: 'quality-action', id: action.id }, change, { today: day }).document;
        }
      }
      return updateQualityRecord(next, { type, id }, merged as QualityFields, { today: day }).document;
    }, sent);
    if (!done) return;
    onAsk(null);
    // The buttons of before are gone: the focus goes to the new state, or to what is offered next.
    setTimeout(() => (offer.current?.querySelector('button') ?? line.current)?.focus());
  }

  const typeOver = (field: string, value: unknown): void => {
    onRefuse(null);
    const typed: Record<string, unknown> = { ...asked!.typed, [field]: value };
    // The proposed date put back by hand is no answer: nothing to ask about when leaving.
    if (value === undefined) delete typed[field];
    else if (field !== 'effective') {
      const { [field]: _, ...rest } = typed;
      if (datesAfter(type, record.state, asked!.to, values, rest, asked!.today)[field] === value) delete typed[field];
    }
    onAsk({ ...asked!, typed, newDay: false });
  };
  const choose = (ids: readonly string[], choice: Choice): void => {
    onRefuse(null);
    const next = new Map(choices);
    for (const action of ids) next.set(action, choice);
    onAsk({ ...asked!, choices: next });
  };
  const alert = (field: string): React.ReactNode => refused?.field === field && (
    <span className="calidad-error" id={`${uid}-${field}`} role="alert">{[refused.text, refused.hint].filter(Boolean).join(' ')}</span>
  );

  const actionRow = (action: QualityRecord): React.JSX.Element => (
    <li key={action.id}>
      <span className="calidad-nombre" id={`${uid}-${action.id}-name`}>{action.name}</span>
      <span className="calidad-opciones" role="radiogroup" aria-labelledby={`${uid}-${action.id}-name`}>
        {(['done', 'unlink'] as const).map((choice) => (
          <label key={choice}>
            <input type="radio" name={`${uid}-${action.id}`} checked={choices.get(action.id) === choice} onChange={() => choose([action.id], choice)} />
            {choice === 'done' ? C.marcarHecha : C.desvincular}
          </label>
        ))}
      </span>
      <button type="button" className="calidad-enlace" aria-label={F.abrirDe(action.name)} onClick={() => onOpen({ type: action.type, id: action.id })}>{F.abrir}</button>
    </li>
  );
  const toFinding = (finding: QualityRecord): React.JSX.Element => (
    <button type="button" className="boton" key={finding.id} onClick={() => onOpen({ type: 'quality-finding', id: finding.id })}>{C.abrirHallazgo(finding.name)}</button>
  );

  const blocked = closed.length > 0;
  const failed = type === 'quality-action' && state === 'verified' && record.effective === false;
  const follower = followedBy === undefined ? undefined : document.qualityRecords?.find((r) => r.type === 'quality-action' && r.id === followedBy);

  return (
    <div className="calidad-estado">
      <p ref={line} tabIndex={-1} role="status">{C.ahora(states[type][state] ?? state)}</p>
      <div className="calidad-transiciones" role="group" aria-label={C.titulo}>
        {(NEXT[type][state] ?? []).map((to) => (
          <button type="button" className="boton" key={to} data-to={to} aria-expanded={asked?.to === to} aria-disabled={busy} onClick={() => {
            if (busy) return;
            onRefuse(null);
            // What was answered for another transition is kept: it applies where the same is asked.
            onAsk({ to, today: today(), typed: asked?.typed ?? {}, choices: asked?.choices ?? new Map() });
          }}>{`${label(to)}…`}</button>
        ))}
      </div>
      {asked !== null && (
        <div
          className="calidad-panel" role="group" aria-labelledby={`${uid}-titulo`} tabIndex={-1} ref={panel}
          onKeyDown={(e) => {
            // Enter in a date confirms the change, never the form around it.
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); if (!blocked && !e.repeat) void confirm(); }
          }}
        >
          <h4 id={`${uid}-titulo`}>{label(asked.to)}</h4>
          {closed.length > 0 ? <>
            {closed.map((finding) => <p key={finding.id} className="calidad-atencion" role="alert">{C.hallazgoCerrado(finding.name, states['quality-finding'][finding.state] ?? finding.state)}</p>)}
            <div className="calidad-transiciones">{closed.map(toFinding)}</div>
          </> : <>
            {openActions.length > 0 && <>
              <p className="calidad-atencion">{C.abiertas(openActions.length)}</p>
              {openActions.length > 1 && (
                <div className="calidad-todas">
                  <button type="button" className="calidad-enlace" onClick={() => choose(openActions.map((a) => a.id), 'done')}>{C.todasHechas}</button>
                  <button type="button" className="calidad-enlace" onClick={() => choose(openActions.map((a) => a.id), 'unlink')}>{C.todasFuera}</button>
                </div>
              )}
              <ul className="calidad-salidas">{openActions.slice(0, rows).map(actionRow)}</ul>
              <BotonMas vistos={rows} total={openActions.length} paso={FILAS_POR_TANDA} texto={F.mostrarMas} onMas={setRows} />
              {marksDone && <p className="calidad-nota">{C.hechasEl(asked.today)}</p>}
            </>}
            {unverified > 0 && <p className="calidad-atencion">{C.sinVerificar(unverified)}</p>}
            {asked.newDay === true && <p className="calidad-atencion" role="alert">{C.otroDia}</p>}
            {Object.keys(dates).length > 0 && (
              <div className="calidad-fila">
                {Object.entries(dates).map(([field, date]) => (
                  <div className="calidad-dato fecha" key={field} data-field={field}>
                    <label>
                      <span className="calidad-rotulo">{word(field)}</span>
                      <input
                        type="date" name={field} value={date} aria-invalid={refused?.field === field ? true : undefined} aria-describedby={refused?.field === field ? `${uid}-${field}` : undefined}
                        onChange={(e) => typeOver(field, e.target.value)}
                        // Left empty (not half typed): the proposal comes back, and is seen.
                        onBlur={(e) => { if (e.target.value === '' && !e.target.validity.badInput && asked.typed[field] !== undefined) typeOver(field, undefined); }}
                      />
                    </label>
                    {alert(field)}
                  </div>
                ))}
              </div>
            )}
            {needsAnswer && (
              <fieldset className="calidad-dato calidad-opciones" data-field="effective" aria-describedby={refused?.field === 'effective' ? `${uid}-effective` : undefined}>
                <legend>{F.effective}</legend>
                {[true, false].map((v) => (
                  <label key={String(v)}><input type="radio" name={`${uid}-effective`} checked={asked.typed['effective'] === v} onChange={() => typeOver('effective', v)} />{v ? F.si : F.no}</label>
                ))}
                {alert('effective')}
              </fieldset>
            )}
            {removed.length > 0 && <p>{C.seQuita(removed.map((f) => (f === 'effective' ? `${word(f)} ${record[f] === true ? F.si : F.no}` : `${word(f)} ${String(record[f])}`)).join(', '))}</p>}
            {others.length > 0 && <p className="calidad-nota">{C.conCambios}</p>}
          </>}
          {refused !== null && !(refused.field !== undefined && (refused.field in dates || refused.field === 'effective')) && (
            <p className="catalogo-error" role="alert">{[refused.text, refused.hint].filter(Boolean).join(' ')}</p>
          )}
          {elsewhere > 0 && <Elsewhere key={elsewhere} />}
          <div className="calidad-transiciones">
            {!blocked && <button type="button" className="boton primario" aria-disabled={busy} onClick={() => void confirm()}>{label(asked.to)}</button>}
            <button type="button" className="boton" onClick={onDrop}>{C.dejar}</button>
          </div>
        </div>
      )}
      {failed && (
        <div className="calidad-panel" ref={offer}>
          {follower !== undefined ? <>
            <p>{C.yaSigue(follower.name)}</p>
            <div className="calidad-transiciones"><button type="button" className="boton" aria-label={F.abrirDe(follower.name)} onClick={() => onOpen({ type: 'quality-action', id: follower.id })}>{F.abrir}</button></div>
          </> : <>
            <p>{C.sinEfecto}</p>
            {findingsOf(record).flatMap((f) => notOpen(f) ?? []).map((finding) => (
              <div key={finding.id}>
                <p>{C.hallazgoCerrado(finding.name, states['quality-finding'][finding.state] ?? finding.state)}</p>
                {toFinding(finding)}
              </div>
            ))}
            <div className="calidad-transiciones">
              <button type="button" className="boton" onClick={() => onOpen({
                type: 'quality-action', after: id,
                values: { kind: record['kind'] as string, ...(findingsOf(record).length === 0 ? {} : { findingRefs: findingsOf(record) }) },
              })}>{C.nuevaAccion}</button>
            </div>
          </>}
        </div>
      )}
    </div>
  );
}

interface DeleteProps {
  readonly type: RecordType;
  readonly id: string;
  readonly document: ProjectDocument;
  readonly record: QualityRecord;
  readonly dirty: boolean;
  readonly busy: boolean;
  readonly refused: string | null;
  readonly asking: boolean;
  readonly onAsking: (asking: boolean) => void;
  readonly write: Write;
  readonly onDeleted: () => void;
  readonly elsewhere: number;
}

/** The records that name this one, which lose that reference when it is deleted (§ 4.4). */
function users(document: ProjectDocument, type: RecordType, id: string): string[] {
  const found = type === 'quality-audit' ? (document.qualityRecords ?? []).filter((r) => r.type === 'quality-finding' && r.auditRef === id)
    : type === 'quality-finding' ? actionsOf(document, id) : [];
  return found.map((r) => r.id);
}

export function Borrar({ type, id, document, record, dirty, busy, refused, asking, onAsking, write, onDeleted, elsewhere }: DeleteProps): React.JSX.Element {
  const S = useStrings();
  const C = S.calidad.cambios;
  const uid = useId();
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(asking);
  useEffect(() => {
    // The question went with the focus in it.
    if (was.current && !asking && (globalThis.document.activeElement === null || globalThis.document.activeElement === globalThis.document.body)) button.current?.focus();
    was.current = asking;
  }, [asking]);
  // The delete question must not end up under the sticky footer.
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asking) question.current?.scrollIntoView?.({ block: 'nearest' }); }, [asking, refused]);
  /** The change elsewhere a press of *Delete* has already stopped at. */
  const [seen, setSeen] = useState(0);
  // A write of this form reads the record again: the next change is a new one.
  useEffect(() => { if (elsewhere === 0) setSeen(0); }, [elsewhere]);
  const used = users(document, type, id).length;
  const kinds = new Set((document.catalog ?? []).flatMap((o) => (o.type === 'document' ? [o.id] : [])));
  const evidence = [...new Set(record.evidenceRefs ?? [])].filter((ref) => kinds.has(ref)).length;
  const unreadable = qualityUses(document, {}).unreadableRecords;

  if (!asking) {
    return (
      <div className="calidad-borrar">
        <button ref={button} type="button" className="boton" aria-disabled={busy} onClick={() => { if (!busy) onAsking(true); }}>{C.borrar}</button>
      </div>
    );
  }
  return (
    <div className="calidad-panel" role="group" aria-labelledby={`${uid}-titulo`} ref={question}>
      <h4 id={`${uid}-titulo`}>{C.borrarPregunta[type]}</h4>
      {used > 0 && <p>{type === 'quality-audit' ? C.nombranAuditoria(used) : C.nombranHallazgo(used)}</p>}
      {unreadable > 0 && <p className="calidad-atencion">{C.ilegibles(unreadable)}</p>}
      {evidence > 0 && <p>{C.evidenciaQueda(evidence, window.lila === undefined)}</p>}
      {dirty && <p>{C.seDescarta}</p>}
      {refused !== null && <p className="catalogo-error" role="alert">{refused}</p>}
      {elsewhere > 0 && <Elsewhere key={elsewhere} />}
      <div className="calidad-transiciones">
        <button type="button" className="boton primario" aria-disabled={busy} onClick={() => {
          if (busy) return;
          // A change the person may not have read: this press only takes them to the notice.
          if (elsewhere > seen) { setSeen(elsewhere); question.current!.querySelector<HTMLElement>('.calidad-cambiado')!.focus(); return; }
          void write((now) => {
            const uses = users(now, type, id);
            // More records name it than the person was told: ask again, with the new number.
            if (uses.length > used) throw new RecordError({ reason: 'in-use', id, uses });
            return deleteQualityRecord(now, { type, id }, { removeReferences: uses.length > 0 }).document;
          }).then((done) => { if (done) onDeleted(); });
        }}>{C.borrarSi}</button>
        <button type="button" className="boton" autoFocus onClick={() => { onAsking(false); }}>{C.conservar}</button>
      </div>
    </div>
  );
}
