/**
 * Two versions of a process, or a version and its working draft, as a list (RM-09, `docs/VERSIONS.md`
 * §§ 6.1, 6.7; #1239). Every difference is the engine's: the view orders nothing and compares
 * nothing, it adds words. The diagram (#1240) comes in by `diagram`; the results are
 * `VersionResults` (#1241), unless `results` gives something else.
 */
import { messages } from '@lila-modeler/engine/messages';
import {
  expectedTypeOf, processesOf, VersionError, versionsOf,
  type ComparedSide, type ProjectDocument, type ScenarioChange, type VersionCard, type VersionComparison,
} from '@lila-modeler/engine/project';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useLocale, useStrings } from '../i18n';
import { texto } from '../KpiList';
import { BotonMas } from '../ProcessCard';
import { nombreEscenario } from '../SelectorEscenario';
import { compareInWorker, type Compare, type LoadResults } from './compareClient';
import { CompareDiagram } from './CompareDiagram';
import type { Comparison, SideNames } from './compareWithNames';
import { reason, versionTexts } from './comun';
import type { VersionsHost } from './host';
import { drawnSets, sidesShowing, type CompareSide, type Seen } from './marcasDeVersion';
import { Ventana } from './Ventana';
import { VersionResults, type SessionResults } from './VersionResults';
import './versiones.css';

/** What the diagram and the results of the screen are given. */
export interface CompareShown {
  readonly comparison: VersionComparison;
  /** The document that was compared. */
  readonly document: ProjectDocument;
  /** The id of the chosen item, or `null`. */
  readonly selected: string | null;
  /** `canvas`: chosen there, where the focus stays. */
  readonly select: (id: string | null, from?: 'diagram' | 'canvas') => void;
  readonly names?: Comparison['names'];
  /** `selected` as it was chosen: a new object each time, also for the same item. */
  readonly choice?: Choice | null;
  /** What the diagram has drawn, as told by `onDrawn`. */
  readonly seen?: Seen;
  readonly onDrawn?: (side: CompareSide, ids: ReadonlySet<string> | null) => void;
}

export interface Choice {
  readonly id: string;
  /** Not `list`: by `select`, and the list opens its row; with `diagram` the row takes the focus too. */
  readonly from: 'list' | 'diagram' | 'canvas';
  /** The focus goes to it on the diagram. */
  readonly go?: boolean;
  /** Set by whoever has answered it, so that it is done once. */
  placed?: boolean;
  revealed?: boolean;
}

export interface CompareVersionsProps {
  readonly host: VersionsHost;
  /** The sides to start with: a version id, or `null` for the working draft. The older one is shown as *before*. */
  readonly before: string | null;
  readonly after: string | null;
  readonly compare?: Compare | undefined;
  /** In place of `CompareDiagram`. */
  readonly diagram?: ((shown: CompareShown) => ReactNode) | undefined;
  readonly results?: ((shown: CompareShown) => ReactNode) | undefined;
  /** Where *Simulate this version* keeps its results; the mounter holds it for as long as the project is open. */
  readonly session?: SessionResults | undefined;
  readonly loadResults?: LoadResults | undefined;
}

type Pair = readonly [before: string | null, after: string | null];
type Readable = Extract<VersionComparison, { items: unknown }>;
type Item = Readable['items'][number];
type Difference = Item['fields'][number];

const ROWS = 100;
/** Characters of one value before *Show all*. */
const CUT = 500;
/** The value of the draft in a selector: no version id is empty. */
const DRAFT = '';

/** The process of the sides: that of the first version among them, or else the one on the canvas. */
function processOf(document: ProjectDocument, pair: Pair, onCanvas: string): string | undefined {
  const card = document.versions?.find((c) => c.id === pair[0] || c.id === pair[1]);
  return card?.process ?? processesOf(document).find((p) => p.slug === onCanvas)?.id;
}

