/** Recovering a version without losing the working draft (#1237, VERSIONS § 5). */
import {
  createVersion, notUtf8Scenarios, processesOf, processIds, readVersion, recoverVersion, versionSize, VersionError,
  type ProjectDocument, type ReadVersionFile, type RecoverOptions, type VersionCard, type VersionIntegrity, type VersionRead,
} from '@lila-modeler/engine/project';
import type { Locale } from '@lila-modeler/engine/messages';
import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { bytes, reason, versionTexts } from './comun';
import { defaultName, fieldOf, scenarioNames, versionsOfProcess } from './comunVersiones';
import { sinDobleClic } from '../confirmacion';
import type { VersionsHost } from './host';
import { Ventana } from './Ventana';
import './versiones.css';

export interface RecoverVersionProps {
  readonly host: VersionsHost;
  /** The id of the version. */
  readonly version: string;
  /** A recovery is running: leaving would lose its answer. */
  readonly onBusy?: ((busy: boolean) => void) | undefined;
  /** Cancel, or Close once it is done. */
  readonly onClose: () => void;
}

/** What the person was asked about: the version, and the draft it would replace. */
function marks(document: ProjectDocument, card: VersionCard, found: VersionRead): { readonly version: string; readonly draft: string } {
  const target = processesOf(document).find((p) => p.id === card.process);
  return {
    // The frozen files as read, not only the card: they can be altered while it asks.
    version: JSON.stringify([card.name, card.processName, card.files, found.integrity, found.content]),
    draft: target === undefined ? '' : JSON.stringify([target.model.xml, target.scenarios, (document.problems ?? []).map((p) => p.file)]),
  };
}

interface Question {
  readonly card: VersionCard;
  readonly mark: ReturnType<typeof marks>;
  /** Of the process as it is called now, or of the card when it was deleted. */
  readonly process: string;
  readonly deleted: boolean;
  readonly integrity: VersionIntegrity;
  /** The engine's answer: there is nothing to ask about the draft. */
  readonly saved: boolean;
  /** Why the draft cannot be written over, whatever is chosen. */
  readonly blocked: string | null;
  readonly proposed: string;
  /** The names its process has in use. */
  readonly taken: readonly string[];
  readonly size: { readonly bytes: number; readonly packed: number } | null;
  readonly leftOut: readonly string[];
  readonly notUtf8: readonly string[];
  /** The model holds U+FFFD where the file was not text (#726). */
  readonly replaced: boolean;
  /** The version the draft turned out to be in after it was asked about as unsaved. */
  readonly heldBy: string | null;
  /** As a new process: its name, and the processes that declare a BPMN process id it declares. */
  readonly newName: string;
  readonly twins: readonly { readonly name: string; readonly id: string }[];
}

/** Every answer comes from the engine, run and not kept. */
async function ask(document: ProjectDocument, read: ReadVersionFile, id: string, locale: Locale): Promise<Question> {
  const createdAt = new Date().toISOString();
  const found = await readVersion(document, read, id);
  const { integrity, content } = found;
  const card = document.versions!.find((held) => held.id === id)!;
  const processes = processesOf(document);
  const target = processes.find((p) => p.id === card.process);
  const base = {
    card, mark: marks(document, card, found), integrity, deleted: target === undefined, process: target?.name || card.processName || card.name,
    saved: false, blocked: null, proposed: '', taken: [], size: null, leftOut: [], notUtf8: [], replaced: false, heldBy: null, newName: '', twins: [],
  };
  if (content === undefined) return base;
  const made = await recoverVersion(document, read, id, { as: 'process', createdAt });
  const newName = processesOf(made.document).find((p) => p.id === made.process)!.name;
  const declared = new Set(processIds(content.model));
  const twins = processes.flatMap((p) => processIds(p.model.xml).filter((x) => declared.has(x)).map((x) => ({ name: p.name || p.slug, id: x })));
  if (target === undefined) return { ...base, newName, twins };

  let saved = true;
  let blocked: string | null = null;
  try {
    await recoverVersion(document, read, id, { as: 'draft', createdAt });
  } catch (e) {
    if (!(e instanceof VersionError)) throw e;
    if (e.reason === 'draft-not-saved') saved = false;
    else blocked = reason(e, locale);
  }
  if (saved) return { ...base, newName, twins, saved, blocked };

  const proposed = await defaultName(document, target, locale);
  const fields = { name: proposed, createdAt };
  let size: Question['size'] = null;
  let leftOut: readonly string[] = [];
  // A draft no version can hold is refused when asked to save it, in the engine's words.
  try {
    size = versionSize(document, card.process, fields);
    leftOut = (await createVersion(document, read, card.process, fields)).leftOut;
  } catch (e) {
    if (!(e instanceof VersionError)) throw e;
  }
  const taken = versionsOfProcess(document, card.process).map((held) => held.name);
  return { ...base, newName, twins, proposed, taken, size, leftOut, notUtf8: notUtf8Scenarios(document, target), replaced: target.model.xml.includes('\uFFFD') };
}

