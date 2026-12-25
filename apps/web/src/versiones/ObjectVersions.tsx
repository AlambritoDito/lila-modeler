/**
 * The saved versions in the confirmation of deleting a catalog object (#1238, VERSIONS § 3.4), for
 * `CatalogPanel`. They are read before the delete is run: a delete that would go without a question
 * gets one when a version uses the object, and one the panel asks about says it above. Nothing here
 * refuses a delete. Without `source`, or without versions, nothing is held.
 *
 * A press is one turn: the object, the choice and the panel's question as they were then. Any change
 * or cancel of them, another object, another project or the panel closing aborts it, so that what runs
 * is what was on screen when the button was pressed.
 */
import { catalogKey, qualityUses, type CatalogObject, type ProjectDocument } from '@lila-modeler/engine/project';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { qualityNumberLines } from '../calidad/DeleteQuality';
import { attemptDelete, versionsStatement, type DeleteChoice, type VersionsStatement } from '../catalogDelete';
import { sinDobleClic } from '../confirmacion';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { reason, swallowRestOfClick } from './comun';
import type { VersionsHost } from './host';
import './versiones.css';

const CARD_FILE = /^records\/process-version\/[^/]+\.json$/;
/** `true` when the project has a version, loaded or not. */
export const anyVersion = (document: Pick<ProjectDocument, 'versions' | 'problems'>): boolean =>
  (document.versions?.length ?? 0) > 0 || (document.problems ?? []).some((p) => CARD_FILE.test(p.file));
/** A frozen file does not change under its card: the same cards say the same. */
const markOf = (document: ProjectDocument): string => JSON.stringify([
  document.id,
  (document.versions ?? []).map((card) => [card.id, card.files]),
  (document.problems ?? []).filter((p) => CARD_FILE.test(p.file)).map((p) => p.file),
  unreadRecords(document),
]);
/** #1308 (RM-10 § 5.3): each confirmation says how many record files could not be read, this one too. */
const unreadRecords = (document: ProjectDocument): number => qualityUses(document, {}).unreadableRecords;

export type ObjectVersionsSource = Pick<VersionsHost, 'current' | 'read'> & {
  /** `anyVersion` of the project, known at once: a project without versions deletes as ever. */
  readonly any: () => boolean;
  /** Which opening of a project this is: nothing read of one is said or done in another, a copy with the same ids included. */
  readonly opening: () => unknown;
};

/** What is said of the versions, and of which cards it was read. */
interface Found {
  readonly phase: 'found';
  readonly key: string;
  readonly says: (VersionsStatement & { readonly records: number }) | null;
  readonly mark: string;
  /** The panel would not ask, so this does. */
  readonly own: boolean;
  /** A press did not go: what it answered had changed. */
  readonly changed: boolean;
}

type State = Found
  /** `before`: what was on screen when the button was pressed; `choice`: that button. */
  | { readonly phase: 'reading'; readonly key: string; readonly choice: string; readonly before: Found | null }
  | { readonly phase: 'failed'; readonly key: string; readonly why: string };

