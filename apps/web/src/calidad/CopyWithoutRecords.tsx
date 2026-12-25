/**
 * The dialog of *Save a copy without quality records…* (#1309, RM-10 § 8.2): what stays, what the
 * person should know about evidence and attached files, and the copy. It only writes through
 * `onSave`; the open project is not touched.
 */
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { isAttachmentEntry, isUnderQuality, type LilaPreserved, type ProjectDocument } from '@lila-modeler/engine/project';
import { attachmentNames } from '../avisoAdjuntos';
import { nombreArchivo } from '../exportarDiagrama';
import { getLocale, useStrings } from '../i18n';
import { FILAS_POR_TANDA } from '../RiskRegister';
import { Ventana } from '../versiones/Ventana';
import { ignoreHeldKey, ignoreSecondClick } from './clics';
import { qualityTexts, reason } from './comun';
import { copyWithoutRecords, type CopyWithoutRecordsResult } from './copy';
import type { QualityHost } from './host';
import './calidad.css';

export interface CopyWithoutRecordsProps {
  readonly host: QualityHost;
  /** What a save of `document` would keep beside it, or `null` (`keptForCopy` of the store). */
  readonly kept: (document: ProjectDocument) => LilaPreserved | null | Promise<LilaPreserved | null>;
  /** #819: what a reload could not bring back of the file, which the copy will lack too. */
  readonly missing?: { readonly entries: readonly string[]; readonly objects: number } | undefined;
  /**
   * Writes the copy: a download in the browser, never a save picker. Rejecting shows why and keeps
   * the dialog; `false` (the person cancelled where to write it) only keeps it.
   */
  readonly onSave: (bytes: Uint8Array<ArrayBuffer>, name: string) => unknown;
  readonly onClose: () => void;
}