/** § 6.1: *before* is the older by `createdAt` and the working draft is *after*. */
function initialPair(document: ProjectDocument, before: string | null, after: string | null, onCanvas: string): Pair {
  // Asked from the draft with nothing chosen: against the newest version of the process on the canvas.
  if (before === null && after === null) {
    const process = processOf(document, [null, null], onCanvas);
    return [process === undefined ? null : (versionsOf(document, process)[0]?.id ?? null), null];
  }
  if (before === null || after === null) {
    const chosen = (before ?? after)!;
    const process = processOf(document, [chosen, null], onCanvas);
    // A deleted process has no draft: another of its versions, or none to compare with.
    if (process !== undefined && !processesOf(document).some((p) => p.id === process)) {
      return initialPair(document, chosen, versionsOf(document, process).find((c) => c.id !== chosen)?.id ?? chosen, onCanvas);
    }
    return [chosen, null];
  }
  // Newest first.
  const order = versionsOf(document).map((c) => c.id);
  return order.indexOf(before) < order.indexOf(after) ? [after, before] : [before, after];
}

export function CompareVersionsWindow({ onClose, ...props }: CompareVersionsProps & { readonly onClose: () => void }): React.JSX.Element {
  const T = useStrings().versiones.compare;
  return (
    <Ventana title={T.title} size="ancha" onClose={onClose}>
      <CompareVersions {...props} />
    </Ventana>
  );
}

export function CompareVersions(props: CompareVersionsProps): React.JSX.Element {
  // Without a store of the mounter the results last as long as the screen.
  const [own] = useState<SessionResults>(() => new Map());
  // Other sides asked for by the mounter start the screen again.
  return <Screen key={JSON.stringify([props.before, props.after])} {...props} session={props.session ?? own} />;
}

interface Outcome {
  readonly pair: Pair;
  /** Absent: the project itself could not be read. */
  readonly document?: ProjectDocument;
  readonly onCanvas: string;
  readonly answer?: Comparison;
  readonly error?: unknown;
  /** The results went, and with them a simulation that was running. */
  readonly stopped?: boolean;
}