export function useObjectVersions({ source, selected, question, objects, run }: {
  readonly source: ObjectVersionsSource | undefined;
  /** The `catalogKey` on screen. */
  readonly selected: string | null;
  /** The panel's question as it is on screen, its replacement included; `null` without one. */
  readonly question: unknown;
  readonly objects: readonly CatalogObject[];
  /** The panel's delete, once the versions are read: `said` is what to say after it. */
  readonly run: (object: CatalogObject, choice: DeleteChoice | undefined, said: string | null) => void;
}) {
  const S = useStrings();
  const T = S.versiones.deleteObject;
  const locale = useLocale();
  const [state, setState] = useState<State | null>(null);
  const turn = useRef<AbortController | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const latest = useRef({ objects, run });
  latest.current = { objects, run };
  const latestSource = useRef(source);
  latestSource.current = source;
  const opening = source?.opening();

  const openedAs = useRef(opening);
  // A layout effect: before a read that is waiting can go on.
  useLayoutEffect(() => {
    const other = openedAs.current !== opening;
    openedAs.current = opening;
    setState((s) => (s === null || other || s.key !== selected ? null : s.phase === 'reading' ? s.before : s));
    return () => turn.current?.abort();
  }, [selected, question, opening]);
  // Not the delete button: a second press of it is ignored, and Cancel is what there is to press.
  const asks = state !== null && (state.phase !== 'found' || state.own);
  useEffect(() => { if (asks) cancelButton.current?.focus(); }, [asks, state?.phase]);

  async function check(object: CatalogObject, choice: DeleteChoice | undefined, answered: Found | null): Promise<void> {
    const key = catalogKey(object);
    turn.current?.abort();
    const mine = new AbortController();
    turn.current = mine;
    // Read now, and not when it is rendered: the other project is there first.
    const from = source!.opening();
    const over = (): boolean => mine.signal.aborted || latestSource.current?.opening() !== from;
    const go = (says: VersionsStatement | null): void => {
      const { objects: now, run: remove } = latest.current;
      // As it is now: a field written on the way here has a new revision.
      remove(now.find((o) => catalogKey(o) === key) ?? object, choice, says === null ? null : T.deleted(object.name, says.versions, says.unreadable));
    };
    try {
      let { document } = await source!.current();
      if (over()) return;
      let mark = markOf(document);
      if (answered?.mark === mark) {
        setState({ ...answered, own: false });
        go(answered.says);
        return;
      }
      setState({ phase: 'reading', key, choice: JSON.stringify(choice ?? null), before: answered });
      const objectIn = (d: ProjectDocument): CatalogObject | undefined => d.catalog?.find((o) => catalogKey(o) === key);
      const pressed = JSON.stringify(objectIn(document));
      let files = 0;
      let says: Found['says'];
      let asked: boolean;
      let other: boolean;
      // The file can change on disk and be read again meanwhile: what is said is of the project as it is at the end.
      for (;;) {
        const uses = await versionsStatement(document, async (id, name) => {
          if (over()) throw new DOMException('aborted', 'AbortError');
          // A turn for the page now and then, so that Cancel can be pressed.
          if (++files % 20 === 0) await new Promise((done) => setTimeout(done));
          return source!.read(id, name);
        }, object);
        says = uses === null ? null : { ...uses, records: unreadRecords(document) };
        if (over()) return;
        // With an answer the panel is asking already. Without one it may ask, or delete at once.
        // With the object as it is there: an older revision is refused, and would count as asked.
        asked = choice !== undefined || await attemptDelete(document, objectIn(document) ?? object).then((a) => a.state !== 'deleted', () => true);
        if (over()) return;
        const { document: now } = await source!.current();
        if (over()) return;
        const held = JSON.stringify(objectIn(now));
        const still = markOf(now) === mark && held === JSON.stringify(objectIn(document));
        other = held !== pressed;
        if (still) break;
        document = now;
        mark = markOf(now);
      }
      const same = !other && answered !== null && JSON.stringify(answered.says) === JSON.stringify(says);
      const changed = other || (!same && (answered !== null || (choice !== undefined && says !== null)));
      const own = !asked && !same && (other || says !== null || answered !== null);
      setState({ phase: 'found', key, says, mark, own, changed });
      // A press with an answer that no longer holds waits. One without can go: it only gets the panel's question.
      if (own || (choice !== undefined && changed)) return;
      go(says);
    } catch (e) {
      if (!over()) setState({ phase: 'failed', key, why: reason(e, locale) });
    }
  }

  return {
    /** `true`: the panel waits; `run` is called when it may go on. */
    holds(object: CatalogObject, choice?: DeleteChoice): boolean {
      if (source === undefined) return false;
      const key = catalogKey(object);
      const shown = state?.phase === 'reading' ? state.before : state?.phase === 'found' ? state : null;
      // No version, and nothing said of one that was there.
      if (!source.any() && (shown?.key !== key || shown.says === null)) return false;
      // A second press of the same button while it reads.
      if (state?.phase === 'reading' && state.key === key && state.choice === JSON.stringify(choice ?? null)) return true;
      if (choice === undefined) opener.current = window.document.activeElement as HTMLElement | null;
      // The rest of a double click must not answer what this press brings up.
      swallowRestOfClick();
      void check(object, choice, choice === undefined || shown?.key !== key ? null : shown);
      return true;
    },
    /** `asking`: the panel shows a question of its own about the object, with its Cancel. */
    view(object: CatalogObject, asking: boolean): React.JSX.Element | null {
      if (state === null || state.key !== catalogKey(object)) return null;
      if (state.phase === 'found' && !state.own && (!asking || (state.says === null && !state.changed))) return null;
      const cancel = <button ref={cancelButton} type="button" className="boton"
        onClick={() => { turn.current?.abort(); setState(null); opener.current?.focus(); }}>{S.app.cancelar}</button>;
      if (state.phase !== 'found') return (
        <div className="campo catalogo-en-uso">
          {state.phase === 'reading' ? <p role="status">{T.reading}</p> : <p className="catalogo-aviso" role="alert">{T.failed(state.why)}</p>}
          {!asking && <div className="acciones">{cancel}</div>}
        </div>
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
          {/* When the panel asks, it says this itself. */}
          {says !== null && qualityNumberLines({ qualityUses: 0, unreadableRecords: says.records }, locale)
            .map((line) => <p key={line} className="catalogo-aviso" role="alert">{line}</p>)}
          <div className="acciones">
            <button type="button" className="boton" onClick={() => { swallowRestOfClick(); void check(object, undefined, state); }}><span className="nombre-recortado">{S.catalogo.panel.borrarDe(object.name)}</span></button>
            {cancel}
          </div>
        </div>
      );
    },
  };
}
