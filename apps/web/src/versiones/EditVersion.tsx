/** The two forms of a saved version (#1235): its name and note, and its state and dates (VERSIONS § 4). */
import {
  readVersion, updateVersion, versionsOf, VersionError,
  type ProjectDocument, type VersionCard, type VersionChange, type VersionIntegrity, type VersionState,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { sinDobleClic } from '../confirmacion';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { reason, versionTexts } from './comun';
import { fieldOf, TRANSITIONS, versionsOfProcess } from './comunVersiones';
import type { VersionsHost } from './host';

export interface EditVersionProps {
  readonly host: VersionsHost;
  readonly document: ProjectDocument;
  readonly card: VersionCard;
  readonly kind: 'name' | 'state';
  /** Called when the content was read, so that the list says it too. */
  readonly onIntegrity: (card: VersionCard, integrity: VersionIntegrity) => void;
  readonly onDirty: (dirty: boolean) => void;
  /** A write is running: leaving would lose its answer. */
  readonly onBusy: (busy: boolean) => void;
  /** Written; `text` says what. */
  readonly onDone: (text: string) => void;
  readonly onCancel: () => void;
}

/** The released versions that releasing `card` would archive. */
const others = (document: ProjectDocument, card: VersionCard): VersionCard[] =>
  versionsOf(document, card.process).filter((other) => other.state === 'released' && other.id !== card.id);
const same = (a: readonly VersionCard[], b: readonly VersionCard[]): boolean => a.length === b.length && a.every((card, i) => card.id === b[i]!.id);

/** Another version was released behind the question: it is asked again. */
class Changed extends Error {}

/** This version changed behind the form: nothing is written over what nobody has seen. */
class CardChanged extends Error {
  constructor(readonly card: VersionCard) { super(); }
}

const differs = (a: VersionCard, b: VersionCard): boolean =>
  (['name', 'note', 'state', 'releasedOn', 'validUntil'] as const).some((field) => a[field] !== b[field]);

/** What the fields of a form show for `card` before anything is chosen. */
function formOf(card: VersionCard, today: string) {
  const released = card.state === 'released';
  return {
    card,
    name: card.name,
    note: card.note ?? '',
    state: card.state,
    releasedOn: released ? card.releasedOn ?? '' : today,
    validUntil: released ? card.validUntil ?? '' : '',
  };
}

export function EditVersion({ host, document, card, kind, onIntegrity, onDirty, onBusy, onDone, onCancel }: EditVersionProps): React.JSX.Element {
  const S = useStrings();
  const E = S.versiones.editVersion;
  const C = S.versiones.createVersion;
  const locale = useLocale();
  const texts = versionTexts(locale);
  const base = useId();
  // What the form last saw: what is sent is what differs from it.
  const [start, setStart] = useState(() => formOf(card, host.today()));
  /** The version changed behind the form: how it is now, and whether the dates typed have no place in it. */
  const [moved, setMoved] = useState<{ readonly card: VersionCard; readonly noDates: boolean } | null>(null);
  /** A date half typed: it has no value, and counts as typed all the same. */
  const [half, setHalf] = useState(false);
  const [name, setName] = useState(start.name);
  const [note, setNote] = useState(start.note);
  const [state, setState] = useState<VersionState>(start.state);
  const [releasedOn, setReleasedOn] = useState(start.releasedOn);
  const [validUntil, setValidUntil] = useState(start.validUntil);
  const [integrity, setIntegrity] = useState<VersionIntegrity | null>(null);
  const [error, setError] = useState<{ readonly field: string | undefined; readonly text: string } | null>(null);
  /** The versions that would be archived, waiting for an answer. */
  const [asked, setAsked] = useState<readonly VersionCard[] | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const alive = useRef(true);
  const form = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);

  // The current state is there to be left as it is. Releasing needs the content to be read and be what the card says.
  const offered: readonly VersionState[] = [card.state, ...TRANSITIONS[card.state].filter((to) => to !== 'released' || integrity === 'ok')];
  const target = offered.includes(state) ? state : card.state;
  const dirty = kind === 'name' ? name !== start.name || note !== start.note
    : state !== start.state || releasedOn !== start.releasedOn || validUntil !== start.validUntil || (half && target === 'released');

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { first.current?.focus(); }, []);
  // The form can go with its row, and what was typed with it.
  useEffect(() => () => { onDirty(false); onBusy(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onDirty(dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { question.current?.focus(); }, [asked]);
  // Its own write changes the card too.
  useEffect(() => { if (!writing.current && differs(card, start.card)) rebase(card); }, [card]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (kind !== 'state') return undefined;
    let current = true;
    readVersion(document, host.read, card.id).then((read) => {
      if (!current) return;
      setIntegrity(read.integrity);
      onIntegrity(card, read.integrity);
    }, (e: unknown) => { if (current) setError({ field: undefined, text: reason(e, locale) }); });
    return () => { current = false; };
  }, [card.files]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Shows how the version is now, in every field nobody touched. */
  function rebase(now: VersionCard): void {
    const next = formOf(now, host.today());
    const noDates = start.state === 'released' && now.state !== 'released' && (half || releasedOn !== start.releasedOn || validUntil !== start.validUntil);
    setName((typed) => (typed === start.name ? next.name : typed));
    setNote((typed) => (typed === start.note ? next.note : typed));
    setState((chosen) => (chosen === start.state ? next.state : chosen));
    setReleasedOn((typed) => (noDates || typed === start.releasedOn ? next.releasedOn : typed));
    setValidUntil((typed) => (noDates || typed === start.validUntil ? next.validUntil : typed));
    setStart(next);
    setMoved({ card: now, noDates });
    setAsked(null);
    setError(null);
  }

  const halfDate = (): HTMLInputElement | undefined =>
    [...(form.current?.querySelectorAll<HTMLInputElement>('input[type="date"]') ?? [])].find((input) => input.validity.badInput);
  const readHalf = (): void => setHalf(halfDate() !== undefined);

  /** What to send, or `null` with the field already refused. */
  function change(): Omit<VersionChange, 'today'> | null {
    if (kind === 'name') {
      return {
        ...(name === start.name ? {} : { name }),
        ...(note === start.note ? {} : { note: note.trim() === '' ? null : note }),
      };
    }
    if (target !== 'released') return target === card.state ? {} : { state: target };
    // A date half typed holds no value and says so only here.
    const unfinished = halfDate();
    if (unfinished !== undefined) { refuse(unfinished.name, E.badDate); return null; }
    if (card.state === 'released') {
      return {
        ...(releasedOn === start.releasedOn ? {} : { releasedOn }),
        ...(validUntil === start.validUntil ? {} : { validUntil: validUntil === '' ? null : validUntil }),
      };
    }
    return { state: 'released', ...(releasedOn === '' ? {} : { releasedOn }), ...(validUntil === '' ? {} : { validUntil }) };
  }

  function refuse(field: string | undefined, text: string): void {
    flushSync(() => { setAsked(null); setError({ field, text }); });
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-error]')?.focus();
  }

  /** `archives`: the released versions the person agreed to archive. */
  async function save(archives: readonly VersionCard[] | null): Promise<void> {
    if (writing.current) return;
    const sent = change();
    if (sent === null) return;
    if (Object.keys(sent).length === 0) { onCancel(); return; }
    writing.current = true;
    setBusy(true);
    onBusy(true);
    setError(null);
    setMoved(null);
    const unseen = (document: ProjectDocument): void => {
      const now = document.versions?.find((held) => held.id === card.id);
      if (now !== undefined && differs(now, start.card)) throw new CardChanged(now);
    };
    const releasing = sent.state === 'released';
    try {
      const today = host.today();
      if (releasing && archives === null) {
        const now = (await host.current()).document;
        unseen(now);
        const previous = others(now, card);
        if (previous.length > 0) {
          // Whatever would be refused is refused before asking.
          await updateVersion(now, host.read, card.id, { ...sent, today, archivePrevious: true });
          if (alive.current) setAsked(previous);
          return;
        }
      }
      const result = await host.change((latest, read) => {
        unseen(latest);
        if (releasing && !same(others(latest, card), archives ?? [])) throw new Changed();
        return updateVersion(latest, read, card.id, { ...sent, today, ...(releasing && archives !== null ? { archivePrevious: true } : {}) });
      });
      if (!alive.current) return;
      if (result === null) { submit.current?.focus(); return; }
      const label = (sent.name ?? card.name).trim();
      onDone(result.archived.length === 0 ? E.saved(label) : E.released(label, quoted(archives!)));
    } catch (e) {
      if (!alive.current) return;
      if (e instanceof CardChanged) {
        flushSync(() => rebase(e.card));
        notice.current?.focus();
      } else if (e instanceof Changed) {
        const previous = others((await host.current()).document, card);
        if (previous.length > 0) setAsked(previous);
        else refuse(undefined, reason(new VersionError('transition', card.state, 'released'), locale));
      } else refuse(fieldOf(e), reason(e, locale));
    } finally {
      writing.current = false;
      if (alive.current) { setBusy(false); onBusy(false); }
    }
  }

  const quoted = (cards: readonly VersionCard[]): string => cards.map((c) => C.quoted(c.name)).join(', ');
  const edit = (apply: () => void): void => { apply(); setError(null); setAsked(null); };
  const invalid = (field: string): { name: string; 'aria-invalid': true | undefined; 'aria-describedby': string | undefined } =>
    ({ name: field, 'aria-invalid': error?.field === field ? true : undefined, 'aria-describedby': error?.field === field ? `${base}-${field}` : undefined });
  const why = (field: string): React.ReactNode => error?.field === field && <small className="versiones-error" role="alert" id={`${base}-${field}`}>{error.text}</small>;
  const fields = kind === 'name' ? ['name', 'note'] : target === 'released' ? ['releasedOn', 'validUntil'] : [];
  const repeated = kind === 'name' && name !== start.name && versionsOfProcess(document, card.process).some((other) => other.id !== card.id && other.name === name.trim());

  return (
    <form ref={form} className="campos versiones-formulario" noValidate aria-labelledby={`${base}-title`} onSubmit={(e) => { e.preventDefault(); if (asked === null) void save(null); }}>
      <h4 id={`${base}-title`}>{kind === 'name' ? E.nameHeading(start.name) : E.stateHeading(start.name)}</h4>
      {moved !== null && <p ref={notice} className="versiones-aviso" role="alert" tabIndex={-1}>{texto(`${E.changed([
        C.quoted(moved.card.name), texts.states[moved.card.state],
        ...(moved.card.releasedOn === undefined ? [] : [texts.releasedOn(moved.card.releasedOn)]),
        ...(moved.card.validUntil === undefined ? [] : [texts.validUntil(moved.card.validUntil)]),
        ...(moved.card.note === undefined ? [] : [moved.card.note]),
      ].map((part) => part.replace(/\.$/, '')).join(' · '))} ${moved.noDates ? E.noDates : E.kept}`)}</p>}
      {kind === 'name' ? <>
        <label className="campo">
          <span>{C.name}</span>
          <input ref={first} type="text" autoComplete="off" value={name} {...invalid('name')} onChange={(e) => edit(() => setName(e.target.value))} />
        </label>
        {why('name')}
        {repeated && <small className="versiones-aviso" role="status">{C.repeated}</small>}
        <small className="versiones-nota">{texts.textNote()}</small>
        <label className="campo">
          <span>{C.note}</span>
          <textarea rows={3} value={note} {...invalid('note')} onChange={(e) => edit(() => setNote(e.target.value))} />
        </label>
        {why('note')}
        <small className="versiones-nota">{texts.textNote()}</small>
      </> : <>
        <label className="campo">
          <span>{E.state}</span>
          <select ref={first} value={target} onChange={(e) => edit(() => setState(e.target.value as VersionState))}>
            {offered.map((to) => <option key={to} value={to}>{texts.states[to]}</option>)}
          </select>
        </label>
        {card.state !== 'released' && TRANSITIONS[card.state].includes('released') && <>
          {integrity === null && error === null && <small className="versiones-nota" role="status">{E.checking}</small>}
          {(integrity === 'changed' || integrity === 'missing') && <small className="versiones-aviso">
            {reason(new VersionError(integrity === 'missing' ? 'content-missing' : 'content-changed'), locale)}
          </small>}
        </>}
        {target === 'released' && <>
          <label className="campo">
            <span>{E.releasedOn}</span>
            <input type="date" value={releasedOn} {...invalid('releasedOn')} onChange={(e) => edit(() => { setReleasedOn(e.target.value); readHalf(); })}
              // A date half typed fires no change.
              onKeyUp={readHalf} onBlur={readHalf} />
          </label>
          {why('releasedOn')}
          <label className="campo">
            <span>{E.validUntil}</span>
            <input type="date" value={validUntil} {...invalid('validUntil')} onChange={(e) => edit(() => { setValidUntil(e.target.value); readHalf(); })}
              // A date half typed fires no change.
              onKeyUp={readHalf} onBlur={readHalf} />
          </label>
          {why('validUntil')}
        </>}
        <small className="versiones-nota">{texts.stateNote()}</small>
      </>}
      {error !== null && !fields.includes(error.field ?? '') && <p className="versiones-error" role="alert" data-error tabIndex={-1}>{error.text}</p>}
      {asked !== null ? <div className="versiones-confirmar" role="group" aria-labelledby={`${base}-question`}>
        <p ref={question} id={`${base}-question`} tabIndex={-1}>{E.archives(card.name, quoted(asked))}</p>
        <div className="versiones-acciones">
          <button type="button" className="boton primario" aria-disabled={busy} onClickCapture={sinDobleClic} onClick={() => void save(asked)}>{E.release}</button>
          <button type="button" className="boton" aria-disabled={busy} onClick={() => { if (writing.current) return; flushSync(() => setAsked(null)); submit.current?.focus(); }}>{E.cancel}</button>
        </div>
      </div> : <div className="versiones-acciones">
        <button ref={submit} type="submit" className="boton primario" aria-disabled={busy}>{E.save}</button>
        <button type="button" className="boton" aria-disabled={busy} onClick={() => { if (!writing.current) onCancel(); }}>{E.cancel}</button>
      </div>}
    </form>
  );
}
