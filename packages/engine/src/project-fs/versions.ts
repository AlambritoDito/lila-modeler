/**
 * The versions of a process of a `.lila` on disk (RM-09, `docs/VERSIONS.md` § 11): what
 * `lila process version …` and the six MCP tools answer. A thin layer over `project/version-ops.ts`,
 * which holds every rule; a write goes through `writeLilaProject` (lock and "changed on disk").
 */
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { isDate } from '../project/catalog-values.js';
import { comparisonWithoutPersons } from '../project/insights-persons.js';
import { localizedReason } from '../project/json-bounds.js';
import { processesOf } from '../project/repository.js';
import type { ProcessDocument, ProjectDocument } from '../project/types.js';
import { asVersion3 } from '../project/upgrade.js';
import { compareVersions, type VersionComparison } from '../project/version-compare.js';
import { createVersion, deleteVersion, notUtf8Scenarios, recoverVersion, updateVersion, versionSize } from '../project/version-ops.js';
import {
  isExpired,
  readVersion,
  sameValue,
  versionCardOf,
  versionCardText,
  VersionError,
  versionsOf,
  VERSIONS_DIR,
  type VersionCard,
  type VersionIntegrity,
  type VersionState,
} from '../project/versions.js';
import { today as localToday } from './exports.js';
import { assertModelBytesKept, openLilaProject, writeLilaProject, type LilaProcess } from './input.js';
import { deleteQualityNumbers } from './quality.js';

/** `text` as a terminal can take it: a crafted card may hold control characters. */
export function printableVersionText(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
}

/** Where every request starts. `today` defaults to the local date. */
export interface LilaVersionTarget {
  readonly file: string;
  readonly locale?: Locale | undefined;
}

type Writing = LilaVersionTarget & { readonly dryRun?: boolean | undefined };

/** A card as answered: its fields, the current name and slug of its process, and what is computed. */
export interface LilaVersion {
  readonly id: string;
  readonly process: string;
  readonly processName: string;
  /** Left out, with `processDeleted`, when the repository no longer has the process. */
  readonly slug?: string;
  readonly processDeleted?: true;
  readonly name: string;
  readonly note?: string;
  readonly createdAt: string;
  readonly state: VersionState;
  readonly releasedOn?: string;
  readonly validUntil?: string;
  readonly expired: boolean;
  readonly bytes: number;
  readonly integrity: VersionIntegrity | 'unchecked';
}

async function open(target: LilaVersionTarget) {
  const locale = target.locale ?? 'en';
  // #1042: a folder is named as such, not as the `EISDIR` of reading it.
  const path = resolve(target.file).replaceAll('\\', '/');
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory() === true) throw new Error(messages(locale).cli.processNotLila(path));
  const project = await openLilaProject(target.file, { locale });
  const input: LilaProcess = project.processes[0]!;
  return { locale, file: project.file, document: project.document, input, read: input.readVersionFile };
}

/** A refusal of § 9 in the caller's language, with the code it has in the engine. */
async function refusing<T>(locale: Locale, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof VersionError)) throw error;
    throw Object.assign(new Error(printableVersionText(error.textIn(locale))), { code: error.code, reason: error.reason });
  }
}

function dayOf(today: string | undefined): string {
  const day = today ?? localToday();
  if (!isDate(day)) throw new VersionError('invalid', 'today');
  return day;
}

async function describe(project: Awaited<ReturnType<typeof open>>, card: VersionCard, today: string, check: boolean) {
  const { document, read } = project;
  const process = processesOf(document).find((p) => p.id !== undefined && p.id === card.process);
  let bytes = Buffer.byteLength(versionCardText(card));
  for (const file of card.files) bytes += (await read(card.id, file.name))?.length ?? file.size;
  const checked = check ? await readVersion(document, read, card.id) : undefined;
  const { formatVersion: _format, type: _type, files, ...fields } = card as VersionCard & { formatVersion: number; type: string };
  const version: LilaVersion = {
    ...(fields as Pick<LilaVersion, 'id' | 'process' | 'processName' | 'name' | 'createdAt' | 'state'>),
    ...(process === undefined ? { processDeleted: true as const } : { processName: process.name, slug: process.slug }),
    expired: isExpired(card, today),
    bytes,
    integrity: checked?.integrity ?? 'unchecked',
  };
  return { version, files, checked };
}

