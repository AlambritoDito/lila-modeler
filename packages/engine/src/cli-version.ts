/**
 * `lila process version list|show|create|set|delete|recover|compare` (RM-09 § 11): arguments and text over
 * `project-fs/versions.ts`, whose answer `--json` prints as it is. Refusals are thrown.
 */
import { parseArgs } from 'node:util';
import type { Difference } from './bpmn/compare-models.js';
import { unreadableText } from './bpmn/model-items.js';
import { agentToolMessages, messages, type Locale } from './messages/index.js';
import {
  lilaVersionCompare,
  lilaVersionCreate,
  lilaVersionDelete,
  lilaVersionList,
  lilaVersionRecover,
  lilaVersionSet,
  lilaVersionShow,
  printableVersionText as printable,
  type LilaVersion,
} from './project-fs/index.js';
import { deleteQualityLines } from './project-fs/quality.js';
import type { VersionComparison } from './project/version-compare.js';
import { printJson } from './cli-shared.js';

const flag = { type: 'boolean' } as const;
const value = { type: 'string' } as const;

/** The options of each verb besides `--json`, and whether it takes an id (`compare` takes its two sides). */
const VERBS = {
  list: { id: false, options: { process: value, today: value, check: flag } },
  show: { id: true, options: { today: value } },
  create: { id: false, options: { name: value, process: value, note: value, 'dry-run': flag } },
  set: {
    id: true,
    options: {
      name: value,
      note: value,
      state: value,
      'released-on': value,
      'valid-until': value,
      'clear-valid-until': flag,
      'archive-previous': flag,
      today: value,
      'dry-run': flag,
    },
  },
  delete: { id: true, options: { 'dry-run': flag } },
  recover: { id: true, options: { as: value, 'save-draft-as': value, 'discard-draft': flag, 'dry-run': flag } },
  compare: { id: true, options: { visual: flag, results: flag, persons: flag } },
} as const;

/** The options of the verbs that take a value: `lila process` finds its subcommand past them. */
export const VERSION_VALUE_OPTIONS = ['--today', '--note', '--state', '--released-on', '--valid-until', '--as', '--save-draft-as'];

function printVersion(v: LilaVersion, locale: Locale): void {
  const T = agentToolMessages(locale);
  const V = messages(locale).versions;
  const process = `${v.processName}${v.processDeleted === true ? ` (${T.versionDeletedProcess()})` : ''}`;
  console.log(printable(`${v.id}  ${v.name} · ${process} · ${V.states[v.state]} · ${T.versionBytes(v.bytes)}`));
  for (const line of T.versionFields(v.note, v.createdAt, v.releasedOn, v.validUntil)) console.log(`  ${printable(line)}`);
  if (v.expired) console.log(`  ${V.expired(v.validUntil!)}`);
  if (v.integrity === 'changed') console.log(`  ${V.changed()}`);
  if (v.integrity === 'missing') console.log(`  ${V.missing()}`);
}

