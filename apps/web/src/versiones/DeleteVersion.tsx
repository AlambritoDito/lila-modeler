/**
 * Deleting a version (#1238, VERSIONS §§ 3.3 and 4.4): the question and its answer. Over `VersionsHost`
 * and an id; `DeleteWindow` also leaves the focus on the row that was next to the deleted one.
 */
import { deleteVersion, processesOf, VersionError, type ProjectDocument } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { QualityDeleteLines, qualityDeleteLines } from '../calidad/DeleteQuality';
import { sinDobleClic } from '../confirmacion';
import { useLocale, useStrings, type Locale } from '../i18n';
import { texto } from '../KpiList';
import { reason, swallowRestOfClick, versionTexts } from './comun';
import type { VersionsHost } from './host';
import { Ventana } from './Ventana';
import './versiones.css';

export interface DeleteVersionProps {
  readonly host: VersionsHost;
  /** The id of the version. */
  readonly version: string;
  /** The delete is being written: leaving would lose its answer. */
  readonly onBusy?: ((busy: boolean) => void) | undefined;
  /** Cancel. */
  readonly onClose: () => void;
  /** It is gone from the project. */
  readonly onDeleted: () => void;
}

/** What the person is asked about. `mark`: when it differs, it is asked again. */
function question(document: ProjectDocument, id: string, locale: Locale) {
  const card = document.versions?.find((held) => held.id === id);
  if (card === undefined) throw new VersionError('no-version', id);
  const process = processesOf(document).find((p) => p.id === card.process);
  const of = process?.name || card.processName || card.name;
  // #1308 (RM-10 § 5.3): the records that name it, part of the same question.
  const registros = qualityDeleteLines(document, { versions: [id] }, locale);
  return { name: card.name, process: of, released: card.state === 'released', registros, mark: JSON.stringify([document.id, card, process === undefined, of, registros]) };
}

/** The project is no longer what was asked about. */
class Stale extends Error {}

export function DeleteVersion(props: DeleteVersionProps): React.JSX.Element {
  // Another version starts from nothing.
  return <Delete key={props.version} {...props} />;
}

function Delete({ host, version, onBusy, onClose, onDeleted }: DeleteVersionProps): React.JSX.Element {
  const S = useStrings();
  const D = S.versiones.deleteVersion;
  const locale = useLocale();
  const texts = versionTexts(locale);
  const heading = useId();
  const [asked, setAsked] = useState<ReturnType<typeof question> | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const writing = useRef(false);
  const finished = useRef(false);
  const shown = useRef<string | null>(null);
  const alive = useRef(true);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const changedNotice = useRef<HTMLParagraphElement>(null);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => onBusy?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // Its own write changes the project too.
    if (writing.current || finished.current) return undefined;
    let current = true;
    host.current().then(({ document }) => question(document, version, locale)).then(
      (next) => {
        if (!current) return;
        if (shown.current !== null && shown.current !== next.mark) setChanged(true);
        shown.current = next.mark;
        setAsked(next);
        setGone(null);
      },
      (e: unknown) => {
        if (!current) return;
        shown.current = null;
        setAsked(null);
        setGone(reason(e, locale));
      },
    );
    return () => { current = false; };
  }, [host.revision, version, locale, again]); // eslint-disable-line react-hooks/exhaustive-deps

  // On the button that changes nothing, as soon as there is one.
  const ready = asked !== null || gone !== null;
  // And again when what held the focus is drawn anew or goes: the version gone, or released.
  useEffect(() => { if (ready) cancelButton.current?.focus(); }, [ready, asked === null, asked?.released]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(): Promise<void> {
    if (writing.current || asked === null) return;
    writing.current = true;
    setBusy(true);
    onBusy?.(true);
    setError(null);
    setChanged(false);
    try {
      const result = await host.change(async (latest) => {
        if (question(latest, version, locale).mark !== asked.mark) throw new Stale();
        return { document: deleteVersion(latest, version) };
      });
      if (!alive.current || result === null) return;
      finished.current = true;
      writing.current = false;
      onBusy?.(false);
      swallowRestOfClick();
      onDeleted();
    } catch (e) {
      if (!alive.current) return;
      // Read again: the refusal may be the first news of a change.
      writing.current = false;
      setAgain((n) => n + 1);
      if (e instanceof Stale) {
        flushSync(() => setChanged(true));
        changedNotice.current?.focus();
      } else setError(reason(e, locale));
    } finally {
      if (!finished.current) {
        writing.current = false;
        if (alive.current) { setBusy(false); onBusy?.(false); }
      }
    }
  }

  const cancel = <button ref={cancelButton} type="button" className="boton" aria-disabled={busy} onClick={() => { if (!writing.current) onClose(); }}>{D.cancel}</button>;

  if (asked === null) return (
    <div className="versiones-borrar">
      {gone === null ? <p role="status">{D.reading}</p> : <p className="versiones-fallo" role="alert">{gone}</p>}
      <div className="versiones-acciones">{cancel}</div>
    </div>
  );
  return (
    <div
      className="versiones-borrar" role="group" aria-labelledby={heading}
      // A key held since the button that opened this does not answer it.
      onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); }}
    >
      <h3 id={heading}>{texto(D.heading(asked.name, asked.process))}</h3>
      {changed && <p ref={changedNotice} className="versiones-aviso" role="alert" tabIndex={-1}>{D.changed}</p>}
      {asked.released
        ? <p className="versiones-fallo versiones-mayuscula" role="alert">{reason(new VersionError('released'), locale)}</p>
        : <><p>{texts.deleteConfirm()} {texts.deleteSave()}</p><QualityDeleteLines lines={asked.registros} /></>}
      {error !== null && <p className="versiones-fallo versiones-mayuscula" role="alert">{error}</p>}
      {busy && <p role="status">{D.waiting}</p>}
      {/* The rest of a double click was meant for what was there before. */}
      <div className="versiones-acciones" onClickCapture={sinDobleClic}>
        {!asked.released && <button type="button" className="boton primario" aria-disabled={busy} onClick={() => void remove()}>{D.remove}</button>}
        {cancel}
      </div>
    </div>
  );
}