function Screen({ host, before, after, compare = compareInWorker, diagram, results, session, loadResults }: CompareVersionsProps & { readonly session: SessionResults }): React.JSX.Element {
  const simulating = useRef(false);
  const ofResults = results ?? ((shown: CompareShown) => (
    <VersionResults {...shown} host={host} session={session} load={loadResults} onRunning={(running) => { simulating.current = running; }} />
  ));
  const S = useStrings();
  const { versiones } = S;
  const T = versiones.compare;
  const locale = useLocale();
  const base = useId();
  const [pair, setPair] = useState<Pair | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** The project of a comparison that has not answered yet: its versions have their names from the start. */
  const [asked, setAsked] = useState<Pick<Outcome, 'document' | 'onCanvas'> | null>(null);
  const [busy, setBusy] = useState(true);
  /** Asked again by *Try again*. */
  const [attempt, setAttempt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const swap = useRef<HTMLButtonElement>(null);
  const hadFocus = useRef(false);
  // A mounter may make a new host or function on each render; only the revision and the sides compare again.
  const latest = useRef({ host, compare });
  latest.current = { host, compare };

  useEffect(() => {
    let live = true;
    const abort = new AbortController();
    setBusy(true);
    void (async () => {
      const { document: project, onCanvas } = await latest.current.host.current();
      if (!live) return;
      setAsked({ document: project, onCanvas });
      const sides = pair ?? initialPair(project, before, after, onCanvas);
      if (pair === null) {
        setPair(sides);
        return;
      }
      const shown = { pair, document: project, onCanvas };
      let next: Outcome = shown;
      if (pair[0] !== pair[1]) {
        try {
          next = { ...shown, answer: await latest.current.compare(project, latest.current.host.read, pair[0], pair[1], abort.signal) };
        } catch (error) {
          next = { ...shown, error };
        }
      }
      if (!live) return;
      const comparison = next.answer?.comparison;
      // Without a readable comparison there are no results, and no Cancel.
      if (simulating.current && (comparison === undefined || 'unreadable' in comparison)) next = { ...next, stopped: true };
      hadFocus.current = root.current?.contains(globalThis.document.activeElement) === true;
      setOutcome(next);
      setBusy(false);
    })().catch((error: unknown) => {
      if (!live) return;
      setOutcome({ pair: pair ?? [before, after], onCanvas: '', error });
      setBusy(false);
    });
    return () => {
      live = false;
      abort.abort();
    };
  }, [pair, host.revision, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // A row that had the focus may be gone after the project changed.
  useEffect(() => {
    if (hadFocus.current && globalThis.document.activeElement === globalThis.document.body) swap.current?.focus();
    hadFocus.current = false;
  }, [outcome]);

  const known = outcome?.document === undefined ? asked : outcome;
  const project = known?.document;
  const process = project === undefined || pair === null ? undefined : processOf(project, pair, known!.onCanvas);
  const cards = project === undefined || process === undefined ? [] : versionsOf(project, process);
  const hasDraft = project !== undefined && processesOf(project).some((p) => p.id === process);
  const current = outcome !== null && (outcome.pair === pair || pair === null) ? outcome : null;

  const label = (card: VersionCard): string =>
    `${card.name} · ${versionTexts(locale).states[card.state]} · ${card.createdAt.slice(0, 10)}${host.showIds ? ` · ${card.id}` : ''}`;

  /** A chosen version that is not among those of the process: of another one, or deleted. */
  function outside(id: string): string {
    const card = project?.versions?.find((c) => c.id === id);
    if (card !== undefined) return label(card);
    return host.showIds ? `${T.deleted} · ${id}` : T.deleted;
  }

  function selector(side: 0 | 1): ReactNode {
    const value = pair?.[side] ?? null;
    const id = `${base}-${side}`;
    return (
      <div className="versiones-lado">
        <label htmlFor={id}>{side === 0 ? T.before : T.after}</label>
        <select
          id={id} value={value ?? DRAFT}
          onChange={(e) => {
            const chosen = e.target.value === DRAFT ? null : e.target.value;
            setPair(side === 0 ? [chosen, pair![1]] : [pair![0], chosen]);
          }}
        >
          {(hasDraft || value === null) && <option value={DRAFT}>{pair === null ? '…' : T.draft}</option>}
          {cards.map((c) => <option key={c.id} value={c.id}>{label(c)}</option>)}
          {/* A version that is no longer in the project stays chosen: the refusal below is about it. */}
          {value !== null && !cards.some((c) => c.id === value) && <option value={value}>{outside(value)}</option>}
        </select>
      </div>
    );
  }

  return (
    <div className="versiones-compare" ref={root} tabIndex={-1}>
      <div className="versiones-lados">
        {selector(0)}
        <button
          type="button" className="boton" ref={swap} disabled={pair === null}
          onClick={() => setPair([pair![1], pair![0]])}
        >
          {T.swap}
        </button>
        {selector(1)}
      </div>
      <p role="status" className="versiones-dicho">{busy ? T.comparing : summary(current, T)}</p>
      {pair !== null && pair[0] === pair[1] && <p>{project !== undefined && cards.length === (pair[0] === null ? 0 : 1) && !(pair[0] !== null && hasDraft) ? T.noVersions : T.sameSide}</p>}
      {current?.error !== undefined && (current.error instanceof VersionError ? <p role="alert">{reason(current.error, locale)}</p> : (
        <div role="alert">
          <p>{T.failed}{reason(current.error, locale) !== '' && ` ${reason(current.error, locale)}`}</p>
          <button
            type="button" className="boton"
            onClick={() => {
              // The button leaves with the alert.
              (pair === null ? root : swap).current?.focus();
              setOutcome(null);
              setAttempt((n) => n + 1);
            }}
          >
            {T.retry}
          </button>
        </div>
      ))}
      {current?.stopped === true && <p role="status" className="versiones-aviso">{versiones.results.stopped}</p>}
      {current?.answer !== undefined && (
        <Compared
          key={JSON.stringify(current.pair)} answer={current.answer} document={current.document!}
          showIds={host.showIds} stale={busy} results={ofResults}
          diagram={diagram ?? ((shown) => <CompareDiagram {...shown} read={host.read} theme={host.theme} />)}
        />
      )}
    </div>
  );
}

/** The one line that says what the comparison found, also read out by a screen reader. */
function summary(outcome: Outcome | null, T: ReturnType<typeof useStrings>['versiones']['compare']): string {
  const c = outcome?.answer?.comparison;
  if (c === undefined || 'unreadable' in c) return '';
  const { added, removed, changed, visual } = c.totals;
  if (added + removed + changed === 0 && c.file.length === 0) {
    if (visual > 0) return c.scenarios.length === 0 ? T.onlyVisual : T.totals(added, removed, changed, visual);
    if (c.scenarios.length === 0) return T.none;
    return c.scenarios.some((s) => s.change !== 'unreadable') ? T.onlyScenarios : T.unreadableOnly;
  }
  return T.totals(added, removed, changed, visual);
}

/** One value of the file, cut until asked for whole. */
function Long({ text }: { text: string }): React.JSX.Element {
  const T = useStrings().versiones.compare;
  const [all, setAll] = useState(false);
  const cut = !all && text.length > CUT;
  return (
    <>
      <span className="versiones-valor">{cut ? `${text.slice(0, CUT)}…` : text}</span>
      {cut && <> <button type="button" className="boton" onClick={() => setAll(true)}>{T.showAll}</button></>}
    </>
  );
}

/** Rows 100 at a time, with the total. */
function Rows<R>({ rows, of, reveal = -1 }: { rows: readonly R[]; of: (row: R) => ReactNode; reveal?: number }): React.JSX.Element {
  const T = useStrings().versiones.compare;
  const [limit, setLimit] = useState(ROWS);
  useEffect(() => { setLimit((now) => Math.max(now, Math.ceil((reveal + 1) / ROWS) * ROWS)); }, [reveal]);
  return (
    <>
      <ul>{rows.slice(0, limit).map(of)}</ul>
      <BotonMas vistos={limit} total={rows.length} paso={ROWS} texto={T.more} onMas={setLimit} />
    </>
  );
}

/** A group with its count; its rows are drawn while it is open. */
function Group({ title, count, closed = false, reveal, children }: { title: string; count: number; closed?: boolean; reveal?: Choice | undefined; children: ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(!closed);
  useEffect(() => { if (reveal !== undefined) setOpen(true); }, [reveal]);
  return (
    <section className="versiones-grupo">
      <h3><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{title} ({count})</button></h3>
      {open && children}
    </section>
  );
}

interface ComparedProps {
  readonly answer: Comparison;
  readonly document: ProjectDocument;
  readonly showIds: boolean;
  /** The project or the sides changed and the next answer is not here yet. */
  readonly stale: boolean;
  readonly diagram: CompareVersionsProps['diagram'];
  readonly results: CompareVersionsProps['results'];
}

function Compared({ answer: { comparison, names }, document: project, showIds, stale, diagram, results }: ComparedProps): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.compare;
  const locale = useLocale();
  const V = versionTexts(locale);
  const [choice, setChoice] = useState<Choice | null>(null);
  const selected = choice?.id ?? null;
  const select = (id: string | null, from: 'diagram' | 'canvas' = 'diagram'): void => setChoice(id === null ? null : { id, from });
  // Of one document: another one is drawn again.
  const [told, setTold] = useState<{ readonly document: ProjectDocument; readonly seen: Seen }>({ document: project, seen: {} });
  const seen = told.document === project ? told.seen : {};
  const onDrawn = (side: CompareSide, ids: ReadonlySet<string> | null): void =>
    setTold((held) => ({ document: project, seen: { ...(held.document === project ? held.seen : {}), [side]: ids } }));
  const drawn = names === undefined ? undefined : drawnSets(names, seen);
  const shown: CompareShown = { comparison, document: project, selected, select, names, choice, seen, onDrawn };
  const sideName = (side: 'before' | 'after'): string => {
    const of: ComparedSide = comparison[side];
    return `${side === 'before' ? T.before : T.after} (${'draft' in of ? T.draft : of.name})`;
  };
  const changed = (['before', 'after'] as const).filter((side) => {
    const of = comparison[side];
    return !('draft' in of) && of.integrity === 'changed';
  });
  const notices = changed.map((side) => <p key={side} className="versiones-aviso">{sideName(side)}: {V.changed()}</p>);

  if ('unreadable' in comparison) {
    const C = messages(locale).cli;
    const why = {
      'content-missing': C.unreadableContentMissing, 'not-xml': C.unreadableNotXml,
      'no-definitions': C.unreadableNoDefinitions, 'too-deep': C.unreadableTooDeep,
    };
    return (
      <div aria-busy={stale}>
        {notices}
        {comparison.unreadable.map((u) => <p key={u.side} role="alert">{sideName(u.side)}: {why[u.reason]()}</p>)}
        {diagram?.(shown)}
      </div>
    );
  }

  const catalog = new Map((project.catalog ?? []).map((o) => [`${o.type} ${o.id}`, o.name]));
  const typeName = (type: string): string =>
    Object.hasOwn(S.propiedades.tipos, type) ? S.propiedades.tipos[type]! : type.replace(/^bpmn:/, '');
  /** The names of the side a value is from, and then those of the other. */
  const sides = (side: 'before' | 'after'): readonly SideNames[] =>
    side === 'before' ? [names!.before, names!.after] : [names!.after, names!.before];
  /** An element by its name, or else by its type and id: nothing else tells it apart. */
  const elementName = (id: string, side: 'before' | 'after'): string => {
    const found = sides(side).flatMap((of) => of.elements.get(id) ?? []);
    const name = found.find((label) => label.name !== '')?.name;
    if (name !== undefined) return showIds ? `${name} (${id})` : name;
    return found[0] === undefined ? id : `${typeName(found[0].type)} ${id}`;
  };
  /** `"<relation> <id>"` (§ 6.3) with today's name of the object. */
  const reference = (value: string): string => {
    const at = value.indexOf(' ');
    const relation = value.slice(0, at);
    const id = value.slice(at + 1);
    const colon = relation.indexOf(':');
    const kind = colon < 0 ? relation : relation.slice(0, colon);
    const type = expectedTypeOf({ kind, type: relation.slice(colon + 1) } as Parameters<typeof expectedTypeOf>[0]);
    const name = type === undefined ? undefined : catalog.get(`${type} ${id}`);
    const labels = S.catalogo.panel.relaciones;
    const words = Object.hasOwn(labels, relation) ? labels[relation as keyof typeof labels].replace(/ \([RACI]\)$/, '') : relation;
    return `${words}: ${name === undefined ? id : showIds ? `${name} (${id})` : name}`;
  };

  /** A value of § 6.3 as text; `undefined`: the side has no such entry. */
  function valueText(difference: Difference, side: 'before' | 'after'): string {
    const value = difference[side];
    if (value === undefined) return T.nothing;
    const { field } = difference;
    if (typeof value === 'string') {
      if (field === 'type') return typeName(value);
      if (field === 'parent' || field === 'source' || field === 'target') return elementName(value, side);
      return value;
    }
    if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
      if (field === 'references') return value.map(reference).join('\n');
      if (field === 'lane' || field === 'order') return value.map((id) => elementName(id, side)).join('\n');
      return value.join('\n\n');
    }
    return JSON.stringify(value, null, 2);
  }

  function fieldName(d: Difference): string {
    const name = T.fields[d.field as keyof typeof T.fields] ?? d.field;
    if (d.path === undefined) return name;
    if (d.field === 'order') return `${name}: ${T.orders[d.path as keyof typeof T.orders] ?? d.path}`;
    if (d.field !== 'attributes') return `${name}: ${d.path}`;
    const attribute = sides(d.after === undefined ? 'before' : 'after').map((of) => of.attributes.get(d.path!)).find((n) => n !== undefined && n !== '');
    if (attribute === undefined) return `${name}: ${d.path}`;
    return showIds ? `${name}: ${attribute} (${d.path})` : `${name}: ${attribute}`;
  }

  const fields = (list: readonly Difference[]): ReactNode => (
    <dl className="versiones-campos">
      {list.map((d) => (
        <div key={`${d.field} ${d.path ?? ''}`}>
          <dt>{fieldName(d)}</dt>
          <dd><span className="versiones-cual">{T.before}</span> <Long text={valueText(d, 'before')} /></dd>
          <dd><span className="versiones-cual">{T.after}</span> <Long text={valueText(d, 'after')} /></dd>
        </div>
      ))}
    </dl>
  );

  /** The segments of a JSON pointer in words, or the pointer where one of them has no label. */
  function pathText(pointer: string, entry: string): string {
    const [section, ...rest] = pointer.slice(1).split('/').map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));
    if (!Object.hasOwn(T.sections, section!)) return pointer;
    const words = [T.sections[section as keyof typeof T.sections] as string];
    // Under these sections the next segment is the id of an element, a resource or a calendar.
    if (section !== 'run' && rest.length > 0) {
      const id = rest.shift()!;
      if (section === 'elements') words.push(elementName(id, 'after'));
      else if (section === 'resources') {
        const name = sides('after').map((of) => of.resources.get(`${entry} ${id}`) ?? of.resources.get(id)).find((n) => n !== undefined);
        words.push(name === undefined ? id : showIds ? `${name} (${id})` : name);
      } else words.push(id);
    }
    for (const key of rest) {
      if (!Object.hasOwn(S.escenario.campos, key)) return pointer;
      words.push(S.escenario.campos[key]!);
    }
    const text = words.join(' › ');
    return showIds ? `${text} (${pointer})` : text;
  }

  const working = processesOf(project).find((p) => p.id === comparison.process)?.scenarios ?? {};
  const scenarioName = (entry: string): string => {
    const name = Object.hasOwn(working, entry) ? nombreEscenario(entry, working) : entry;
    return name === entry ? entry.replace(/\.scenario\.json$/, '') : name;
  };
  const scenarioRow = (s: ScenarioChange): ReactNode => (
    <li key={s.name}>
      <p><strong>{texto(scenarioName(s.name))}</strong>{': '}
        {s.change === 'unreadable' ? T.unreadableScenario(s.sides!.map(sideName).join(', ')) : T.changes[s.change]}</p>
      {s.paths !== undefined && <Rows rows={s.paths} of={(path) => <li key={path}><Long text={pathText(path, s.name)} /></li>} />}
    </li>
  );

  /** Chosen on the diagram: its group and row open, and it is scrolled to. */
  const revealed = choice === null || choice.from === 'list' ? undefined : choice;

  const groups = (['added', 'removed', 'changed', 'visual'] as const)
    .map((change) => ({ change, items: comparison.items.filter((item) => item.change === change) }))
    .filter((group) => group.items.length > 0);

  return (
    <div aria-busy={stale}>
      {notices}
      {comparison.incomplete?.map((i) => (
        <div key={i.side} className="versiones-aviso">
          <p>{T.incomplete(sideName(i.side))}</p>
          <Rows rows={i.lost.map((message, at) => [at, message] as const)} of={([at, message]) => <li key={at}><Long text={message} /></li>} />
        </div>
      ))}
      <p className="versiones-nota">{V.namesToday()}</p>
      <div className="versiones-partes">
        <div className="versiones-diferencias">
          {comparison.file.length > 0 && <Group title={T.file} count={comparison.file.length}>{fields(comparison.file)}</Group>}
          {groups.map(({ change, items }) => (
            <Group
              key={change} title={T.changes[change]} count={items.length} closed={change === 'visual'}
              reveal={revealed !== undefined && items.some((i) => i.id === revealed.id) ? revealed : undefined}
            >
              <Rows
                rows={items} reveal={revealed === undefined ? -1 : items.findIndex((i) => i.id === revealed.id)}
                of={(item) => (
                  <Row
                    key={item.id} item={item} type={typeName(item.type)} showIds={showIds}
                    selected={selected === item.id} onSelect={() => setChoice({ id: item.id, from: 'list' })}
                    reveal={revealed?.id === item.id ? revealed : undefined}
                    offDiagram={drawn !== undefined && sidesShowing(item, drawn).length === 0}
                    canGo={drawn !== undefined && sidesShowing(item, drawn).some((side) => seen[side] !== null)}
                    onGo={() => setChoice({ id: item.id, from: 'list', go: true })}
                  >
                    {item.fields.length === 0 && item.visual.length === 0 ? null : () => (
                      <>
                        {item.fields.length > 0 && fields(item.fields)}
                        {item.visual.length > 0 && (
                          <p>{T.changes.visual}: {item.visual.map((a) => T.aspects[a as keyof typeof T.aspects] ?? a).join(', ')}</p>
                        )}
                      </>
                    )}
                  </Row>
                )}
              />
            </Group>
          ))}
          {comparison.scenarios.length > 0 && (
            <Group title={T.scenarios} count={comparison.scenarios.length}>
              <Rows rows={comparison.scenarios} of={scenarioRow} />
            </Group>
          )}
        </div>
        {diagram?.(shown)}
      </div>
      {results?.(shown)}
    </div>
  );
}

