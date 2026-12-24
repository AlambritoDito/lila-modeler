/**
 * What the form of a stored record does with its state (#1305, RM-10 §§ 4.1, 4.2): the transitions of
 * its state and no other, each with its confirmation and the dates that will be written; the two ways
 * out of `open-actions`; a new action after one that did not work; and deleting it (§ 4.4). Every
 * write is one operation of the engine, asked of the form that mounts these.
 */
import {
  deleteQualityRecord, RecordError, updateQualityRecord,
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
export type Write = (operation: (now: ProjectDocument) => ProjectDocument) => Promise<boolean>;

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
  readonly refused: { readonly field?: string | undefined; readonly text: string; readonly hint?: string | undefined } | null;
  readonly write: Write;
  /** Forgets the refusal. */
  readonly onReset: () => void;
  /** Another record; the form asks first about what was typed. */
  readonly onOpen: (target: FormTarget) => void;
}

export function Estado({ type, id, document, record, values, changed, today, busy, refused, write, onReset, onOpen }: StateProps): React.JSX.Element {
  const S = useStrings();
  const C = S.calidad.cambios;
  const F = S.calidad.formulario;
  const L = S.calidad.lista;
  const locale = useLocale();
  const states = qualityTexts(locale).qualityStateLabels() as Readonly<Record<RecordType, Readonly<Record<string, string>>>>;
  const uid = useId();
  /** The transition being confirmed, with the day its dates are proposed for and what was typed over them. */
  const [asked, setAsked] = useState<{ readonly to: string; readonly today: string; readonly typed: Values } | null>(null);
  const [rows, setRows] = useState(FILAS_POR_TANDA);
  const panel = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLParagraphElement>(null);
  const offer = useRef<HTMLDivElement>(null);
  const label = (to: string): string => (C.acciones[type] as Readonly<Record<string, string>>)[to]!;
  const word = (field: string): string =>
    ({ doneOn: F.doneOn, closedOn: F.closedOn, verifiedOn: F.verifiedOn, effective: F.effective } as Record<string, string>)[field] ?? field;

  // Somebody else moved the record: what was asked may not be allowed now.
  useEffect(() => { setAsked((now) => (now !== null && !(NEXT[type][record.state] ?? []).includes(now.to) ? null : now)); }, [type, record.state]);
  const open = asked?.to;
  useEffect(() => {
    if (open !== undefined) panel.current?.focus();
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
  const unverified = leaving && asked!.to === 'closed' ? actionsOf(document, id).filter((a) => a.state === 'done').length : 0;

  const dates = asked === null ? {} : datesAfter(type, state, asked.to, values, asked.typed, asked.today);
  const needsAnswer = asked !== null && (REQUIRED[type][asked.to] ?? []).includes('effective');
  const removed = asked === null ? [] : STATE_FIELDS.filter((f) => record[f] !== undefined && !(REQUIRED[type][asked.to] ?? []).includes(f));
  const others = Object.keys(changed).filter((f) => !STATE_FIELDS.includes(f));

  const back = (): void => { setAsked(null); onReset(); line.current?.focus(); };

  async function confirm(): Promise<void> {
    if (busy || asked === null) return;
    const { to, today: day, typed } = asked;
    // What was typed in the form goes along, its dates only where the new state takes them.
    const accepted = REQUIRED[type][to] ?? [];
    const sent: Record<string, unknown> = Object.fromEntries(Object.entries(changed).filter(([f]) => !STATE_FIELDS.includes(f) || accepted.includes(f)));
    Object.assign(sent, typed, { state: to });
    const done = await write((now) => updateQualityRecord(now, { type, id }, sent as QualityFields, { today: day }).document);
    if (!done) return;
    setAsked(null);
    // The buttons of before are gone: the focus goes to the new state, or to what is offered next.
    setTimeout(() => (offer.current?.querySelector('button') ?? line.current)?.focus());
  }

  const typeOver = (field: string, value: unknown): void => {
    onReset();
    setAsked((now) => {
      const typed: Record<string, unknown> = { ...now!.typed, [field]: value };
      // An emptied date is proposed again: the panel always shows what will be written.
      if (value === '') delete typed[field];
      return { ...now!, typed };
    });
  };
  const alert = (field: string): React.ReactNode => refused?.field === field && (
    <span className="calidad-error" id={`${uid}-${field}`} role="alert">{[refused.text, refused.hint].filter(Boolean).join(' ')}</span>
  );

  const actionRow = (action: QualityRecord): React.JSX.Element => (
    <li key={action.id}>
      <span className="calidad-nombre">{action.name}</span>
      <span className="calidad-sobre-botones">
        <button type="button" className="boton" aria-label={F.abrirDe(action.name)} onClick={() => onOpen({ type: action.type, id: action.id })}>{F.abrir}</button>
        <button type="button" className="boton" aria-label={C.marcarHechaDe(action.name)} aria-disabled={busy} onClick={() => {
          if (busy) return;
          const day = today();
          void write((now) => updateQualityRecord(now, { type: 'quality-action', id: action.id }, { state: 'done' }, { today: day }).document).then(() => panel.current?.focus());
        }}>{C.marcarHecha}</button>
        <button type="button" className="boton" aria-label={C.desvincularDe(action.name)} aria-disabled={busy} onClick={() => {
          if (busy) return;
          const day = today();
          void write((now) => {
            const held = now.qualityRecords?.find((r) => r.type === 'quality-action' && r.id === action.id);
            const findingRefs = findingsOf(held ?? {}).filter((f) => f !== id);
            return updateQualityRecord(now, { type: 'quality-action', id: action.id }, { findingRefs }, { today: day }).document;
          }).then(() => panel.current?.focus());
        }}>{C.desvincular}</button>
      </span>
    </li>
  );
  const toFinding = (finding: QualityRecord): React.JSX.Element => (
    <button type="button" className="boton" key={finding.id} onClick={() => onOpen({ type: 'quality-finding', id: finding.id })}>{C.abrirHallazgo(finding.name)}</button>
  );

  const blocked = openActions.length > 0 || closed.length > 0;
  const failed = type === 'quality-action' && state === 'verified' && record.effective === false;

  return (
    <div className="calidad-estado">
      <p ref={line} tabIndex={-1} role="status">{C.ahora(states[type][state] ?? state)}</p>
      <div className="calidad-transiciones" role="group" aria-label={C.titulo}>
        {(NEXT[type][state] ?? []).map((to) => (
          <button type="button" className="boton" key={to} aria-expanded={asked?.to === to} aria-disabled={busy} onClick={() => {
            if (busy) return;
            onReset();
            setAsked({ to, today: today(), typed: {} });
          }}>{`${label(to)}…`}</button>
        ))}
      </div>
      {asked !== null && (
        <div
          className="calidad-panel" role="group" aria-labelledby={`${uid}-titulo`} tabIndex={-1} ref={panel}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.preventDefault(); back(); }
            // Enter in a date confirms the change, never the form around it.
            else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); if (!blocked) void confirm(); }
          }}
        >
          <h4 id={`${uid}-titulo`}>{label(asked.to)}</h4>
          {openActions.length > 0 ? <>
            <p className="calidad-atencion" role="alert">{C.abiertas(states[type][asked.to] ?? asked.to)}</p>
            <ul className="calidad-salidas">{openActions.slice(0, rows).map(actionRow)}</ul>
            <BotonMas vistos={rows} total={openActions.length} paso={FILAS_POR_TANDA} texto={F.mostrarMas} onMas={setRows} />
          </> : closed.length > 0 ? <>
            {closed.map((finding) => <p key={finding.id} className="calidad-atencion" role="alert">{C.hallazgoCerrado(finding.name, states['quality-finding'][finding.state] ?? finding.state)}</p>)}
            <div className="calidad-transiciones">{closed.map(toFinding)}</div>
          </> : <>
            {unverified > 0 && <p className="calidad-atencion">{C.sinVerificar(unverified)}</p>}
            {Object.keys(dates).length > 0 && (
              <div className="calidad-fila">
                {Object.entries(dates).map(([field, date]) => (
                  <div className="calidad-dato fecha" key={field} data-field={field}>
                    <label>
                      <span className="calidad-rotulo">{word(field)}</span>
                      <input type="date" name={field} value={date} aria-invalid={refused?.field === field ? true : undefined} aria-describedby={refused?.field === field ? `${uid}-${field}` : undefined} onChange={(e) => typeOver(field, e.target.value)} />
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
          <div className="calidad-transiciones">
            {!blocked && <button type="button" className="boton primario" aria-disabled={busy} onClick={() => void confirm()}>{label(asked.to)}</button>}
            <button type="button" className="boton" onClick={back}>{C.dejar}</button>
          </div>
        </div>
      )}
      {failed && (
        <div className="calidad-panel" ref={offer}>
          <p>{C.sinEfecto}</p>
          {findingsOf(record).flatMap((f) => notOpen(f) ?? []).map((finding) => (
            <div key={finding.id}>
              <p>{C.hallazgoCerrado(finding.name, states['quality-finding'][finding.state] ?? finding.state)}</p>
              {toFinding(finding)}
            </div>
          ))}
          <div className="calidad-transiciones">
            <button type="button" className="boton primario" onClick={() => onOpen({
              type: 'quality-action',
              values: { kind: record['kind'] as string, ...(findingsOf(record).length === 0 ? {} : { findingRefs: findingsOf(record) }) },
            })}>{C.nuevaAccion}</button>
          </div>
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
  readonly write: Write;
  readonly onReset: () => void;
  readonly onDeleted: () => void;
}

/** The records that name this one, which lose that reference when it is deleted (§ 4.4). */
function users(document: ProjectDocument, type: RecordType, id: string): string[] {
  const found = type === 'quality-audit' ? (document.qualityRecords ?? []).filter((r) => r.type === 'quality-finding' && r.auditRef === id)
    : type === 'quality-finding' ? actionsOf(document, id) : [];
  return found.map((r) => r.id);
}

export function Borrar({ type, id, document, record, dirty, busy, refused, write, onReset, onDeleted }: DeleteProps): React.JSX.Element {
  const S = useStrings();
  const C = S.calidad.cambios;
  const uid = useId();
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const used = users(document, type, id).length;
  const kinds = new Set((document.catalog ?? []).flatMap((o) => (o.type === 'document' ? [o.id] : [])));
  const evidence = [...new Set(record.evidenceRefs ?? [])].filter((ref) => kinds.has(ref)).length;
  const back = (): void => { setAsking(false); onReset(); setTimeout(() => button.current?.focus()); };
  const question = useRef<HTMLDivElement>(null);
  useEffect(() => { if (asking) question.current?.scrollIntoView?.({ block: 'nearest' }); }, [asking, refused]);

  if (!asking) {
    return (
      <div className="calidad-borrar">
        <button ref={button} type="button" className="boton" aria-disabled={busy} onClick={() => { if (!busy) { onReset(); setAsking(true); } }}>{C.borrar}</button>
      </div>
    );
  }
  return (
    <div
      className="calidad-panel" role="group" aria-labelledby={`${uid}-titulo`} ref={question}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); back(); } }}
    >
      <h4 id={`${uid}-titulo`}>{C.borrarPregunta[type]}</h4>
      {used > 0 && <p>{type === 'quality-audit' ? C.nombranAuditoria(used) : C.nombranHallazgo(used)}</p>}
      {evidence > 0 && <p>{C.evidenciaQueda(evidence)}</p>}
      {dirty && <p>{C.seDescarta}</p>}
      {refused !== null && <p className="catalogo-error" role="alert">{refused}</p>}
      <div className="calidad-transiciones">
        <button type="button" className="boton primario" aria-disabled={busy} onClick={() => {
          if (busy) return;
          void write((now) => {
            const uses = users(now, type, id);
            // More records name it than the person was told: ask again, with the new number.
            if (uses.length > used) throw new RecordError({ reason: 'in-use', id, uses });
            return deleteQualityRecord(now, { type, id }, { removeReferences: uses.length > 0 }).document;
          }).then((done) => { if (done) onDeleted(); });
        }}>{C.borrarSi}</button>
        <button type="button" className="boton" autoFocus onClick={back}>{C.conservar}</button>
      </div>
    </div>
  );
}