/** The name of a version that holds the draft, the recovered one first: with another beside it, the engine finds the draft in either. */
async function holder(document: ProjectDocument, read: ReadVersionFile, card: VersionCard): Promise<string | null> {
  for (const held of [card, ...versionsOfProcess(document, card.process).filter((other) => other.id !== card.id)]) {
    const versions = held === card ? [card] : [card, held];
    try {
      await recoverVersion({ ...document, versions }, read, card.id, { as: 'draft', createdAt: new Date().toISOString() });
    } catch (e) {
      if (e instanceof VersionError && e.reason === 'draft-not-saved') continue;
      // Any other refusal comes after the draft was found.
      if (!(e instanceof VersionError)) throw e;
    }
    return held.name;
  }
  return null;
}

/** Reads each frozen file once: what was compared is what is recovered. */
function once(read: ReadVersionFile): ReadVersionFile {
  const seen = new Map<string, ReturnType<ReadVersionFile>>();
  return (version, name) => {
    const key = `${version}/${name}`;
    const found = seen.get(key) ?? read(version, name);
    seen.set(key, found);
    return found;
  };
}

type Choice = 'save' | 'discard' | 'plain' | 'process';

/** The project is no longer what was asked about. */
class Stale extends Error {}

export function RecoverVersion(props: RecoverVersionProps): React.JSX.Element {
  // Another version starts from nothing.
  return <Recover key={props.version} {...props} />;
}

