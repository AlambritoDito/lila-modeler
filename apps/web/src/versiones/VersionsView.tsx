/**
 * The versions of a process (#1235, VERSIONS §§ 3 and 4): the list with its total, the versions of
 * deleted processes apart, creating one, renaming it and changing its state. Data and callbacks in, so
 * that a dialog or a page can hold it; opening, recovering, comparing and deleting are other screens.
 */
import { isExpired, processesOf, VersionError, type VersionCard, type VersionIntegrity } from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { BotonMas } from '../ProcessCard';
import { bytes, reason, versionTexts } from './comun';
import { releasedWarning, sizeOf, versionsOfProcess } from './comunVersiones';
import { CreateVersion } from './CreateVersion';
import { EditVersion } from './EditVersion';
import type { Current, VersionsHost } from './host';
import { Ventana } from './Ventana';
import './versiones.css';

const ROWS = 100;
const CARD_FILE = /^records\/process-version\/[^/]+\.json$/;

export interface VersionsViewProps {
  readonly host: VersionsHost;
  /** The slug of the process; the one on the canvas without it. */
  readonly process?: string | undefined;
  /** Set by the view: `false` while leaving would drop what is typed, and then it says so. */
  readonly closing?: { current: (() => boolean) | null } | undefined;
  /** The other screens of a version; a button without its callback is not drawn. */
  readonly onView?: ((id: string) => void) | undefined;
  readonly onRecover?: ((id: string) => void) | undefined;
  readonly onCompare?: ((id: string) => void) | undefined;
  readonly onDelete?: ((id: string) => void) | undefined;
}

type Open = { readonly kind: 'create'; readonly slug: string; readonly id: string | undefined } | { readonly kind: 'name' | 'state'; readonly id: string };

