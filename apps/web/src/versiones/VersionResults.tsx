/**
 * The results of the two sides of a comparison of versions, apart from the list (RM-09,
 * `docs/VERSIONS.md` § 7; #1241). Which saved run counts for a side is the engine's. A side without
 * one is simulated on request from its files as they are; that result is kept in `session` and is
 * never put in the project.
 */
import type { ProcessIR, RunResult, SimulationProgress } from '@lila-modeler/engine';
import { compare } from '@lila-modeler/engine';
import type { BaseTimeUnit } from '@lila-modeler/engine/format';
import { processesOf, VersionError, type ComparedSide } from '@lila-modeler/engine/project';
import { resolveExtends, type ResolvedScenario } from '@lila-modeler/engine/schema';
import { memo, useEffect, useId, useRef, useState } from 'react';
import { CompareView, nombresDeRecursos } from '../CompareView';
import { runMetaFrom } from '../compareWarnings';
import { getLocale, useLocale, useStrings, type Locale } from '../i18n';
import { texto } from '../KpiList';
import { nombreEscenario } from '../SelectorEscenario';
import { runInWorker } from '../simulationClient';
import { prepareSimulation } from '../simulationGate';
import { resultsInWorker, type LoadResults } from './compareClient';
import type { CompareShown } from './CompareVersions';
import type { SideFiles, SideResults } from './compareWithNames';
import { reason } from './comun';
import type { VersionsHost } from './host';

export interface SessionResult {
  readonly result: RunResult;
  readonly scenario: ResolvedScenario;
}

/**
 * The results simulated here, by what was simulated (the diagram and every scenario of the side, and
 * which one ran), so that an edited draft has none. The owner of the screen holds one per open project.
 */
export type SessionResults = Map<string, SessionResult>;

export interface VersionResultsProps extends Pick<CompareShown, 'comparison' | 'document'> {
  readonly host: VersionsHost;
  readonly session: SessionResults;
  readonly load?: LoadResults | undefined;
  /** Told when a simulation starts and ends, this view leaving included. */
  readonly onRunning?: ((running: boolean) => void) | undefined;
}

type Index = 0 | 1;
const SIDES = [0, 1] as const;

const keyOf = (files: SideFiles, entry: string): string => JSON.stringify([files.digest, entry]);

interface Running {
  readonly side: Index;
  readonly entry: string;
  readonly key: string;
  readonly abort: AbortController;
  readonly progress: SimulationProgress | null;
}

interface Loaded {
  /** The comparison these results were asked for. */
  readonly of: CompareShown['comparison'];
  readonly answer?: SideResults;
  readonly error?: unknown;
}

interface Column {
  readonly side: Index;
  readonly name: string;
  /** What the workbook calls it: it has room for 31 characters of a tab, so the version name goes last. */
  readonly sheet: string;
  readonly result: RunResult;
  readonly scenario: ResolvedScenario;
}

interface FiguresProps {
  readonly ir: ProcessIR;
  readonly entry: string;
  /** The name of the scenario on the screen. */
  readonly title: string;
  readonly columns: readonly Column[];
  readonly locale: Locale;
}

/** Not drawn again for each step of a simulation: its tables can have thousands of rows. */
const Figures = memo(function Figures({ ir, entry, title, columns, locale }: FiguresProps): React.JSX.Element {
  // The workbook names its tabs and columns by the scenario's name: here, by the side, and the scenario after it.
  const entries = columns.map((c) => ({ file: entry, scenario: { ...c.scenario, name: `${c.sheet} · ${title}` }, result: c.result }));
  return (
    <CompareView
      ir={ir}
      comparison={compare(columns.map((c) => c.result), { locale })}
      scenarioNames={columns.map((c) => c.name)}
      baseTimeUnit={columns[0]!.scenario.run.baseTimeUnit as BaseTimeUnit}
      runs={columns.map((c) => runMetaFrom(c.name, c.scenario, c.result))}
      seriesSlots={columns.map((c) => c.side)}
      noBase={columns[0]!.side !== 0}
      workbookName={`${title} - ${columns.map((c) => c.name).join(' vs ')}`}
      resourceNames={nombresDeRecursos(entries)}
      // The workbook of the view is of a comparison: it needs both sides.
      {...(entries.length < 2 ? {} : { entries })}
    />
  );
}, (a, b) => a.ir === b.ir && a.locale === b.locale && a.title === b.title && a.columns.length === b.columns.length &&
  a.columns.every((c, i) => c.result === b.columns[i]!.result && c.name === b.columns[i]!.name));