/** The process `slug` names, or the only one; today's refusals, which list the processes. */
function processNamed(document: ProjectDocument, slug: string | undefined, file: string, locale: Locale) {
  const all = processesOf(document);
  const slugs = all.map((p) => p.slug).join(', ');
  if (slug === undefined) {
    if (all.length === 1) return all[0]!;
    throw new Error(messages(locale).cli.lilaProcessRequired(file, slugs));
  }
  const found = all.find((p) => p.slug === slug);
  if (found === undefined) throw new Error(messages(locale).cli.lilaUnknownProcess(file, slug, slugs));
  return found;
}

/** A side of `compare`: `draft` is the working draft, so a version of that id is written `version:draft`. */
const sideId = (side: string): string | null => (side === 'draft' ? null : side === 'version:draft' ? 'draft' : side);

/**
 * The JSON of § 6.6. `visual` items are only counted unless `visual`; `limit` is MCP's page of items,
 * and `totals` counts them all.
 */
export async function lilaVersionCompare(
  request: LilaVersionTarget & {
    readonly before: string;
    readonly after: string;
    readonly visual?: boolean | undefined;
    readonly results?: boolean | undefined;
    readonly persons?: boolean | undefined;
    readonly limit?: number | undefined;
  },
): Promise<VersionComparison> {
  const locale = request.locale ?? 'en';
  return refusing(locale, async () => {
    const { document, read } = await open(request);
    const { limit } = request;
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) throw new VersionError('invalid', 'limit');
    const [before, after] = [sideId(request.before), sideId(request.after)];
    // The working draft against itself compares nothing.
    if (before === null && after === null) throw new VersionError('invalid', 'after');
    const found = await compareVersions(document, read, before, after, { results: request.results === true });
    const answer = request.persons === true ? found : comparisonWithoutPersons(found, document, locale);
    if (!('items' in answer)) return answer;
    const items = request.visual === true ? answer.items : answer.items.filter((item) => item.change !== 'visual');
    return { ...answer, items: items.slice(0, limit) };
  });
}

/** Cards newest first; `limit` is MCP's page, the CLI lists all of them. */
export async function lilaVersionList(
  request: LilaVersionTarget & {
    readonly process?: string | undefined;
    readonly today?: string | undefined;
    readonly check?: boolean | undefined;
    readonly limit?: number | undefined;
  },
) {
  const locale = request.locale ?? 'en';
  return refusing(locale, async () => {
    const project = await open(request);
    const { document, file } = project;
    const today = dayOf(request.today);
    const { limit } = request;
    if (limit !== undefined && !(Number.isInteger(limit) && limit >= 1)) throw new VersionError('invalid', 'limit');
    let cards = versionsOf(document);
    if (request.process !== undefined) {
      const { id } = processNamed(document, request.process, file, locale);
      cards = cards.filter((card) => card.process === id);
    }
    const versions: LilaVersion[] = [];
    for (const card of cards.slice(0, limit)) versions.push((await describe(project, card, today, request.check === true)).version);
    // The cards that could not be loaded are in no list: say so.
    const problems = (document.problems ?? [])
      .filter((p) => p.file.startsWith(`${VERSIONS_DIR}/`))
      .map((p) => ({ ...p, message: localizedReason(p.message, locale) }));
    return { file, today, total: cards.length, versions, ...(problems.length === 0 ? {} : { problems }) };
  });
}

/** One card with its integrity and that of each of its files. */
export async function lilaVersionShow(request: LilaVersionTarget & { readonly id: string; readonly today?: string | undefined }) {
  return refusing(request.locale ?? 'en', async () => {
    const project = await open(request);
    const today = dayOf(request.today);
    const { version, files, checked } = await describe(project, versionCardOf(project.document, request.id), today, true);
    return {
      file: project.file,
      today,
      version: { ...version, files: files.map((f, at) => ({ ...f, integrity: checked!.files[at]!.integrity })) },
    };
  });
}

