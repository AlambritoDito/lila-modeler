/**
 * The view "Quality records" (#1302, RM-10 §§ 3.2, 3.3): the switch of the project and, while it is on,
 * the list above it (#1303) and, over the list, the form of one record (#1304). Without a window, as Studio mounts it in a tab; `QualityRecordsWindow`
 * is the one of Classic. It keeps no document of its own: what it shows is read from the host again on
 * each revision, and the write gets the document as it is then.
 */
import { qualityEnabled, RecordError, setQualityEnabled, type ProjectDocument } from '@lila-modeler/engine/project';
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from '../i18n';
import { Ventana } from '../versiones/Ventana';
import { ignoreHeldKey, ignoreSecondClick } from './clics';
import { qualityTexts, reason, recordCount, switchUnreadable } from './comun';
import type { QualityHost } from './host';
import { QualityForm, type FormTarget, type QualityFormHandle } from './QualityForm';
import { QualityList, type QualityListHandle, type QualityListProps, type RecordKey } from './QualityList';
import './calidad.css';

export interface QualityRecordsGuard {
  readonly mayLeave: QualityFormHandle['mayLeave'];
  /** `true` when a form took the Escape: the window stays. */
  readonly escape: () => boolean;
}

export interface QualityRecordsProps extends Pick<QualityListProps, 'onGoTo' | 'onOpenVersion' | 'initialFilter' | 'handle'> {
  readonly host: QualityHost;
  /**
   * Opens a record, or a new one, somewhere else (the panel of Studio). Without it the view shows the
   * form over the list.
   */
  readonly onOpenRecord?: ((target: FormTarget) => void) | undefined;
  /** For a window around the view: whether it may close, asking about a form with typed text, and its Escape. */
  readonly guard?: Ref<QualityRecordsGuard> | undefined;
  /** A loose `.bpmn`: it has no switch (§ 3.2). The app does not offer the view then either. */
  readonly loose?: boolean | undefined;
  /** Told what the switch says each time it is read, for a window that has another size then. */
  readonly onEnabled?: ((enabled: boolean) => void) | undefined;
  /** Beside the «new» buttons while the records are on: the export of the list (#1309). */
  readonly tools?: React.ReactNode;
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

const NEW: readonly FormTarget['type'][] = ['quality-finding', 'quality-audit', 'quality-action'];

export function QualityRecords({ host, loose, onEnabled, onOpenRecord, onOpenVersion, onGoTo, handle, guard, tools, ...list }: QualityRecordsProps): React.JSX.Element {
  const V = useStrings().calidad.vista;
  const F = useStrings().calidad.formulario;
  const C = useStrings().calidad.cambios;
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
  /** The forms open over the list: the one shown is the last, the others are what it goes back to. */
  const [forms, setForms] = useState<readonly { readonly target: FormTarget; readonly n: number; readonly name: string }[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  /** The action added here after one that did not work, by the id of that one: its offer is not made twice. */
  const [followed, setFollowed] = useState<ReadonlyMap<string, string>>(new Map());
  const opened = useRef(0);
  const form = useRef<QualityFormHandle>(null);
  const rows = useRef<QualityListHandle>(null);
  const creating = useRef<HTMLDivElement>(null);
  /** What takes the focus once the list is shown again. */
  const back = useRef<RecordKey | 'new' | null>(null);

  useImperativeHandle(handle, () => ({ focusRecord: (key) => rows.current?.focusRecord(key) }));
  useImperativeHandle(guard, () => ({
    mayLeave: (then) => form.current?.mayLeave(then) ?? true,
    escape: () => {
      if (form.current === null) return false;
      form.current.escape();
      return true;
    },
  }));
  useLayoutEffect(() => {
    if (forms.length > 0 || back.current === null) return;
    const to = back.current;
    back.current = null;
    if (to === 'new') creating.current?.querySelector('button')?.focus();
    else rows.current?.focusRecord(to);
  }, [forms]);

  /** From the form: a version is opened read-only or not at all, never its working draft in its place. */
  const goTo: QualityRecordsProps['onGoTo'] = (target) => {
    if ('version' in target && target.version !== undefined) onOpenVersion?.(target);
    else onGoTo(target);
  };
  function open(target: FormTarget): void {
    setSaved(null);
    if (onOpenRecord !== undefined) onOpenRecord(target);
    else {
      const name = 'id' in target ? read?.document.qualityRecords?.find((r) => r.type === target.type && r.id === target.id)?.name ?? target.id : F.nuevos[target.type];
      setForms((all) => [...all, { target, n: ++opened.current, name }]);
    }
  }
  function closeForm(written?: { readonly key: RecordKey; readonly name: string; readonly deleted?: boolean; readonly unchanged?: boolean }): void {
    // The row of the record the person opened from the list, or of the one just written.
    const [first] = forms;
    if (forms.length === 1) back.current = written?.key ?? ('id' in first!.target ? first!.target : 'new');
    const { target: done } = forms.at(-1)!;
    if (written !== undefined && 'after' in done && done.after !== undefined) setFollowed((all) => new Map(all).set(done.after!, written.key.id));
    if (written !== undefined && written.unchanged !== true) setSaved(written.deleted === true ? C.eliminado(written.name) : F.guardado(written.name));
    // A form under this one is read again: what was just written is in it.
    setForms((all) => all.slice(0, -1));
  }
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

  const shown = forms.at(-1);
  if (loose === true) return <div className="calidad-vista"><p className="calidad-nota">{V.suelto}</p></div>;
  if (read === null) {
    return <div className="calidad-vista">{error === null ? <p className="calidad-nota" role="status">{V.leyendo}</p> : <p className="catalogo-error" role="alert">{error}</p>}</div>;
  }
  // Until the new revision is read the switch shows the old one, and takes no click.
  const blocked = busy || read.broken || read.revision !== host.revision;

  return (
    <div
      className={read.enabled ? 'calidad-vista encendida' : 'calidad-vista'}
      onClickCapture={ignoreSecondClick}
      onKeyDownCapture={ignoreHeldKey}
      onKeyDown={(e) => {
        // Escape is the question's while it is asked: the window it may be in stays open.
        if (!asking || e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        if (!busy) answer(false);
      }}
    >
      {shown !== undefined && (
        <QualityForm
          key={shown.n} handle={form} host={host} target={shown.target} onClose={closeForm} onOpen={open} onGoTo={goTo}
          opensVersions={onOpenVersion !== undefined}
          backLabel={forms.length > 1 ? F.volver(forms.at(-2)!.name) : undefined}
          notice={saved} followedBy={'id' in shown.target ? followed.get(shown.target.id) : undefined}
        />
      )}
      {/* Hidden under a form, not gone: the filters and the rows drawn are kept. */}
      <div className="calidad-portada" hidden={shown !== undefined}>
        <p className="calidad-aviso" id={`${id}-recomendacion`}>{texts.qualityNotRecommended()}</p>
        {read.enabled && (
          <div className="calidad-nuevos" ref={creating}>
            {NEW.map((type, i) => <button type="button" key={type} className={i === 0 ? 'boton primario' : 'boton'} onClick={() => open({ type })}>{F.nuevos[type]}</button>)}
            <span className="calidad-nota calidad-guardado">{saved}</span>
            {tools}
          </div>
        )}
        {read.enabled
          ? <QualityList {...list} handle={rows} onOpenRecord={open} onGoTo={onGoTo} onOpenVersion={onOpenVersion} host={host} document={read.document} />
          : read.count > 0 && <p className="calidad-ocultos">{texts.qualityHidden(read.count)}</p>}
      </div>
      <div className="calidad-pie" hidden={shown !== undefined}>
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
      {/* Never hidden and there before its text, so that what was written is announced. */}
      <span className="calidad-oculto" role="status">{saved}</span>
    </div>
  );
}

/**
 * The view in the window Classic opens it in. It closes before going to a process or an element. The card
 * of a risk or a control, and a saved version, open over it and give the focus back; a record opens over the list.
 */
export function QualityRecordsWindow({ onClose, onGoTo, salir, mostrar, ...props }: Omit<QualityRecordsProps, 'onEnabled' | 'guard'> & {
  readonly onClose: () => void;
  /**
   * For whoever takes the window away without closing it (a link in a card over it): `false` while a
   * form holds typed text, which is then asked about, and `then` runs if it is discarded.
   */
  readonly salir?: Ref<(then: () => void) => boolean> | undefined;
  /** For whoever takes away what was over the window: shows it again, with the focus where it was. */
  readonly mostrar?: Ref<() => void> | undefined;
}): React.JSX.Element {
  const S = useStrings();
  const [enabled, setEnabled] = useState(false);
  const view = useRef<QualityRecordsGuard>(null);
  const body = useRef<HTMLDivElement>(null);
  /** Where the focus last was in the view: a card removed from over it gives nothing back by itself. */
  const last = useRef<HTMLElement | null>(null);
  const show = (): void => {
    const dialog = body.current?.closest('dialog');
    if (dialog?.open === false) dialog.showModal();
    last.current?.focus();
  };
  useImperativeHandle(mostrar, () => show);
  useImperativeHandle(salir, () => (then) => {
    // So that the question is seen.
    show();
    return view.current?.mayLeave(then) ?? true;
  });
  /** The person has just discarded what was typed: the close goes on. */
  const leaving = useRef(false);
  const closeAgain = (): void => {
    leaving.current = true;
    body.current?.closest('dialog')?.querySelector<HTMLButtonElement>(':scope > header button')?.click();
  };
  // Gone from the page at once, as the other windows close before they navigate: the app may look for an open dialog.
  return (
    <Ventana
      title={S.calidad.ventana.titulo} size={enabled ? 'ancha' : 'estrecha'} onClose={onClose}
      canClose={() => leaving.current || view.current === null || view.current.mayLeave(closeAgain)}
      onEscape={() => view.current?.escape() ?? false}
    >
      <div ref={body} onFocus={(e) => { last.current = e.target as HTMLElement; }}>
        <QualityRecords
          {...props} guard={view} onEnabled={setEnabled}
          onGoTo={(target) => { if (!('object' in target)) flushSync(onClose); onGoTo(target); }}
        />
      </div>
    </Ventana>
  );
}