export function VersionResults({ comparison, document: project, host, session, load = resultsInWorker, onRunning }: VersionResultsProps): React.JSX.Element {
  const S = useStrings();
  const T = S.versiones.results;
  const C = S.versiones.compare;
  const locale = useLocale();
  const id = useId();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [running, setRunning] = useState<Running | null>(null);
  /** Refusals of a simulation, by the key of what was refused. */
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(new Map());
  /** A simulation was stopped because what it was asked for is no longer what is shown. */
  const [stopped, setStopped] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  /** The button or section that gets the focus back once the progress is gone. */
  const [focus, setFocus] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const latest = useRef({ host, load, document: project });
  latest.current = { host, load, document: project };

  const sides = [comparison.before, comparison.after] as const;
  const [before, after] = sides.map((side: ComparedSide) => ('draft' in side ? null : side.version));

  useEffect(() => {
    const abort = new AbortController();
    const { host: now, load: ask, document: from } = latest.current;
    ask(from, now.read, before!, after!, abort.signal).then(
      (answer) => { if (!abort.signal.aborted) setLoaded({ of: comparison, answer }); },
      (error: unknown) => { if (!abort.signal.aborted) setLoaded({ of: comparison, error }); },
    );
    return () => abort.abort();
  }, [comparison, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // The screen closed, or other sides chosen.
  useEffect(() => () => { inFlight.current?.abort(); onRunning?.(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const answer = loaded?.answer;
  const stale = loaded?.of !== comparison;

  function cancel(): void {
    if (running === null) return;
    running.abort.abort();
    inFlight.current = null;
    onRunning?.(false);
    setFocus(`${running.side} ${running.entry}`);
    setRunning(null);
  }

  // New results, or none, under a running simulation: it goes on only while its own place, with its
  // Cancel, is still there and is of the same files.
  useEffect(() => {
    if (running === null || loaded === null) return;
    const row = loaded.answer?.results.find((r) => r.scenario === running.entry);
    const files = loaded.answer?.files?.[running.side];
    if (row !== undefined && files !== undefined && keyOf(files, running.entry) === running.key && (running.side === 0 ? row.before : row.after) === null) return;
    cancel();
    setStopped(true);
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (focus === null) return;
    const find = (name: string): HTMLElement | undefined =>
      [...(root.current?.querySelectorAll<HTMLElement>(`[${name}]`) ?? [])].find((e) => e.getAttribute(name) === focus);
    const active = globalThis.document.activeElement;
    if (active === null || active === globalThis.document.body || active.tagName === 'DIALOG') (find('data-simulate') ?? find('data-side'))?.focus();
    setFocus(null);
  }, [focus]);

  async function simulate(side: Index, entry: string, files: SideFiles): Promise<void> {
    if (inFlight.current !== null) return;
    const abort = new AbortController();
    inFlight.current = abort;
    const key = keyOf(files, entry);
    setRunning({ side, entry, key, abort, progress: null });
    setStopped(false);
    onRunning?.(true);
    setRefused((all) => new Map([...all].filter(([other]) => other !== key)));
    try {
      const language = getLocale();
      let model: unknown;
      try {
        model = resolveExtends(entry, (path) => files.scenarios[path]!)['model'];
      } catch {
        // `prepareSimulation` says why, in the language of the screen.
      }
      // The diagram is the one beside the scenario, whatever the scenario calls it.
      const { ir, scenario, warnings } = await prepareSimulation(files.model, entry, files.scenarios, typeof model === 'string' ? model : 'model.bpmn', { locale: language });
      if (abort.signal.aborted) return;
      const { result } = await runInWorker(ir, scenario, {
        locale: language, logSampleLimit: 0, signal: abort.signal,
        onProgress: (progress) => { if (!abort.signal.aborted) setRunning({ side, entry, key, abort, progress }); },
      });
      if (abort.signal.aborted) return;
      session.set(key, { scenario, result: { ...result, warnings: [...new Set([...warnings, ...result.warnings])] } });
    } catch (error) {
      if (abort.signal.aborted) return;
      setRefused((all) => new Map(all).set(key, error instanceof Error ? error.message : String(error)));
    }
    inFlight.current = null;
    onRunning?.(false);
    setFocus(`${side} ${entry}`);
    setRunning(null);
  }

  const versionName = (side: Index): string => {
    const of = sides[side];
    return 'draft' in of ? C.draft : of.name;
  };
  const sideName = (side: Index): string => `${side === 0 ? C.before : C.after} (${versionName(side)})`;
  const runs = new Map(processesOf(project).find((p) => p.id === comparison.process)?.runs.map((run) => [run.id, run]));

  function scenarioPart(entry: string, saved: readonly [string | null, string | null], files: readonly [SideFiles, SideFiles], at: number): React.JSX.Element {
    const names = files[1].scenarios;
    const declared = Object.hasOwn(names, entry) ? nombreEscenario(entry, names) : entry;
    const title = declared === entry ? entry.replace(/\.scenario\.json$/, '') : declared;
    const columns = SIDES.map((side) => {
      const run = saved[side] === null ? undefined : runs.get(saved[side]);
      if (run !== undefined) {
        return { side, saved: true, result: run.result, scenario: run.inputs.scenario as unknown as ResolvedScenario, key: '' };
      }
      const key = keyOf(files[side], entry);
      const kept = session.get(key);
      return { side, saved: false, result: kept?.result, scenario: kept?.scenario, key };
    });
    const shown = columns.flatMap(({ side, saved: stored, result, scenario }) =>
      result === undefined ? [] : [{
        side, result, scenario: scenario!,
        name: stored ? sideName(side) : T.notSaved(sideName(side)),
        sheet: stored ? sideName(side) : T.sheetNotSaved(side === 0 ? C.before : C.after, versionName(side)),
      }]);
    return (
      <section key={entry} className="versiones-escenario" aria-labelledby={`${id}-${at}`}>
        <h4 id={`${id}-${at}`}>{texto(title)}</h4>
        <div className="versiones-corridas">
          {columns.map(({ side, saved: stored, result, key }) => {
            const label = `${id}-${at}-${side}`;
            const mine = running !== null && running.side === side && running.entry === entry ? running : null;
            const version = !('draft' in sides[side]);
            return (
              <div key={side} role="group" aria-labelledby={label} data-side={`${side} ${entry}`} tabIndex={-1}>
                <p id={label}><strong>{texto(sideName(side))}</strong></p>
                {result !== undefined ? <p>{stored ? T.saved : T.session}</p> : (
                  <>
                    <p>{T.none}</p>
                    {version && <p className="versiones-nota">{T.why}</p>}
                    {refused.has(key) && (
                      <div role="alert" className="versiones-aviso">
                        <p>{T.notRun}</p>
                        {refused.get(key) !== '' && <p className="versiones-valor">{refused.get(key)}</p>}
                      </div>
                    )}
                    {mine === null ? (
                      <button
                        type="button" className="boton" data-simulate={`${side} ${entry}`} aria-describedby={label}
                        disabled={running !== null || stale} onClick={() => void simulate(side, entry, files[side])}
                      >
                        {T.simulate}
                      </button>
                    ) : (
                      <div className="versiones-corriendo">
                        <div className="progreso">
                          <div className="progreso-cifras">
                            <span>{mine.progress === null ? S.app.preparando : S.app.replicacion(mine.progress.replication + 1, mine.progress.totalReplications)}</span>
                            {mine.progress !== null && <span className="por-ciento">{S.app.porCiento(Math.round(mine.progress.fraction * 100))}</span>}
                          </div>
                          <div className="progreso-pista"><div style={{ width: `${Math.round((mine.progress?.fraction ?? 0) * 100)}%` }} /></div>
                        </div>
                        {/* The button pressed is gone: the focus goes on to the one in its place. */}
                        <button type="button" className="boton cancelar" autoFocus aria-describedby={label} onClick={cancel}>{S.app.cancelar}</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
        {shown.length > 0 && answer!.ir !== undefined && (
          // Other columns: what was hidden was hidden of the ones before.
          <Figures key={shown.map((c) => c.side).join()} ir={answer!.ir} entry={entry} title={title} columns={shown} locale={locale} />
        )}
      </section>
    );
  }

  return (
    <section className="versiones-resultados" ref={root} aria-labelledby={id} aria-busy={stale}>
      <h3 id={id}>{T.title}</h3>
      {loaded === null && <p role="status">{T.loading}</p>}
      {stopped && <p role="status" className="versiones-aviso">{T.stopped}</p>}
      {loaded?.error !== undefined && (
        <div role="alert">
          <p>
            {loaded.error instanceof VersionError ? reason(loaded.error, locale) : `${T.failed} ${reason(loaded.error, locale)}`}
          </p>
          <button type="button" className="boton" onClick={() => { setLoaded(null); setAttempt((n) => n + 1); }}>{T.retry}</button>
        </div>
      )}
      {answer !== undefined && (answer.results.length === 0 || answer.files === undefined
        ? <p>{T.noScenario}</p>
        : answer.results.map((row, at) => scenarioPart(row.scenario, [row.before, row.after], answer.files!, at)))}
    </section>
  );
}