/** The text of `compare`: the groups with their counts and one line per item. Nothing is cut. */
function printComparison(found: VersionComparison, visual: boolean, locale: Locale): void {
  const T = agentToolMessages(locale);
  const line = (text: string): void => console.log(printable(text));
  const sideName = (side: 'before' | 'after'): string => {
    const info = found[side];
    return 'draft' in info ? T.versionWorkingDraft() : `${info.name} (${info.version})`;
  };
  const json = (held: unknown): string => (held === undefined ? '—' : JSON.stringify(held));
  const difference = (d: Difference): string =>
    `${d.field}${d.path === undefined ? '' : `.${d.path}`} ${json(d.before)} → ${json(d.after)}`;

  line(T.versionCompareHeader(found.process, sideName('before'), sideName('after')));
  if ('unreadable' in found) {
    for (const { side, reason } of found.unreadable) line(`${sideName(side)}: ${unreadableText(reason, locale)}`);
    return;
  }
  for (const { side, lost } of found.incomplete ?? []) {
    line(T.versionIncomplete(sideName(side)));
    for (const message of lost) line(`  ${message}`);
  }
  const { file, totals, items, scenarios, results } = found;
  if (file.length > 0) {
    line(T.versionFileGroup(file.length));
    for (const d of file) line(`  ${difference(d)}`);
  }
  for (const change of ['added', 'removed', 'changed', 'visual'] as const) {
    if (totals[change] === 0) continue;
    if (change === 'visual' && !visual) {
      line(T.versionVisualHidden(totals.visual));
      continue;
    }
    line(T.versionGroup(change, totals[change]));
    for (const item of items) {
      if (item.change !== change) continue;
      const what = [...item.fields.map(difference), ...(visual && item.visual.length > 0 ? [`↔ ${item.visual.join(', ')}`] : [])];
      line(`  ${item.id}  ${item.type}${item.name === undefined ? '' : ` "${item.name}"`}${what.length === 0 ? '' : `: ${what.join('; ')}`}`);
    }
  }
  if (scenarios.length > 0) {
    line(T.versionScenarioGroup(scenarios.length));
    for (const s of scenarios) {
      const detail = s.paths?.join(', ') ?? s.sides?.map(sideName).join(', ');
      line(`  ${s.name}  ${T.versionScenarioChange(s.change)}${detail === undefined ? '' : `: ${detail}`}`);
    }
  }
  if (file.length === 0 && scenarios.length === 0 && Object.values(totals).every((count) => count === 0)) line(T.versionNoDifferences());
  if (results === undefined) return;
  line(T.versionResultsHeader());
  for (const row of results) {
    line(`  ${row.scenario}  ${row.before ?? T.versionNoSavedRun()} → ${row.after ?? T.versionNoSavedRun()}`);
    for (const kpi of row.comparison?.rows ?? []) line(`    ${kpi.kpi}  ${kpi.values.map((v) => v ?? '—').join(' → ')}`);
  }
  // Once, and only when it is a version that has no run.
  const lacks = results.some((row) => (['before', 'after'] as const).some((side) => row[side] === null && !('draft' in found[side])));
  if (lacks) line(T.versionRunRule());
}