/** The warnings of a model held with U+FFFD (#726) and of the scenarios that were not UTF-8 (#1361): no version keeps their original bytes. */
function notUtf8(document: ProjectDocument, process: ProcessDocument, locale: Locale): string[] {
  const T = agentToolMessages(locale);
  const scenarios = notUtf8Scenarios(document, process);
  return [
    ...(process.model.xml.includes('\uFFFD') ? [T.versionModelNotUtf8()] : []),
    ...(scenarios.length > 0 ? [T.versionScenariosNotUtf8(scenarios.join(', '))] : []),
  ];
}

/**
 * #1361: a warning for each scenario file `after` gives process `slug` with U+FFFD in it and that did not
 * say so in `before`: the version froze it that way, and what was there before is not in it.
 */
function unreadableRecovered(before: ProjectDocument, after: ProjectDocument, slug: string, locale: Locale): string[] {
  const was = processesOf(before).find((p) => p.slug === slug)?.scenarios ?? {};
  return Object.entries(processesOf(after).find((p) => p.slug === slug)!.scenarios)
    .filter(([name, scenario]) => JSON.stringify(scenario).includes('\uFFFD') && !(Object.hasOwn(was, name) && sameValue(was[name], scenario)))
    .map(([name]) => messages(locale).cli.scenarioHoldsUnreadable(`processes/${slug}/${name}`));
}

/** `warnings`, when there is any. */
const warned = (warnings: string[]): { warnings?: string[] } => (warnings.length > 0 ? { warnings } : {});

export async function lilaVersionCreate(
  request: Writing & { readonly name: string; readonly process?: string | undefined; readonly note?: string | undefined },
) {
  const locale = request.locale ?? 'en';
  return refusing(locale, async () => {
    const { document, file, input, read } = await open(request);
    const upgraded = asVersion3(document);
    const wouldUpgrade = document.formatVersion !== 3;
    const process = processNamed(upgraded, request.process, file, locale);
    const fields = {
      name: request.name,
      ...(request.note === undefined || request.note === '' ? {} : { note: request.note }),
      createdAt: new Date().toISOString(),
    };
    const made = await createVersion(upgraded, read, process.id!, fields);
    const dryRun = request.dryRun === true;
    if (!dryRun) await writeLilaProject(input, made.document, locale);
    // A dry run has no id: its figures are those of `versionSize`. `packed` may differ by a few bytes
    // between calls and from the real run, as the card's date compresses differently.
    const { bytes, packed } = dryRun ? versionSize(upgraded, process.id!, fields) : made;
    return {
      file,
      dryRun,
      written: !dryRun,
      ...(dryRun ? {} : { id: made.id }),
      name: request.name.trim(),
      process: process.slug,
      bytes,
      packed,
      leftOut: made.leftOut,
      ...(wouldUpgrade ? { wouldUpgrade, note: agentToolMessages(locale).versionUpgradeNote() } : {}),
      ...warned(notUtf8(upgraded, process, locale)),
    };
  });
}

