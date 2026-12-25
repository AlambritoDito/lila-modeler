/**
 * The form of one record in a window of its own, over a card or the panel of an element (#1307); linked
 * records open over it. The app mounts one, for the record a section asked for (`QualityCards.onOpen`),
 * beside its cards and not inside them: it stays when the section goes, and it is keyed by the opening
 * of the project, so that it dies with it and nothing typed reaches another one.
 */
import type { QualityTarget } from '@lila-modeler/engine/project';
import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { useStrings } from '../i18n';
import { Ventana } from '../versiones/Ventana';
import { ignoreHeldKey, ignoreSecondClick } from './clics';
import type { QualityHost } from './host';
import { QualityForm, type FormTarget, type QualityFormHandle } from './QualityForm';
import type { QualityOpenRecord } from './QualitySection';
import './calidad.css';

export interface QualityRecordWindowProps {
  readonly host: QualityHost;
  readonly record: QualityOpenRecord;
  /** The window closed: the app drops it. */
  readonly onClose: () => void;
  /** Goes to what an entry of the record is about. A card or a version opens over the window; before anything else the window and the card close. */
  readonly onGoTo: (target: QualityTarget) => void;
  /** Opens a saved version read-only (#1236). Without it the form offers no button for it. */
  readonly onOpenVersion?: ((target: QualityTarget) => void) | undefined;
  /** As the list's (`QualityRecordsWindow`): `false` while the form holds typed text, then asked about; `then` runs if it is discarded. */
  readonly salir?: Ref<(then: () => void) => boolean> | undefined;
  /** As the list's: shows the window again, with the focus where it was. */
  readonly mostrar?: Ref<() => void> | undefined;
}

export function QualityRecordWindow({ host, record, onClose, onGoTo, onOpenVersion, salir, mostrar }: QualityRecordWindowProps): React.JSX.Element {
  const S = useStrings().calidad;
  const F = S.formulario;
  const [forms, setForms] = useState<readonly { readonly target: FormTarget; readonly n: number; readonly name: string }[]>(() => [{ target: { type: record.type, id: record.id }, n: 0, name: record.name }]);
  const [written, setWritten] = useState<string | null>(null);
  /** The action added here after one that did not work, by the id of that one: its offer is not made twice. */
  const [followed, setFollowed] = useState<ReadonlyMap<string, string>>(new Map());
  const opened = useRef(0);
  const form = useRef<QualityFormHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  /** What was typed is discarded or saved: the close goes on. */
  const leaving = useRef(false);
  // Through the button of the window, which shows the card again and gives the focus back.
  const close = (): void => {
    leaving.current = true;
    body.current?.closest('dialog')?.querySelector<HTMLButtonElement>(':scope > header button')?.click();
  };
  const shown = forms.at(-1)!;
  const last = useRef<HTMLElement | null>(null);
  useImperativeHandle(mostrar, () => () => {
    const dialog = body.current?.closest('dialog');
    if (dialog?.open === false) dialog.showModal();
    last.current?.focus();
  });
  useImperativeHandle(salir, () => (then) => {
    if (leaving.current || (form.current?.mayLeave(then) ?? true)) return true;
    // On top, whatever had taken its place, so that the question is seen.
    const dialog = body.current?.closest('dialog');
    dialog?.close();
    dialog?.showModal();
    return false;
  });

  async function open(target: FormTarget): Promise<void> {
    const name = 'id' in target ? (await host.current()).qualityRecords?.find((r) => r.type === target.type && r.id === target.id)?.name ?? target.id : F.nuevos[target.type];
    setWritten(null);
    setForms((all) => [...all, { target, n: ++opened.current, name }]);
  }

  return (
    // Its keys are not the app's: nothing behind the window hears them.
    <div onClickCapture={ignoreSecondClick} onKeyDownCapture={ignoreHeldKey} onKeyDown={(e) => e.stopPropagation()}>
      <Ventana
        title={S.ventana.titulo} size="ancha" onClose={onClose}
        canClose={() => leaving.current || form.current === null || form.current.mayLeave(close)}
        onEscape={() => { form.current?.escape(); return form.current !== null; }}
      >
        <div ref={body} className="calidad-vista" onFocus={(e) => { last.current = e.target as HTMLElement; }}>
          {written !== null && <p role="status" className="calidad-nota">{written}</p>}
          <QualityForm
            key={shown.n} handle={form} host={host} target={shown.target} opensVersions={onOpenVersion !== undefined}
            followedBy={'id' in shown.target ? followed.get(shown.target.id) : undefined}
            backLabel={forms.length > 1 ? F.volver(forms.at(-2)!.name) : S.seccion.volver}
            onOpen={(target) => void open(target)}
            onGoTo={(target) => {
              // From the form: a version is opened read-only or not at all, never its working draft in its place.
              const version = 'version' in target && target.version !== undefined;
              // A card or a saved version opens over the window: nothing typed is at stake.
              if (version) { onOpenVersion?.(target); return; }
              if ('object' in target) { onGoTo(target); return; }
              // The window first: the app may look for an open dialog.
              close();
              record.leave?.();
              onGoTo(target);
            }}
            onClose={(result) => {
              const done = shown.target;
              if (result !== undefined && 'after' in done && done.after !== undefined) setFollowed((all) => new Map(all).set(done.after!, result.key.id));
              if (result !== undefined && result.unchanged !== true) setWritten(result.deleted === true ? S.cambios.eliminado(result.name) : F.guardado(result.name));
              if (forms.length > 1) { setForms((all) => all.slice(0, -1)); return; }
              close();
              // The window is gone: what was written is said where its row was, also what a form over the first one wrote.
              const said = result !== undefined && result.unchanged !== true ? (result.deleted === true ? S.cambios.eliminado(result.name) : F.guardado(result.name)) : written;
              if (said !== null) record.onWritten?.(said);
            }}
          />
        </div>
      </Ventana>
    </div>
  );
}