/** `lila process version …`; `argv` is what follows `version`, its verb among it. */
export async function versionCommand(argv: readonly string[], locale: Locale): Promise<number> {
  const T = agentToolMessages(locale);
  const V = messages(locale).versions;
  const C = messages(locale).cli;
  const usage = (body: string): number => {
    console.error(C.commandError('process version', body));
    return 1;
  };
  // The verb is the first argument that is one: its options decide how the rest is read.
  const at = argv.findIndex((token) => Object.hasOwn(VERBS, token));
  const verb = argv[at] as keyof typeof VERBS | undefined;
  if (verb === undefined) return usage(T.processToolUnknown(argv[0] ?? '', Object.keys(VERBS).join(', ')));
  const spec = VERBS[verb];
  const parsed = parseArgs({
    args: [...argv.slice(0, at), ...argv.slice(at + 1)],
    options: { ...spec.options, json: flag },
    allowPositionals: true,
  });
  const values = parsed.values as Record<string, string | boolean | undefined>;
  const text = (name: string): string | undefined => values[name] as string | undefined;
  const on = (name: string): boolean => values[name] === true;
  const { positionals } = parsed;
  const expected = verb === 'compare' ? '<project.lila> <before> <after>' : spec.id ? '<project.lila> <id>' : '<project.lila>';
  if (positionals.length !== expected.split(' ').length) return usage(C.expectedPositionals(expected));
  const [file, id] = positionals as [string, string];
  const dryRun = on('dry-run');
  const print = (result: unknown, lines: () => void): number => {
    if (on('json')) printJson(result);
    else lines();
    return 0;
  };
  const warn = (lines: readonly string[] | undefined): void => {
    for (const line of lines ?? []) console.log(`${C.warningLabel()} ${printable(line)}`);
  };
  const tried = (): void => {
    if (dryRun) console.log(T.versionDryRun());
  };

  if (verb === 'compare') {
    const [, before, after] = positionals as [string, string, string];
    const visual = on('visual');
    const result = await lilaVersionCompare({ file, before, after, visual, results: on('results'), persons: on('persons'), locale });
    return print(result, () => printComparison(result, visual, locale));
  }
  if (verb === 'list') {
    const result = await lilaVersionList({ file, process: text('process'), today: text('today'), check: on('check'), locale });
    return print(result, () => {
      console.log(T.versionListHeader(result.file, result.total, result.today));
      const totals = new Map<string, { count: number; bytes: number }>();
      for (const v of result.versions) {
        printVersion(v, locale);
        const of = totals.get(v.processName) ?? { count: 0, bytes: 0 };
        totals.set(v.processName, { count: of.count + 1, bytes: of.bytes + v.bytes });
      }
      for (const [name, of] of totals) console.log(printable(T.versionProcessTotal(name, of.count, of.bytes)));
      warn(result.problems?.map((p) => `${p.file}: ${p.message}`));
      if (result.total > 0) console.log(`${V.stateNote()}\n${V.listNote()}`);
    });
  }
  if (verb === 'show') {
    const result = await lilaVersionShow({ file, id, today: text('today'), locale });
    return print(result, () => {
      printVersion(result.version, locale);
      for (const f of result.version.files) console.log(printable(`  ${f.name}  ${T.versionBytes(f.size)}  ${f.integrity}`));
      console.log(V.stateNote());
    });
  }
  if (verb === 'create') {
    const name = text('name');
    if (name === undefined) return usage(C.processMissingOption('--name <name>'));
    const result = await lilaVersionCreate({ file, name, process: text('process'), note: text('note'), dryRun, locale });
    return print(result, () => {
      tried();
      const [bytes, packed] = [T.versionBytes(result.bytes), T.versionBytes(result.packed)];
      if (result.id === undefined) console.log(V.beforeCreate(bytes, packed));
      else console.log(printable(`${result.id}: ${V.created(result.name, bytes, packed)}`));
      if (result.leftOut.length > 0) warn([T.versionLeftOut(result.leftOut.join(', '))]);
      if (result.note !== undefined) console.log(result.note);
      warn(result.warnings);
      console.log(V.textNote());
    });
  }
  if (verb === 'set') {
    if (text('valid-until') !== undefined && on('clear-valid-until')) return usage(T.versionBothValidUntil());
    const result = await lilaVersionSet({
      file,
      id,
      name: text('name'),
      note: text('note'),
      state: text('state'),
      releasedOn: text('released-on'),
      validUntil: text('valid-until'),
      clearValidUntil: on('clear-valid-until'),
      archivePrevious: on('archive-previous'),
      today: text('today'),
      dryRun,
      locale,
    });
    return print(result, () => {
      tried();
      console.log(printable(T.versionState(result.version.name, id, V.states[result.version.state], result.written || dryRun)));
      if (result.archived.length > 0) console.log(T.versionArchived(result.archived.join(', ')));
      console.log(result.notice);
    });
  }
  if (verb === 'delete') {
    const result = await lilaVersionDelete({ file, id, dryRun, locale });
    return print(result, () => {
      tried();
      console.log(printable(T.versionDeleted(result.name, id, dryRun)));
      for (const line of deleteQualityLines(result, locale)) console.log(line);
      console.log(result.notice);
    });
  }
  const as = text('as');
  // Any other value is refused by `lilaVersionRecover`, with the text MCP gives.
  if (as === undefined) return usage(C.processMissingOption('--as draft|process'));
  const saveDraftAs = text('save-draft-as');
  if (saveDraftAs !== undefined && on('discard-draft')) return usage(T.versionBothDraftOptions());
  const result = await lilaVersionRecover({ file, id, as, saveDraftAs, discardDraft: on('discard-draft'), dryRun, locale });
  return print(result, () => {
    tried();
    if (result.savesDraftAs !== undefined) console.log(printable(T.versionDraftSaved(result.savesDraftAs, result.savedAs)));
    console.log(T.versionRecovered(id, result.process, as, dryRun));
    if (result.draftLeftOut !== undefined && result.draftLeftOut.length > 0) warn([T.versionDraftLeftOut(result.draftLeftOut.join(', '))]);
    if (result.leftOut.length > 0) warn([T.versionLeftOut(result.leftOut.join(', '))]);
    warn(result.warnings);
  });
}
