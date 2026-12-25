/**
 * The view "Quality records" (#1302, RM-10 §§ 3.2, 3.3): the switch of the project and, while it is on,
 * the list above it (#1303). Without a window, as Studio mounts it in a tab; `QualityRecordsWindow`
 * is the one of Classic. It keeps no document of its own: what it shows is read from the host again on
 * each revision, and the write gets the document as it is then.
 */
import { qualityEnabled, RecordError, setQualityEnabled, type ProjectDocument } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from '../i18n';
import { Ventana } from '../versiones/Ventana';
import { qualityTexts, reason, recordCount, switchUnreadable } from './comun';
import type { QualityHost } from './host';
import { QualityList, type QualityListProps } from './QualityList';
import './calidad.css';

export interface QualityRecordsProps extends Pick<QualityListProps, 'onOpenRecord' | 'onGoTo' | 'onOpenVersion' | 'initialFilter' | 'handle'> {
  readonly host: QualityHost;
  /** A loose `.bpmn`: it has no switch (§ 3.2). The app does not offer the view then either. */
  readonly loose?: boolean | undefined;
  /** Told what the switch says each time it is read, for a window that has another size then. */
  readonly onEnabled?: ((enabled: boolean) => void) | undefined;
}

interface Read {
  readonly revision: unknown;
  readonly document: ProjectDocument;
  readonly enabled: boolean;
  /** `records/quality.json` could not be read. */
  readonly broken: boolean;
  /** The record files, excluded ones included. */
  readonly count: number;
}

export function QualityRecords({ host, loose, onEnabled, ...list }: QualityRecordsProps): React.JSX.Element {
  const V = useStrings().calidad.vista;
  const locale = useLocale();
  const texts = qualityTexts(locale);
  const id = useId();
  const [read, setRead] = useState<Read | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The text of turning off is said, and the person has not answered yet. */
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const control = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const revision = useRef(host.revision);
  revision.current = host.revision;

  useEffect(() => {
    let live = true;
    const at = host.revision;
    // What was asked or refused was about another state of the project, perhaps another project.
    if (question.current?.contains(document.activeElement) === true) control.current?.focus();
    setAsking(false);
    setError(null);
    host.current().then(
      (document) => {
        if (!live) return;
        const enabled = qualityEnabled(document);
        setRead({ revision: at, document, enabled, broken: switchUnreadable(document), count: recordCount(document) });
        onEnabled?.(enabled);
      },
      (e: unknown) => { if (live) setError(reason(e, locale)); },
    );
    return () => { live = false; };
  }, [host.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  async function write(enabled: boolean): Promise<void> {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    const at = revision.current;
    try {
      // `null` (the question of version 3 was not accepted) leaves everything as it was.
      await host.change((document) => ({ document: setQualityEnabled(document, enabled) }));
    } catch (e) {
      if (revision.current === at) setError(reason(e, locale));
    } finally {
      running.current = false;
      setBusy(false);
      setAsking(false);
    }
  }

  /** The focus goes back to the switch: the buttons that had it are gone. */
  function answer(off: boolean): void {
    control.current?.focus();
    if (off) void write(false);
    else setAsking(false);
  }

  if (loose === true) return <div className="calidad-vista"><p className="calidad-nota">{V.suelto}</p></div>;
  if (read === null) {
    return <div className="calidad-vista">{error === null ? <p className="calidad-nota" role="status">{V.leyendo}</p> : <p className="catalogo-error" role="alert">{error}</p>}</div>;
  }
  // Until the new revision is read the switch shows the old one, and takes no click.
  const blocked = busy || read.broken || read.revision !== host.revision;

  return (
    <div
      className={read.enabled ? 'calidad-vista encendida' : 'calidad-vista'}
      onKeyDown={(e) => {
        // Escape is the question's while it is asked: the window it may be in stays open.
        if (!asking || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        if (!busy) answer(false);
      }}
    >
      <p className="calidad-aviso" id={`${id}-recomendacion`}>{texts.qualityNotRecommended()}</p>
      {read.enabled ? <QualityList {...list} host={host} document={read.document} /> : read.count > 0 && <p className="calidad-ocultos">{texts.qualityHidden(read.count)}</p>}
      <div className="calidad-pie">
        {/* The question hangs over the switch and takes no room: nothing moves under the pointer, so the
            second click of a double click lands on the switch again and answers nothing. */}
        <div className="calidad-mando">
          <label className="calidad-interruptor">
            <input
              ref={control} type="checkbox" role="switch" checked={read.enabled}
              aria-disabled={blocked} aria-describedby={[...(read.broken ? [`${id}-ilegible`] : []), ...(read.enabled ? [] : [`${id}-recomendacion`]), `${id}-notas`].join(' ')}
              onChange={() => {
                if (blocked || asking) return;
                if (read.enabled && read.count > 0) setAsking(true);
                else void write(!read.enabled);
              }}
            />
            <span>{V.interruptor}</span>
          </label>
          {asking && (
            <div ref={question} className="calidad-confirmar" role="group" aria-labelledby={`${id}-apagar`}>
              <p id={`${id}-apagar`}>{texts.qualityTurningOff(read.count)}</p>
              <button type="button" className="boton primario" aria-disabled={busy} onClick={() => answer(true)}>{V.apagar}</button>
              <button type="button" className="boton" autoFocus onClick={() => answer(false)}>{V.cancelar}</button>
            </div>
          )}
        </div>
        <p className="calidad-nota" id={`${id}-notas`}>{texts.qualityOwnNotes()}</p>
        {read.broken && <p id={`${id}-ilegible`} className="catalogo-error" role="status">{reason(new RecordError({ reason: 'settings-unreadable' }), locale)}</p>}
        {error !== null && <p className="catalogo-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

/**
 * The view in the window Classic opens it in. It closes before going to a process or an element. The card
 * of a risk or a control opens over it, as a record does, and gives the focus back to the row.
 */
export function QualityRecordsWindow({ onClose, onGoTo, onOpenVersion, ...props }: Omit<QualityRecordsProps, 'onEnabled'> & { readonly onClose: () => void }): React.JSX.Element {
  const S = useStrings();
  const [enabled, setEnabled] = useState(false);
  return (
    <Ventana title={S.calidad.ventana.titulo} size={enabled ? 'ancha' : 'estrecha'} onClose={onClose}>
      {/* Gone from the page at once, as the other windows close before they navigate: the app may look for an open dialog. */}
      <QualityRecords
        {...props} onEnabled={setEnabled}
        onGoTo={(target) => { if (!('object' in target)) flushSync(onClose); onGoTo(target); }}
        onOpenVersion={onOpenVersion && ((target) => { flushSync(onClose); onOpenVersion(target); })}
      />
    </Ventana>
  );
}