export async function lilaVersionSet(
  request: Writing & {
    readonly id: string;
    readonly name?: string | undefined;
    /** `""` removes the note. */
    readonly note?: string | undefined;
    readonly state?: string | undefined;
    readonly releasedOn?: string | undefined;
    readonly validUntil?: string | undefined;
    readonly clearValidUntil?: boolean | undefined;
    readonly archivePrevious?: boolean | undefined;
    readonly today?: string | undefined;
  },
) {
  const locale = request.locale ?? 'en';
  if (request.validUntil !== undefined && request.clearValidUntil === true) throw new Error(agentToolMessages(locale).versionBothValidUntil());
  return refusing(locale, async () => {
    const project = await open(request);
    const { document, file, input, read } = project;
    const today = dayOf(request.today);
    const { document: next, archived } = await updateVersion(document, read, request.id, {
      today,
      ...(request.name === undefined ? {} : { name: request.name }),
      ...(request.note === undefined ? {} : { note: request.note === '' ? null : request.note }),
      // Anything else is refused as a field that is not valid.
      ...(request.state === undefined ? {} : { state: request.state as VersionState }),
      ...(request.releasedOn === undefined ? {} : { releasedOn: request.releasedOn }),
      ...(request.validUntil === undefined ? {} : { validUntil: request.validUntil }),
      ...(request.clearValidUntil === true ? { validUntil: null } : {}),
      ...(request.archivePrevious === true ? { archivePrevious: true } : {}),
    });
    const dryRun = request.dryRun === true;
    const changed = !sameValue(document.versions, next.versions);
    if (changed && !dryRun) await writeLilaProject(input, next, locale);
    const { version } = await describe({ ...project, document: next }, versionCardOf(next, request.id), today, false);
    return { file, dryRun, written: changed && !dryRun, today, version, archived, notice: messages(locale).versions.stateNote() };
  });
}

export async function lilaVersionDelete(request: Writing & { readonly id: string }) {
  const locale = request.locale ?? 'en';
  return refusing(locale, async () => {
    const { document, file, input } = await open(request);
    const next = deleteVersion(document, request.id);
    const dryRun = request.dryRun === true;
    if (!dryRun) await writeLilaProject(input, next, locale);
    const { name } = versionCardOf(document, request.id);
    const quality = deleteQualityNumbers(document, { versions: [request.id] });
    return { file, dryRun, written: !dryRun, id: request.id, name, ...quality, notice: messages(locale).versions.deleteConfirm() };
  });
}

export async function lilaVersionRecover(
  request: Writing & {
    readonly id: string;
    readonly as: string;
    readonly saveDraftAs?: string | undefined;
    readonly discardDraft?: boolean | undefined;
  },
) {
  const locale = request.locale ?? 'en';
  const { as, saveDraftAs } = request;
  if (saveDraftAs !== undefined && request.discardDraft === true) throw new Error(agentToolMessages(locale).versionBothDraftOptions());
  return refusing(locale, async () => {
    const { document, file, input, read } = await open(request);
    if (as !== 'draft' && as !== 'process') throw new VersionError('invalid', 'as');
    const createdAt = new Date().toISOString();
    const result = await recoverVersion(document, read, request.id, {
      as,
      createdAt,
      ...(saveDraftAs === undefined ? {} : { saveDraftAs }),
      ...(request.discardDraft === true ? { discardDraft: true } : {}),
    });
    assertModelBytesKept(input, result.document, locale);
    const dryRun = request.dryRun === true;
    if (!dryRun) await writeLilaProject(input, result.document, locale);
    // What the version made of the draft left out, which `recoverVersion` does not return.
    const saved =
      result.savedAs === undefined ? undefined : await createVersion(document, read, result.process, { name: saveDraftAs!, createdAt });
    const draft = saved === undefined ? undefined : processesOf(document).find((p) => p.id === result.process)!;
    const { slug } = processesOf(result.document).find((p) => p.id === result.process)!;
    return {
      file,
      dryRun,
      written: !dryRun,
      id: request.id,
      as,
      // A dry run makes no new ids to name.
      process: slug,
      ...(dryRun ? {} : { processId: result.process }),
      ...(saved === undefined ? {} : { savesDraftAs: saveDraftAs!.trim(), draftLeftOut: saved.leftOut }),
      ...(dryRun || result.savedAs === undefined ? {} : { savedAs: result.savedAs }),
      leftOut: result.leftOut,
      ...warned([
        ...(draft === undefined ? [] : notUtf8(document, draft, locale)),
        // A new process overwrites no draft, so neither option of § 5 step 2 does anything.
        ...(as === 'process' && (saveDraftAs !== undefined || request.discardDraft === true) ? [agentToolMessages(locale).versionDraftOptionUnused()] : []),
        ...unreadableRecovered(document, result.document, slug, locale),
      ]),
    };
  });
}