interface RowProps {
  readonly item: Item;
  readonly type: string;
  readonly showIds: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly reveal: Choice | undefined;
  readonly offDiagram: boolean;
  /** Some side that shows it can be drawn. */
  readonly canGo: boolean;
  readonly onGo: () => void;
  /** What opening the row shows; `null`: the row says it all. */
  readonly children: (() => ReactNode) | null;
}

function Row({ item, type, showIds, selected, onSelect, reveal, offDiagram, canGo, onGo, children }: RowProps): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.compare;
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const off = useId();
  useEffect(() => {
    if (reveal === undefined || reveal.revealed === true) return;
    reveal.revealed = true;
    setOpen(true);
    button.current!.scrollIntoView?.({ block: 'nearest' });
    if (reveal.from === 'diagram') button.current!.focus({ preventScroll: true });
  }, [reveal]);
  const name = item.name ?? item.id;
  return (
    <li>
      <button
        ref={button} type="button" className="versiones-fila" aria-expanded={children === null ? undefined : open}
        aria-current={selected ? 'true' : undefined}
        aria-describedby={offDiagram ? off : undefined}
        onClick={() => { setOpen(!open); onSelect(); }}
      >
        <span className="versiones-cambio">{T.changes[item.change]}</span>
        <span>{type}</span>
        <strong>{texto(name.length > CUT ? `${name.slice(0, CUT)}…` : name)}</strong>
        {showIds && item.name !== undefined && <code>{texto(item.id)}</code>}
      </button>
      {offDiagram && <p id={off} className="versiones-nota versiones-fuera">{S.versiones.diagram.off}</p>}
      {selected && canGo && <button type="button" className="boton versiones-ir" onClick={onGo}>{S.versiones.diagram.go}</button>}
      {open && children !== null && children()}
    </li>
  );
}