export function VersionsView({ host, process: wanted, closing, onView, onRecover, onCompare, onDelete }: VersionsViewProps): React.JSX.Element {
  const S = useStrings();
  const V = S.versiones.versionsView;
  const locale = useLocale();
  const texts = versionTexts(locale);
  const base = useId();
  const [read, setRead] = useState<Current | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [status, setStatus] = useState('');
  const [blocked, setBlocked] = useState<'typed' | 'writing' | null>(null);
  const [limits, setLimits] = useState({ own: ROWS, deleted: ROWS });
  /** By the `files` of a card, which a change of state keeps and another reading of the project does not. */
  const [integrity, setIntegrity] = useState<ReadonlyMap<VersionCard['files'], VersionIntegrity>>(new Map());
  const dirty = useRef(false);
  const writing = useRef(false);
  const clicks = useRef<(() => void) | null>(null);
  useEffect(() => () => clicks.current?.(), []);
  const view = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const said = useRef<HTMLParagraphElement>(null);
  const unsaved = useRef<HTMLParagraphElement>(null);
  /** The button that opened the form: where the focus goes back to. */
  const opener = useRef<HTMLElement | null>(null);
  const createButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let current = true;
    host.current().then(
      (now) => { if (current) { setRead(now); setFailed(null); } },
      (e: unknown) => { if (current) setFailed(reason(e, locale)); },
    );
    return () => { current = false; };
  }, [host.revision]); // eslint-disable-line react-hooks/exhaustive-deps

  // A row that went (deleted on another screen) takes the focus with it.
  useEffect(() => {
    const dialog = view.current?.closest('dialog');
    if (dialog?.open === true && !dialog.contains(window.document.activeElement)) heading.current?.focus();
  }, [read]);

  const stop = (): boolean => {
    if (!dirty.current && !writing.current) return false;
    flushSync(() => setBlocked(writing.current ? 'writing' : 'typed'));
    unsaved.current?.focus();
    return true;
  };
  if (closing !== undefined) closing.current = () => !stop();

  function show(next: Open, button: HTMLElement): void {
    if (stop()) return;
    opener.current = button;
    setStatus('');
    setOpen(next);
  }

  function leave(): void {
    dirty.current = false;
    writing.current = false;
    flushSync(() => { setBlocked(null); setOpen(null); });
  }

  function cancel(): void {
    leave();
    // The create button is drawn again once its form goes.
    ((opener.current?.isConnected === true ? opener.current : createButton.current) ?? heading.current)?.focus();
  }

  const setDirty = (value: boolean): void => { dirty.current = value; if (!value) setBlocked((why) => (why === 'typed' ? null : why)); };
  const setWriting = (value: boolean): void => { writing.current = value; if (!value) setBlocked((why) => (why === 'writing' ? null : why)); };

  /**
   * The form goes once it is done: the rest of a double click on its button would press whatever is
   * there now, or take the focus off what says the result.
   */
  function swallowRestOfClick(): void {
    clicks.current?.();
    const drop = (e: MouseEvent): void => {
      if (e.detail > 1) { e.preventDefault(); e.stopPropagation(); } else if (e.type === 'mousedown') end();
    };
    const end = (): void => { for (const type of ['mousedown', 'click'] as const) window.document.removeEventListener(type, drop, true); };
    for (const type of ['mousedown', 'click'] as const) window.document.addEventListener(type, drop, true);
    clicks.current = end;
  }

  if (read === null) return <div className="versiones-lista" ref={view}><p role="status">{failed ?? V.reading}</p></div>;

  const { document } = read;
  const processes = processesOf(document);
  const slug = wanted ?? read.onCanvas;
  const process = processes.find((p) => p.slug === slug);
  const ids = new Set(processes.flatMap((p) => p.id ?? []));
  const own = versionsOfProcess(document, process?.id);
  const deleted = (document.versions ?? []).filter((card) => !ids.has(card.process))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.id < b.id ? 1 : -1));
  const problems = (document.problems ?? []).filter((p) => CARD_FILE.test(p.file));
  const today = host.today();
  const ownWarning = releasedWarning(own, process?.name || slug, locale);
  const deletedWarnings = [...new Set(deleted.map((card) => card.process))].flatMap((id) => {
    const cards = deleted.filter((card) => card.process === id);
    return releasedWarning(cards, cards[0]!.processName || id, locale) ?? [];
  });
  const edited = open === null || open.kind === 'create' ? undefined : document.versions?.find((card) => card.id === open.id);

  function action(label: string, card: VersionCard, run: (button: HTMLElement) => void): React.JSX.Element {
    return <button type="button" className="boton" aria-label={V.actionOf(label, card.name)} onClick={(e) => run(e.currentTarget)}>{label}</button>;
  }

  function row(card: VersionCard, gone: boolean): React.JSX.Element {
    const checked = integrity.get(card.files);
    const released = card.state === 'released';
    return (
      <li key={card.id} data-version={card.id}>
        <p className="versiones-titulo">
          <strong>{texto(card.name)}</strong>
          <span className="versiones-estado" data-estado={card.state}>{texts.states[card.state]}</span>
          {host.showIds && <span className="registro-id">{card.id}</span>}
        </p>
        {gone && <p>{texto(card.processName)}{host.showIds && <span className="registro-id">{card.process}</span>}</p>}
        {isExpired(card, today) && <p className="versiones-aviso">{texts.expired(card.validUntil!)}</p>}
        <p className="versiones-nota">
          {(released || card.state === 'archived') && card.releasedOn !== undefined && <>{texts.releasedOn(card.releasedOn)} </>}
          {released && card.validUntil !== undefined && <>{texts.validUntil(card.validUntil)} </>}
          {V.created(card.createdAt.slice(0, 10))} {bytes(sizeOf(card), locale)}.
        </p>
        {card.note !== undefined && <p>{texto(card.note)}</p>}
        <p className={checked === 'changed' || checked === 'missing' ? 'versiones-aviso' : 'versiones-nota'}>
          {checked === undefined ? V.notChecked : checked === 'ok' ? V.unchanged : texts[checked]()}
        </p>
        <div className="versiones-acciones">
          {/* § 2.3: without its content a version is listed, changed and deleted, nothing else. */}
          {checked !== 'missing' && <>
            {onView !== undefined && action(V.view, card, () => onView(card.id))}
            {onCompare !== undefined && action(V.compare, card, () => onCompare(card.id))}
            {onRecover !== undefined && action(V.recover, card, () => onRecover(card.id))}
          </>}
          {action(V.rename, card, (button) => show({ kind: 'name', id: card.id }, button))}
          {action(V.state, card, (button) => show({ kind: 'state', id: card.id }, button))}
          {onDelete !== undefined && action(V.remove, card, () => onDelete(card.id))}
        </div>
      </li>
    );
  }

  const list = (cards: readonly VersionCard[], which: 'own' | 'deleted'): React.JSX.Element => <div>
    <ul className="versiones-filas">{cards.slice(0, limits[which]).map((card) => row(card, which === 'deleted'))}</ul>
    <BotonMas vistos={limits[which]} total={cards.length} paso={ROWS} texto={V.more} onMas={(n) => setLimits((l) => ({ ...l, [which]: n }))} />
  </div>;

  return (
    <div className="versiones-lista" ref={view}>
      <h3 ref={heading} tabIndex={-1}>{process === undefined ? V.title : texto(V.of(process.name || process.slug))}
        {host.showIds && process?.id !== undefined && <span className="registro-id">{process.id}</span>}</h3>
      <p className="versiones-nota">{texts.listNote()}</p>
      <p ref={said} role="status" tabIndex={-1} className="versiones-dicho">{status}</p>
      {blocked !== null && <p ref={unsaved} role="alert" tabIndex={-1} className="versiones-aviso">{blocked === 'typed' ? V.unsaved : V.writing}</p>}
      {/* The forms are not in the list: a row changes place, or goes, with the process on screen, and what is typed must stay. */}
      {open !== null && open.kind !== 'create' && (edited === undefined
        ? <p role="alert" className="versiones-error">{reason(new VersionError('no-version', open.id), locale)}</p>
        : <EditVersion
            key={`${open.kind} ${open.id}`} host={host} document={document} card={edited} kind={open.kind}
            onIntegrity={(c, value) => setIntegrity((before) => new Map(before).set(c.files, value))}
            onDirty={setDirty} onBusy={setWriting} onCancel={cancel}
            onDone={(text) => { swallowRestOfClick(); cancel(); setStatus(text); }}
          />)}
      {open?.kind === 'create'
        ? <CreateVersion key={`${open.slug} ${open.id ?? ''}`} host={host} process={open.slug} processId={open.id}
            onDirty={setDirty} onBusy={setWriting} onCancel={cancel}
            onDone={(text) => { swallowRestOfClick(); leave(); flushSync(() => setStatus(text)); said.current?.focus(); }} />
        : process !== undefined && <button ref={createButton} type="button" className="boton primario"
            onClick={(e) => show({ kind: 'create', slug: process.slug, id: process.id }, e.currentTarget)}>{V.create}</button>}
      {process !== undefined && <>
        {ownWarning !== null && <p className="versiones-aviso">{texto(ownWarning)}</p>}
        {own.length === 0 ? <p className="versiones-nota">{V.none}</p> : <>
          {list(own, 'own')}
          <p>{V.total(own.length, bytes(own.reduce((sum, card) => sum + sizeOf(card), 0), locale))}</p>
        </>}
      </>}
      {deleted.length > 0 && <section aria-labelledby={`${base}-deleted`}>
        <h3 id={`${base}-deleted`}>{V.deleted}</h3>
        {deletedWarnings.map((warning) => <p key={warning} className="versiones-aviso">{texto(warning)}</p>)}
        {list(deleted, 'deleted')}
      </section>}
      {problems.length > 0 && <section aria-labelledby={`${base}-unreadable`}>
        <h3 id={`${base}-unreadable`}>{V.unreadable}</h3>
        <ul>{problems.map((p) => <li key={p.file}>{texto(`${p.file}: ${p.message}`)}</li>)}</ul>
      </section>}
    </div>
  );
}

/** The view in the window Classic opens it in. */
export function VersionsWindow({ onClose, ...props }: Omit<VersionsViewProps, 'closing'> & { readonly onClose: () => void }): React.JSX.Element {
  const S = useStrings();
  const closing = useRef<(() => boolean) | null>(null);
  return (
    <Ventana title={S.versiones.versionsView.title} onClose={onClose} canClose={() => closing.current?.() ?? true}>
      <VersionsView {...props} closing={closing} />
    </Ventana>
  );
}
