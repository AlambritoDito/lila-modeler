/**
 * The saved versions in the confirmation of deleting a catalog object (#1238, VERSIONS § 3.4), for
 * `CatalogPanel`. They are read before the delete is run: a delete that would go without a question
 * gets one when a version uses the object, and one the panel asks about says it above. Nothing here
 * refuses a delete. Without `source`, nothing is held.
 */
import { catalogKey, type CatalogObject, type ProjectDocument } from '@lila-modeler/engine/project';
import { useEffect, useRef, useState } from 'react';
import { attemptDelete, versionsStatement, type DeleteChoice, type VersionsStatement } from '../catalogDelete';
import { sinDobleClic } from '../confirmacion';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { reason, swallowRestOfClick } from './comun';
import type { VersionsHost } from './host';
import './versiones.css';

const CARD_FILE = /^records\/process-version\/[^/]+\.json$/;
/** A frozen file does not change under its card: the same cards say the same. */
const markOf = (document: ProjectDocument): string => JSON.stringify([
  document.id,
  (document.versions ?? []).map((card) => [card.id, card.files]),
  (document.problems ?? []).filter((p) => CARD_FILE.test(p.file)).map((p) => p.file),
]);

type State = { readonly key: string } & (
  | { readonly phase: 'reading' }
  | { readonly phase: 'failed'; readonly why: string }
  /** `own`: the panel would not ask, so this does. */
  | { readonly phase: 'found'; readonly says: VersionsStatement | null; readonly mark: string; readonly own: boolean; readonly changed: boolean }
);

export function useObjectVersions({ source, selected, objects, run }: {
  readonly source: Pick<VersionsHost, 'current' | 'read'> | undefined;
  /** The `catalogKey` on screen. */
  readonly selected: string | null;
  readonly objects: readonly CatalogObject[];
  /** The panel's delete: asked again once the versions are read. */
  readonly run: (object: CatalogObject, choice?: DeleteChoice) => void;
}) {
  const S = useStrings();
  const T = S.versiones.deleteObject;
  const locale = useLocale();
  const [state, setState] = useState<State | null>(null);
  const turn = useRef<AbortController | null>(null);
  const passing = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const latest = useRef({ selected, objects, run });
  latest.current = { selected, objects, run };

  const stop = (): void => { turn.current?.abort(); turn.current = null; setState(null); };
  useEffect(() => { if (state !== null && state.key !== selected) stop(); }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => turn.current?.abort(), []);
  // Not the delete button: a second press of it is ignored, and Cancel is what there is to press.
  const asks = state !== null && (state.phase !== 'found' || state.own);
  useEffect(() => { if (asks) cancelButton.current?.focus(); }, [asks, state?.phase]);

  function go(object: CatalogObject, choice?: DeleteChoice): void {
    const { objects: now, run: remove } = latest.current;
    passing.current = true;
    // As it is now: a field written on the way here has a new revision.
    try { remove(now.find((o) => catalogKey(o) === catalogKey(object)) ?? object, choice); } finally { passing.current = false; }
  }

  async function check(object: CatalogObject, choice: DeleteChoice | undefined, before: State | null): Promise<void> {
    const key = catalogKey(object);
    turn.current?.abort();
    const mine = new AbortController();
    turn.current = mine;
    const over = (): boolean => mine.signal.aborted || latest.current.selected !== key;
    const answered = before?.phase === 'found' && before.key === key ? before : null;
    try {
      const { document } = await source!.current();
      if (over()) return;
      // A project without versions has nothing to read.
      if (answered === null && (document.versions?.length ?? 0) === 0 && !(document.problems ?? []).some((p) => CARD_FILE.test(p.file))) {
        go(object, choice);
        return;
      }
      const mark = markOf(document);
      if (answered?.mark !== mark) {
        setState({ key, phase: 'reading' });
        let files = 0;
        const says = await versionsStatement(document, async (id, name) => {
          mine.signal.throwIfAborted();
          // A turn for the page now and then, so that Cancel can be pressed.
          if (++files % 20 === 0) await new Promise((done) => setTimeout(done));
          return source!.read(id, name);
        }, object);
        if (over()) return;
        const same = answered !== null && JSON.stringify(answered.says) === JSON.stringify(says);
        if (!same) {
          // With an answer, or a delete it cannot run, the panel is asking: the line goes above its question.
          const asked = choice !== undefined || await attemptDelete(document, object).then((a) => a.state !== 'deleted', () => true);
          if (over()) return;
          // What was confirmed is not what there is now, or was not read: nothing goes yet.
          const held = answered !== null || (choice !== undefined && says !== null);
          const own = !asked && (says !== null || held);
          setState({ key, phase: 'found', says, mark, own, changed: answered !== null });
          if (own || held) return;
        } else setState({ ...answered, mark, own: false, changed: false });
      } else setState({ ...answered, own: false });
      go(object, choice);
    } catch (e) {
      if (!over()) setState({ key, phase: 'failed', why: reason(e, locale) });
    }
  }

  return {
    /** `true`: the panel waits; `run` is called again when it may go on. */
    holds(object: CatalogObject, choice?: DeleteChoice): boolean {
      if (source === undefined || passing.current) return false;
      const key = catalogKey(object);
      // A second press while it reads.
      if (state?.phase === 'reading' && state.key === key) return true;
      if (choice === undefined) opener.current = window.document.activeElement as HTMLElement | null;
      void check(object, choice, choice === undefined ? null : state);
      return true;
    },
    /** What to say once `object` is gone, if versions use it or could not be read. */
    answer(object: CatalogObject): string | null {
      return state?.phase === 'found' && state.says !== null && state.key === catalogKey(object) ? T.deleted(object.name, state.says.versions, state.says.unreadable) : null;
    },
    /** `asking`: the panel shows a question of its own about the object. */
    view(object: CatalogObject, asking: boolean): React.JSX.Element | null {
      if (state === null || state.key !== catalogKey(object)) return null;
      if (state.phase === 'found' && !state.own && (!asking || (state.says === null && !state.changed))) return null;
      const cancel = <button ref={cancelButton} type="button" className="boton" onClick={() => { stop(); opener.current?.focus(); }}>{S.app.cancelar}</button>;
      if (state.phase === 'reading') return (
        <div className="campo catalogo-en-uso"><p role="status">{T.reading}</p><div className="acciones">{cancel}</div></div>
      );
      if (state.phase === 'failed') return (
        <div className="campo catalogo-en-uso"><p className="catalogo-aviso" role="alert">{T.failed(state.why)}</p><div className="acciones">{cancel}</div></div>
      );
      const { says, own, changed } = state;
      const lines = <>
        {changed && <p className="catalogo-aviso" role="alert">{T.changed}</p>}
        {says !== null && says.versions > 0 && <p className="catalogo-aviso" role="alert">{texto(T.appears(object.name, says.versions))}</p>}
        {says !== null && says.unreadable > 0 && <p className="catalogo-aviso" role="alert">{T.unreadable(says.unreadable)}</p>}
      </>;
      if (!own) return <div className="versiones-en-versiones">{lines}</div>;
      return (
        <div className="campo catalogo-en-uso" role="group" aria-label={S.catalogo.panel.borrarDe(object.name)} onClickCapture={sinDobleClic}>
          {lines}
          <div className="acciones">
            <button type="button" className="boton" onClick={() => { swallowRestOfClick(); void check(object, undefined, state); }}>{S.catalogo.panel.borrarDe(object.name)}</button>
            {cancel}
          </div>
        </div>
      );
    },
  };
}