export function CopyWithoutRecords({ host, kept, missing, onSave, onClose }: CopyWithoutRecordsProps): React.JSX.Element {
  const S = useStrings();
  const M = S.calidad.copia;
  const [found, setFound] = useState<CopyWithoutRecordsResult | null>(null);
  const [withoutEvidence, setWithoutEvidence] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const open = useRef(true);
  const shown = useRef<CopyWithoutRecordsResult | null>(null);
  const [read, setRead] = useState<ProjectDocument | null>(null);
  const ticked = useRef(withoutEvidence);
  ticked.current = withoutEvidence;
  const box = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const failed = (e: unknown): void => { if (open.current) setError(M.failed(reason(e, getLocale()))); };
  const make = async (without: boolean): Promise<{ readonly name: string; readonly copy: CopyWithoutRecordsResult }> => {
    const document = await host.current();
    const copy = await copyWithoutRecords(document, await kept(document), { withoutEvidence: without });
    if (open.current) setRead(document);
    return { name: M.fileName(nombreArchivo(document.name)), copy };
  };

  /** Shows the lists of `copy`. A tick does not carry over to documents the person did not see. */
  function show(copy: CopyWithoutRecordsResult): void {
    const before = shown.current;
    shown.current = copy;
    // The box goes away: the focus stays in the dialog.
    if (copy.evidence.only.length === 0 && box.current !== null && document.activeElement === box.current) button.current?.focus();
    if (ticked.current && before !== null && JSON.stringify(before.evidence.only) !== JSON.stringify(copy.evidence.only)) {
      setWithoutEvidence(false);
      setError(M.changed);
    }
    setFound(copy);
  }

  useEffect(() => {
    open.current = true;
    let late = false;
    make(false).then(({ copy }) => {
      if (late) return;
      // An older failure to read is over; what was just said about the lists stays.
      setError((said) => (said === M.changed ? said : null));
      show(copy);
    }, (e: unknown) => { if (!late) failed(e); });
    return () => { late = true; open.current = false; };
  }, [host.revision]);

  /** As Escape: `Ventana` closes the dialog, shows the one below and gives the focus back. */
  const dismiss = (): void => { button.current!.closest('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })); };

  async function save(): Promise<void> {
    if (running.current || found === null) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const { name, copy } = await make(withoutEvidence);
      if (!open.current) return;
      // What would be left out is what the person was shown.
      if (withoutEvidence && JSON.stringify(copy.evidence) !== JSON.stringify(found.evidence)) {
        show(copy);
        setWithoutEvidence(false);
        setError(M.changed);
      } else if ((await onSave(copy.bytes, name)) !== false && open.current) {
        dismiss();
      }
    } catch (e) {
      failed(e);
    } finally {
      running.current = false;
      if (open.current) setBusy(false);
    }
  }

  const evidence = found?.evidence;
  const called = (id: string): React.JSX.Element => (
    <>
      <span>{found!.names.get(id) ?? id}</span>
      {host.showIds && found!.names.has(id) && <span className="calidad-id">{id}</span>}
    </>
  );

  // What a reload lost and the copy would have held: the record files are left out anyway.
  const lost = (missing?.entries ?? []).filter((entry) => !isUnderQuality(entry));
  const lacks = lost.length > 0;
  /** As the recovery notice of #940: an attached file by its document, up to three, and a number for the rest. */
  const lostText = (): string => {
    const nameOf = attachmentNames(read ?? {});
    const names = lost.map((entry) => (isAttachmentEntry(entry) ? nameOf(entry) : entry)).filter((name) => name !== null).slice(0, 3);
    return M.missing(names.join(', '), lost.length - names.length);
  };

  return (
    <Ventana title={M.title} size="estrecha" onClose={onClose}>
      <div className="calidad-copia" onClickCapture={ignoreSecondClick} onKeyDownCapture={ignoreHeldKey}>
        <p>{M.intro}</p>
        <p>{M.stays}</p>
        {lacks && <p role="status">{lostText()}</p>}
        {missing !== undefined && missing.objects > 0 && <p role="status">{S.app.faltantesObjetos(missing.objects)}</p>}
        {found === null && error === null && <p role="status">{M.reading}</p>}
        {evidence !== undefined && evidence.only.length > 0 && (
          <section>
            <h3>{M.onlyEvidence}</h3>
            <List items={evidence.only} render={called} />
            <label className="calidad-copia-casilla">
              <input ref={box} type="checkbox" checked={withoutEvidence} disabled={busy} onChange={(e) => setWithoutEvidence(e.target.checked)} />
              {M.leaveOut}
            </label>
          </section>
        )}
        {evidence !== undefined && evidence.kept.length > 0 && (
          <section>
            <h3>{M.evidenceStays}</h3>
            <List items={evidence.kept} render={({ id, reason: why }) => <>{called(id)}<span className="calidad-detalle">{M.why[why]}</span></>} />
          </section>
        )}
        {evidence !== undefined && evidence.unreadable.length > 0 && (
          <section>
            <h3>{M.unreadable}</h3>
            <List items={evidence.unreadable} render={(file) => file} />
          </section>
        )}
        {found !== null && found.unreferencedAttachments > 0 && (
          <section>
            <h3>{M.unreferenced}</h3>
            <p>{qualityTexts(getLocale()).projectCopyUnreferenced(found.unreferencedAttachments)}</p>
          </section>
        )}
        {error !== null && <p className="calidad-error" role="alert">{error}</p>}
        <div className="calidad-acciones">
          {/* The notice of a reload says «cancel», and the question of Save has that button too. */}
          {lacks && <button type="button" className="boton" onClick={dismiss}>{S.app.cancelar}</button>}
          <button ref={button} type="button" className="boton primario" aria-disabled={found === null || busy} onClick={() => void save()}>{lacks ? M.missingConfirm : M.save}</button>
        </div>
      </div>
    </Ventana>
  );
}

/** The first rows of a list, and a button for the next ones. */
function List<T>({ items, render }: { readonly items: readonly T[]; readonly render: (item: T) => React.ReactNode }): React.JSX.Element {
  const S = useStrings();
  const [shown, setShown] = useState(FILAS_POR_TANDA);
  const list = useRef<HTMLUListElement>(null);
  function more(): void {
    flushSync(() => setShown(shown + FILAS_POR_TANDA));
    // The button may be gone: the focus goes to the first new item, which has nothing of its own to press.
    const first = list.current!.children[shown] as HTMLElement;
    first.tabIndex = -1;
    first.focus();
  }
  return (
    <>
      <ul ref={list}>{items.slice(0, shown).map((item, at) => <li key={at}>{render(item)}</li>)}</ul>
      {items.length > shown && <button type="button" className="boton" onClick={more}>{S.calidad.copia.more(shown, items.length)}</button>}
    </>
  );
}
