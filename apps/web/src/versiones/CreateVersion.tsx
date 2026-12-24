/** The form that freezes the working draft of a process as a new version (#1235, VERSIONS § 3.1). */
import {
  asVersion3, createVersion, notUtf8Scenarios, processesOf, versionSize, VersionError, type ProjectDocument,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from '../i18n';
import { bytes, reason, versionTexts } from './comun';
import { defaultName, fieldOf, scenarioNames, versionsOfProcess } from './comunVersiones';
import type { VersionsHost } from './host';

export interface CreateVersionProps {
  readonly host: VersionsHost;
  /** The slug of the process to freeze. */
  readonly process: string;
  /** Something is typed that leaving would drop. */
  readonly onDirty?: ((dirty: boolean) => void) | undefined;
  /** Created: `text` says so. */
  readonly onDone: (text: string) => void;
  readonly onCancel: () => void;
}

export function CreateVersion({ host, process: slug, onDirty, onDone, onCancel }: CreateVersionProps): React.JSX.Element {
  const S = useStrings();
  const C = S.versiones.createVersion;
  const locale = useLocale();
  const texts = versionTexts(locale);
  const base = useId();
  const [document, setDocument] = useState<ProjectDocument | null>(null);
  const [proposed, setProposed] = useState('');
  /** `null`: not touched, the proposed one. */
  const [typed, setTyped] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [leftOut, setLeftOut] = useState<readonly string[]>([]);
  const [error, setError] = useState<{ readonly field: string | undefined; readonly text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const alive = useRef(true);
  const nameField = useRef<HTMLInputElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const [createdAt] = useState(() => new Date().toISOString());
  const name = typed ?? proposed;

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { nameField.current?.focus(); }, []);
  // The form can go with its row, and what was typed with it.
  useEffect(() => () => onDirty?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onDirty?.(typed !== null || note !== ''); }, [typed, note]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let current = true;
    host.current().then(async ({ document: read }) => {
      const version3 = asVersion3(read);
      const process = processesOf(version3).find((p) => p.slug === slug);
      if (process === undefined) throw new VersionError('no-process', slug);
      const offered = await defaultName(version3, process, locale);
      if (!current) return;
      setDocument(read);
      setProposed(offered);
      // Run without keeping it: the only way the engine says what a version would leave out.
      const dry = await createVersion(version3, host.read, process.id!, { name: offered, createdAt });
      if (current) { setLeftOut(dry.leftOut); setError(null); }
    }).catch((e: unknown) => {
      if (!current) return;
      setLeftOut([]);
      // A name typed later may be accepted: only what no name changes is said before.
      if (fieldOf(e) === undefined) setError({ field: undefined, text: reason(e, locale) });
    });
    return () => { current = false; };
  }, [host.revision, slug, locale]); // eslint-disable-line react-hooks/exhaustive-deps

  const process = document === null ? undefined : processesOf(document).find((p) => p.slug === slug);
  const size = useMemo(() => {
    if (document === null) return null;
    const version3 = asVersion3(document);
    const id = processesOf(version3).find((p) => p.slug === slug)?.id ?? '';
    const of = (label: string): { bytes: number; packed: number } | null => {
      try { return versionSize(version3, id, { name: label, createdAt, ...(note.trim() === '' ? {} : { note }) }); } catch { return null; }
    };
    // A name that is not accepted yet leaves the figures of the proposed one.
    return of(name) ?? of(proposed);
  }, [document, slug, name, proposed, note, createdAt]);

  const repeated = document !== null && versionsOfProcess(document, process?.id).some((card) => card.name === name.trim());
  const unreadableText = document === null || process === undefined ? [] : notUtf8Scenarios(document, process);

  function refuse(e: unknown): void {
    flushSync(() => { setError({ field: fieldOf(e), text: reason(e, locale) }); });
    (window.document.getElementById(`${base}-${fieldOf(e) ?? 'form'}`) ?? window.document.getElementById(`${base}-form`))?.focus();
  }

  async function create(): Promise<void> {
    // Before the proposed name is there, an empty one is not the person's.
    if (writing.current || document === null) return;
    writing.current = true;
    setBusy(true);
    setError(null);
    const shown = process?.id;
    const now = new Date().toISOString();
    try {
      const result = await host.change((latest, read) => {
        const version3 = asVersion3(latest);
        const found = processesOf(version3).find((p) => p.slug === slug);
        // Another project behind the form can have a process with the same slug.
        if (found === undefined || (shown !== undefined && found.id !== shown)) throw new VersionError('no-process', shown ?? slug);
        return createVersion(version3, read, found.id!, { name, createdAt: now, ...(note.trim() === '' ? {} : { note }) });
      });
      if (!alive.current) return;
      if (result === null) { submit.current?.focus(); return; }
      onDone([
        texts.created(name.trim(), bytes(result.bytes, locale), bytes(result.packed, locale)),
        texts.createdSave(),
        ...(result.leftOut.length === 0 ? [] : [C.wasLeftOut(scenarioNames(result.leftOut))]),
      ].join(' '));
    } catch (e) {
      if (alive.current) refuse(e);
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const invalid = (field: string): { 'aria-invalid': true | undefined; 'aria-describedby': string } =>
    ({ 'aria-invalid': error?.field === field ? true : undefined, 'aria-describedby': `${base}-${field}-hint` });
  const why = (field: string): React.ReactNode => error?.field === field && <small className="versiones-error" role="alert">{error.text}</small>;

  return (
    <form className="campos versiones-formulario" noValidate aria-labelledby={`${base}-title`} onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <h3 id={`${base}-title`}>{C.heading}</h3>
      <label className="campo">
        <span>{C.name}</span>
        <input ref={nameField} id={`${base}-name`} type="text" autoComplete="off" value={name} {...invalid('name')} onChange={(e) => { setTyped(e.target.value); setError(null); }} />
      </label>
      {why('name')}
      {repeated && <small className="versiones-aviso" role="status">{C.repeated}</small>}
      <small className="versiones-nota" id={`${base}-name-hint`}>{texts.textNote()}</small>
      <label className="campo">
        <span>{C.note}</span>
        <textarea id={`${base}-note`} rows={3} value={note} {...invalid('note')} onChange={(e) => { setNote(e.target.value); setError(null); }} />
      </label>
      {why('note')}
      <small className="versiones-nota" id={`${base}-note-hint`}>{texts.textNote()}</small>
      {leftOut.length > 0 && <p className="versiones-aviso">{C.leftOut(scenarioNames(leftOut))}</p>}
      {unreadableText.length > 0 && <p className="versiones-aviso">{C.notUtf8(scenarioNames(unreadableText))}</p>}
      {size !== null && <p>{texts.beforeCreate(bytes(size.bytes, locale), bytes(size.packed, locale))}</p>}
      {error !== null && error.field !== 'name' && error.field !== 'note' && <p className="versiones-error" role="alert" id={`${base}-form`} tabIndex={-1}>{error.text}</p>}
      <div className="versiones-acciones">
        <button ref={submit} type="submit" className="boton primario" aria-disabled={busy || document === null}>{C.submit}</button>
        <button type="button" className="boton" onClick={onCancel}>{C.cancel}</button>
      </div>
    </form>
  );
}