/** The rows of the list that hold `version`, and what was beside its own. */
function place(version: string) {
  const all = [...window.document.querySelectorAll<HTMLElement>('li[data-version]')];
  const own = all.find((row) => row.dataset.version === version);
  const list = own?.closest<HTMLElement>('.versiones-lista');
  if (own === undefined || list === null || list === undefined) return null;
  const rows = all.filter((row) => list.contains(row));
  const at = rows.indexOf(own);
  return { list, beside: [rows[at + 1], rows[at - 1]].flatMap((row) => row?.dataset.version ?? []) };
}

/** The view in the window Classic opens it in. */
export function DeleteWindow({ onClose, onDeleted, ...view }: Omit<DeleteVersionProps, 'onBusy' | 'onDeleted'> & { readonly onDeleted?: (() => void) | undefined }): React.JSX.Element {
  const S = useStrings();
  const busy = useRef(false);
  const deleted = useRef(false);
  // Read before anything is deleted.
  const [was] = useState(() => place(view.version));
  const body = useRef<HTMLDivElement>(null);
  // The buttons of the view close the window as its own button does, which gives the focus back.
  const press = (from: Element | null | undefined): void => from?.closest('dialog')?.querySelector<HTMLButtonElement>(':scope > header > button')?.click();
  function closed(): void {
    if (deleted.current) {
      // A window that shows the deleted version has nothing left to show.
      press([...window.document.querySelectorAll<HTMLElement>('dialog[open] [data-viewer-of]')].find((el) => el.dataset.viewerOf === view.version));
      const rows = [...(was?.list.querySelectorAll<HTMLElement>('li[data-version]') ?? [])];
      const next = was?.beside.map((id) => rows.find((row) => row.dataset.version === id)).find((row) => row !== undefined);
      (next ?? was?.list.querySelector<HTMLElement>('h3[tabindex]'))?.focus();
      onDeleted?.();
    }
    onClose();
  }
  return (
    <Ventana title={S.versiones.deleteVersion.title} size="estrecha" onClose={closed} canClose={() => !busy.current}>
      <div ref={body}>
        <DeleteVersion {...view} onBusy={(value) => { busy.current = value; }}
          onClose={() => press(body.current)} onDeleted={() => { deleted.current = true; press(body.current); }} />
      </div>
    </Ventana>
  );
}