function Recover({ host, version, onBusy, onClose }: RecoverVersionProps): React.JSX.Element {
  const S = useStrings();
  const R = S.versiones.recoverVersion;
  const C = S.versiones.createVersion;
  const locale = useLocale();
  const texts = versionTexts(locale);
  const base = useId();
  const [question, setQuestion] = useState<Question | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [asNew, setAsNew] = useState(false);
  /** `null`: not touched, the proposed one. */
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<{ readonly field: string | undefined; readonly text: string } | null>(null);
  const [changed, setChanged] = useState(false);
  const [done, setDone] = useState<readonly string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(0);
  const writing = useRef(false);
  const finished = useRef(false);
  const shown = useRef<Question | null>(null);
  const alive = useRef(true);
  const primary = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const changedNotice = useRef<HTMLParagraphElement>(null);
  const focused = useRef(false);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => onBusy?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Its own write changes the project too.
    if (writing.current || finished.current) return undefined;
    let current = true;
    host.current().then(async ({ document }) => {
      const next = await ask(document, host.read, version, locale);
      const before = shown.current;
      const turnedSaved = before !== null && next.saved && (!before.saved || before.heldBy !== null);
      return turnedSaved ? { ...next, heldBy: await holder(document, once(host.read), next.card) } : next;
    }).then(
      (next) => {
        if (!current) return;
        const before = shown.current;
        if (before !== null && (before.mark.version !== next.mark.version || before.mark.draft !== next.mark.draft || before.saved !== next.saved)) setChanged(true);
        shown.current = next;
        setQuestion(next);
        setGone(null);
      },
      (e: unknown) => {
        if (!current) return;
        shown.current = null;
        setQuestion(null);
        setGone(reason(e, locale));
      },
    );
    return () => { current = false; };
  }, [host.revision, version, locale, asked]); // eslint-disable-line react-hooks/exhaustive-deps

  const offered = question !== null && question.integrity !== 'missing';
  // With the commit: a later effect could run once the window was closed and take the focus given back.
  useLayoutEffect(() => {
    if (!offered || focused.current) return;
    focused.current = true;
    primary.current?.focus();
  }, [offered]);
  useLayoutEffect(() => { if (done !== null) close.current?.focus(); }, [done]);

  async function recover(choice: Choice): Promise<void> {
    if (writing.current || question === null) return;
    writing.current = true;
    const { mark } = question;
    const name = typed ?? question.proposed;
    setBusy(true);
    onBusy?.(true);
    setError(null);
    setChanged(false);
    const options: RecoverOptions = {
      as: choice === 'process' ? 'process' : 'draft',
      createdAt: new Date().toISOString(),
      ...(choice === 'save' ? { saveDraftAs: name } : {}),
      ...(choice === 'discard' ? { discardDraft: true } : {}),
    };
    let heldBy: string | null = null;
    try {
      const result = await host.change(async (latest, read) => {
        const frozen = once(read);
        const card = latest.versions?.find((held) => held.id === version);
        if (card !== undefined) {
          const now = marks(latest, card, await readVersion(latest, frozen, version));
          if (now.version !== mark.version || (choice !== 'process' && now.draft !== mark.draft)) throw new Stale();
        }
        const made = await recoverVersion(latest, frozen, version, options);
        // Another version took the draft meanwhile: none was made under the name typed.
        if (choice === 'save' && made.savedAs === undefined) heldBy = await holder(latest, frozen, card!);
        return made;
      });
      if (!alive.current) return;
      if (result === null) { primary.current?.focus(); return; }
      finished.current = true;
      const recovered = processesOf(result.document).find((p) => p.id === result.process)!.name;
      const savedAs = result.document.versions?.find((held) => held.id === result.savedAs)?.name;
      setDone([
        choice === 'process' ? R.recoveredNew(question.card.name, recovered) : R.recovered(question.card.name, recovered),
        ...(savedAs === undefined ? [] : [R.draftSaved(savedAs)]),
        ...(heldBy === null ? [] : [R.heldBy(heldBy)]),
        ...(result.leftOut.length === 0 ? [] : [C.wasLeftOut(scenarioNames(result.leftOut))]),
        texts.createdSave(),
      ]);
    } catch (e) {
      if (!alive.current) return;
      // Read again: the refusal may be the first news of a change.
      writing.current = false;
      setAsked((n) => n + 1);
      if (e instanceof Stale || (e instanceof VersionError && e.reason === 'draft-not-saved')) {
        flushSync(() => setChanged(true));
        changedNotice.current?.focus();
        return;
      }
      const field = fieldOf(e);
      // A draft that no version counts as holding (U+FFFD) can still be equal to the newest one (§ 3.1).
      const text = e instanceof VersionError && e.reason === 'no-changes' ? `${reason(e, locale)} ${R.keepDraft}` : reason(e, locale);
      flushSync(() => setError({ field, text }));
      window.document.getElementById(`${base}-${field === 'name' ? 'name' : 'error'}`)?.focus();
    } finally {
      writing.current = false;
      if (alive.current) { setBusy(false); onBusy?.(false); }
    }
  }

  const cancel = (): void => { if (!writing.current) onClose(); };
  const cancelButton = <button type="button" className="boton" aria-disabled={busy} onClick={cancel}>{R.cancel}</button>;

  if (done !== null) return (
    <div className="versiones-recuperar">
      <div role="status">{done.map((line) => <p key={line}>{texto(line)}</p>)}</div>
      <div className="versiones-acciones"><button ref={close} type="button" className="boton primario" onClick={(e) => { if (e.detail < 2) onClose(); }}>{R.close}</button></div>
    </div>
  );
  if (question === null) return (
    <div className="versiones-recuperar">
      {gone === null ? <p role="status">{R.reading}</p> : <p className="versiones-fallo" role="alert">{gone}</p>}
      <div className="versiones-acciones">{cancelButton}</div>
    </div>
  );

  const { card, deleted, saved } = question;
  const toProcess = deleted || asNew;
  const asksDraft = !toProcess && !saved;
  const name = typed ?? question.proposed;
  const repeated = asksDraft && question.taken.includes(name.trim());
  return (
    <form className="campos versiones-formulario versiones-recuperar" noValidate aria-labelledby={`${base}-title`}
      onSubmit={(e) => { e.preventDefault(); void recover(toProcess ? 'process' : saved ? 'plain' : 'save'); }}
      // A key held since the button that opened this does not answer it.
      onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); }}
    >
      <h3 id={`${base}-title`}>{texto(R.heading(card.name, question.process))}</h3>
      {changed && <p ref={changedNotice} className="versiones-aviso" role="alert" tabIndex={-1}>{R.changed}</p>}
      {question.heldBy !== null && !toProcess && <p className="versiones-aviso" role="status">{texto(R.heldBy(question.heldBy))}</p>}
      {!offered ? <>
        <p className="versiones-fallo" role="alert">{reason(new VersionError('content-missing'), locale)}</p>
        <div className="versiones-acciones">{cancelButton}</div>
      </> : <>
        {question.integrity === 'changed' && <p className="versiones-aviso">{texts.changed()}</p>}
        {deleted ? <p className="versiones-aviso">{texto(R.deleted(question.process))}</p> : (
          <fieldset className="versiones-destino" onClickCapture={sinDobleClic}>
            <legend>{R.destination}</legend>
            {[false, true].map((value) => (
              <label key={String(value)}>
                <input type="radio" name={`${base}-as`} checked={asNew === value} disabled={busy} onChange={() => { setAsNew(value); setError(null); }} />
                <span>{value ? R.asProcess : texto(R.asDraft(question.process))}</span>
              </label>
            ))}
          </fieldset>
        )}
        {toProcess ? <>
          <p>{texto(R.newProcess(question.newName))}</p>
          {question.twins.length > 0 && <p className="versiones-aviso">{texto(R.sameId(
            question.twins.map((t) => (host.showIds ? `${t.name} (${t.id})` : t.name)).join(', '),
          ))}</p>}
        </> : <>
          <p>{texto(saved ? R.saved(question.process) : R.unsaved(question.process))}</p>
          {question.blocked !== null && <p className="versiones-fallo" role="alert">{question.blocked}</p>}
        </>}
        {asksDraft && <>
          <label className="campo">
            <span>{R.name}</span>
            <input id={`${base}-name`} type="text" autoComplete="off" value={name} readOnly={busy}
              aria-invalid={error?.field === 'name' ? true : undefined} aria-describedby={`${base}-name-hint`}
              onChange={(e) => { setTyped(e.target.value); setError(null); }} />
          </label>
          {error?.field === 'name' && <small className="versiones-error" role="alert">{error.text}</small>}
          {repeated && <small className="versiones-aviso" role="status">{C.repeated}</small>}
          <small className="versiones-nota" id={`${base}-name-hint`}>{texts.textNote()}</small>
          {question.leftOut.length > 0 && <p className="versiones-aviso">{C.leftOut(scenarioNames(question.leftOut))}</p>}
          {question.notUtf8.length > 0 && <p className="versiones-aviso">{C.notUtf8(scenarioNames(question.notUtf8))}</p>}
          {question.replaced && <p className="versiones-aviso">{R.replaced}</p>}
          {question.size !== null && <p className="versiones-nota">{texts.beforeCreate(bytes(question.size.bytes, locale), bytes(question.size.packed, locale))}</p>}
        </>}
        {error !== null && error.field !== 'name' && <p className="versiones-fallo" role="alert" id={`${base}-error`} tabIndex={-1}>{error.text}</p>}
        {busy && <p role="status">{R.waiting}</p>}
        {/* The buttons change with the answer: the rest of a double click was meant for the ones before. */}
        <div className="versiones-acciones" onClickCapture={sinDobleClic}>
          <button ref={primary} type="submit" className="boton primario" aria-disabled={busy}>
            {toProcess ? R.recoverNew : saved ? R.recover : R.saveAndRecover}
          </button>
          {asksDraft && <button type="button" className="boton" aria-disabled={busy} onClick={() => void recover('discard')}>{R.discard}</button>}
          {cancelButton}
        </div>
      </>}
    </form>
  );
}

/** The view in the window Classic opens it in. */
export function RecoverWindow({ onClose, ...view }: Omit<RecoverVersionProps, 'onBusy'>): React.JSX.Element {
  const S = useStrings();
  const busy = useRef(false);
  // The buttons of the view close the window as its own button does, which gives the focus back.
  const body = useRef<HTMLDivElement>(null);
  return (
    <Ventana title={S.versiones.recoverVersion.title} onClose={onClose} canClose={() => !busy.current}>
      <div ref={body}>
        <RecoverVersion {...view} onBusy={(value) => { busy.current = value; }}
          onClose={() => body.current?.closest('dialog')?.querySelector<HTMLButtonElement>(':scope > header > button')?.click()} />
      </div>
    </Ventana>
  );
}
