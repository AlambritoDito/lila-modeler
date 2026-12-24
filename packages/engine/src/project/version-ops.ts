/**
 * Creating a version of a process, giving it a state, deleting it and recovering it (RM-09, ADR-042,
 * `docs/VERSIONS.md` §§ 3.1, 3.3, 3.4, 4.2, 5, 10). Pure functions over the document: no clock, the caller passes the instant and
 * the day; nothing is written until the next save. Refusals are those of § 9, the first that applies.
 */
import { processesOf, processIds, processSlug, withProcesses } from './repository.js';
import { JSON_DEPTH, JSON_SMALL, parseProjectEntry, roomToRead } from './json-bounds.js';
import { newProcessId } from './catalog.js';
import { isRevision } from './document.js';
import { archiveSize, folderNameKey, MAX_SEGMENT_BYTES, packedEntry } from './lila.js';
import { isDate } from './catalog-values.js';
import type { ProcessDocument, ProjectDocument, ScenarioDocument } from './types.js';
import {
  cardProblem,
  compareVersionCards,
  newVersionId,
  readVersion,
  readVersionCardBytes,
  VersionError,
  versionCardOf,
  versionCardText,
  versionPath,
  versionsOf,
  VERSIONS_DIR,
  type ReadVersionFile,
  type VersionCard,
  type VersionContent,
  type VersionState,
} from './versions.js';

/** The write limits of § 10. A repository over them opens and saves; only creating is refused. */
const PER_PROCESS = 200;
const PER_REPOSITORY = 1000;

/** What the caller says about a new version. */
export interface VersionFields {
  readonly name: string;
  readonly note?: string;
  /** The instant of creation, as `toISOString()` writes it. */
  readonly createdAt: string;
}

/** What `updateVersion` changes; what is left out stays, and `null` removes. */
export interface VersionChange {
  readonly name?: string;
  readonly note?: string | null;
  readonly state?: VersionState;
  readonly releasedOn?: string;
  readonly validUntil?: string | null;
  /** Releasing while another version of the process is released archives it, instead of being refused. */
  readonly archivePrevious?: boolean;
  /** The calendar day, `YYYY-MM-DD`. */
  readonly today: string;
}

/** The transitions of § 4.2. Any other, the state a version already has included, is refused. */
const TRANSITIONS: Readonly<Record<VersionState, readonly VersionState[]>> = {
  draft: ['in-review', 'released', 'archived'],
  'in-review': ['draft', 'released', 'archived'],
  released: ['archived'],
  archived: ['draft'],
};

const encoder = new TextEncoder();

/** The first 32 bits of the fractional part of the square (2) or cube (3) roots of the first primes: the constants of SHA-256. */
const ROOTS = (() => {
  const primes: number[] = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p !== 0)) primes.push(n);
  const bits = (root: number): number => ((root % 1) * 2 ** 32) | 0;
  return { initial: primes.slice(0, 8).map((p) => bits(Math.sqrt(p))), round: primes.map((p) => bits(Math.cbrt(p))) };
})();

/**
 * SHA-256, synchronous: `versionSize` compresses the card as it will be written, digests included, and
 * `crypto.subtle` only answers later. The same digest `readVersion` checks.
 */
function sha256(bytes: Uint8Array): string {
  const blocks = new DataView(new ArrayBuffer((((bytes.length + 8) >> 6) + 1) * 64));
  new Uint8Array(blocks.buffer).set(bytes);
  blocks.setUint8(bytes.length, 0x80);
  blocks.setBigUint64(blocks.byteLength - 8, BigInt(bytes.length) * 8n);
  const hash = Int32Array.from(ROOTS.initial);
  const w = new Int32Array(64);
  const rotate = (x: number, n: number): number => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < blocks.byteLength; block += 64) {
    for (let t = 0; t < 64; t++) {
      if (t < 16) w[t] = blocks.getInt32(block + 4 * t);
      else {
        const x = w[t - 15]!;
        const y = w[t - 2]!;
        w[t] = w[t - 16]! + (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) + w[t - 7]! + (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10));
      }
    }
    let [a, b, c, d, e, f, g, h] = hash as unknown as [number, number, number, number, number, number, number, number];
    for (let t = 0; t < 64; t++) {
      const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + ROOTS.round[t]! + w[t]!) | 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, h].forEach((value, i) => (hash[i] = hash[i]! + value));
  }
  return Array.from(hash, (value) => (value >>> 0).toString(16).padStart(8, '0')).join('');
}

/**
 * `true` when the canonical text of `card` is surely over the bounds of #1080: nested deeper than they
 * allow in a text long enough to be checked. Said without building that text, whose indentation grows
 * with the square of the depth. Iterative.
 */
function surelyTooDeep(card: VersionCard): boolean {
  const pending: [object, number][] = [[card, 1]];
  let deepest = 0;
  let spaces = 0;
  while (pending.length > 0 && !(deepest > JSON_DEPTH && spaces > JSON_SMALL)) {
    const [value, depth] = pending.pop()!;
    deepest = Math.max(deepest, depth);
    for (const member of Object.values(value)) {
      spaces += 2 * depth;
      if (typeof member === 'object' && member !== null) pending.push([member, depth + 1]);
    }
  }
  return deepest > JSON_DEPTH && spaces > JSON_SMALL;
}

const fieldOf = (problem: string): string | undefined => /^"(\w+)" is not valid\./.exec(problem)?.[1];

/** Refuses a card that breaks a field of § 2.2, naming the field. */
function assertFields(card: unknown): void {
  const problem = cardProblem(card);
  if (problem !== null) throw new VersionError('invalid', fieldOf(problem) ?? problem);
}

/**
 * The bytes a save writes for `card`, read back with the reader (§ 2.2): a card this build would then
 * exclude is refused, naming `field` when the reader names none (the bounds of #1080).
 */
function writtenCard(card: VersionCard, field: string): Uint8Array {
  if (surelyTooDeep(card)) throw new VersionError('invalid', field);
  const bytes = encoder.encode(versionCardText(card));
  const read = readVersionCardBytes(card.id, bytes);
  if ('problem' in read) throw new VersionError('invalid', fieldOf(read.problem) ?? field);
  return bytes;
}

/** A scenario's text with the space a writer gives it (#1440). One that no space would do for stays as it is. */
function frozenText(text: string): string {
  const room = roomToRead(text);
  return typeof room === 'number' && room > 0 ? text + ' '.repeat(room) : text;
}

/** The frozen files of the working draft of `process`, by name: what a version of it would hold. */
function draftTexts(process: ProcessDocument): [string, string][] {
  return [
    ['model.bpmn', process.model.xml],
    // As every writer of a project writes a scenario.
    ...Object.keys(process.scenarios)
      .sort()
      .map((name): [string, string] => [name, frozenText(`${JSON.stringify(process.scenarios[name], null, 2)}\n`)]),
  ];
}

/** The entry of `files` of one frozen file (§ 2.2): size and digest of the normalized text. */
function fileEntry([name, text]: [string, string]): { name: string; size: number; sha256: string } {
  const normalized = encoder.encode(text.replaceAll('\r\n', '\n'));
  return { name, size: normalized.length, sha256: sha256(normalized) };
}

/** What creating a version of process `processId` would add: its card, its frozen files and their sizes. */
function freeze(document: ProjectDocument, processId: string, fields: VersionFields, id: string) {
  const process = processesOf(document).find((p) => p.id !== undefined && p.id === processId);
  if (process === undefined) throw new VersionError('no-process', processId);
  const head = {
    formatVersion: 1 as const,
    type: 'process-version' as const,
    id,
    process: processId,
    processName: process.name,
    name: fields.name,
    createdAt: fields.createdAt,
    state: 'draft' as const,
    ...(fields.note === undefined ? {} : { note: fields.note }),
  };
  // The fields before the scenario names (§ 9): a stand-in for `files`, which is checked with the card.
  assertFields({ ...head, files: [{ name: 'model.bpmn', size: 0, sha256: '0'.repeat(64) }] });
  const names = Object.keys(process.scenarios).sort();
  const byKey = new Map<string, string>();
  const stem = (name: string): string => name.replace(/\.scenario\.json$/, '');
  for (const name of names) {
    if (name.includes('\0') || encoder.encode(name).length > MAX_SEGMENT_BYTES) throw new VersionError('scenario-name', stem(name));
    const key = folderNameKey(name);
    const other = byKey.get(key);
    if (other !== undefined) throw new VersionError('scenario-name', stem(other), stem(name));
    byKey.set(key, name);
  }
  const texts = draftTexts(process);
  const files = texts.map(fileEntry);
  const card: VersionCard = { ...head, name: fields.name.trim(), files };
  const entries: [string, Uint8Array][] = [
    [versionPath(id), writtenCard(card, 'files')],
    ...texts.map(([name, text]): [string, Uint8Array] => [`${VERSIONS_DIR}/${id}/${name}`, encoder.encode(text)]),
  ];
  const content: VersionContent = { model: process.model.xml, scenarios: Object.fromEntries(texts.slice(1)) };
  const bytes = entries.reduce((sum, [, data]) => sum + data.length, 0);
  // What `encodeLila` adds for these entries: `archiveSize` less the end record the archive has already.
  const packed = archiveSize(entries.map(([name, data]) => ({ name, size: packedEntry(data, 6).length }))) - archiveSize([]);
  return { process, card, content, bytes, packed };
}

/**
 * What a version of `process` would add (§ 3.1): the bytes of its files and card, and what a `.lila`
 * grows. Computed with one id of the length of a real one, so the same input gives the same figures;
 * `packed` then differs from that of `createVersion` by the few bytes its id compresses to.
 */
export function versionSize(document: ProjectDocument, process: string, fields: VersionFields): { bytes: number; packed: number } {
  const { bytes, packed } = freeze(document, process, fields, 'version-q7f3k9x2m5t8');
  return { bytes, packed };
}

/** The scenarios of `process` that opening the project could not read, by entry name: no version holds them. */
function unreadScenarios(document: ProjectDocument, process: ProcessDocument): string[] {
  const prefix = `processes/${process.slug}/`;
  // A version 1 project names the files of its one process without a folder.
  const first = processesOf(document)[0]!.slug === process.slug;
  const names = (document.problems ?? []).map(({ file, message }) => {
    if (file.startsWith(prefix)) return file.slice(prefix.length);
    // A file at the root of a repository is of no process: it is only "not understood".
    return first && !message.startsWith('not understood') ? file : '';
  });
  return [...new Set(names)].filter((name) => name.endsWith('.scenario.json') && !name.includes('/') && !Object.hasOwn(process.scenarios, name)).sort();
}

/** #1361: the scenarios of `process` that were not UTF-8: a version freezes their text with U+FFFD, not their bytes. */
export function notUtf8Scenarios(document: ProjectDocument, process: ProcessDocument): string[] {
  const files = new Set((document.problems ?? []).filter((p) => p.encoding !== undefined).map((p) => p.file));
  // A version 1 project names the files of its one process without a folder; at the root of a repository no scenario is read.
  const first = processesOf(document)[0]!.slug === process.slug;
  return Object.keys(process.scenarios).filter((name) => files.has(`processes/${process.slug}/${name}`) || (first && files.has(name))).sort();
}

/** The ids of cards, loaded or not, and of folders of frozen files that `document` knows of. */
function takenIds(document: ProjectDocument): string[] {
  const inProblems = (document.problems ?? []).flatMap(({ file }) => /^records\/process-version\/([^/]+?)(?:\.json|\/)$/.exec(file)?.[1] ?? []);
  return [...(document.versions ?? []).map(({ id }) => id), ...Object.keys(document.versionContents ?? {}), ...inProblems];
}

/**
 * Freezes the working draft of `process` as a new version, a `draft` (§ 3.1). A version 1 or 2 project
 * has no process ids: the caller goes through `asVersion3` first.
 */
export async function createVersion(
  document: ProjectDocument,
  read: ReadVersionFile,
  process: string,
  fields: VersionFields,
): Promise<{ document: ProjectDocument; id: string; bytes: number; packed: number; leftOut: string[] }> {
  const id = newVersionId(takenIds(document));
  const frozen = freeze(document, process, fields, id);
  const ofProcess = versionsOf(document, process);
  const newest = ofProcess[0];
  const same =
    newest !== undefined &&
    newest.files.length === frozen.card.files.length &&
    newest.files.every(({ name, sha256: digest }, at) => name === frozen.card.files[at]!.name && digest === frozen.card.files[at]!.sha256);
  if (same && (await readVersion(document, read, newest.id)).integrity === 'ok') throw new VersionError('no-changes', newest.name, newest.id);
  if (ofProcess.length >= PER_PROCESS) throw new VersionError('limit', PER_PROCESS, 'process');
  if ((document.versions?.length ?? 0) >= PER_REPOSITORY) throw new VersionError('limit', PER_REPOSITORY, 'repository');
  return {
    document: {
      ...document,
      versions: [...(document.versions ?? []), frozen.card].sort(compareVersionCards),
      versionContents: { ...document.versionContents, [id]: frozen.content },
    },
    id,
    bytes: frozen.bytes,
    packed: frozen.packed,
    leftOut: unreadScenarios(document, frozen.process),
  };
}

/**
 * Changes the name, note, state or dates of version `id` (§§ 2.3, 4.2). `archived` lists the released
 * versions of its process that releasing this one archived.
 */
export async function updateVersion(
  document: ProjectDocument,
  read: ReadVersionFile,
  id: string,
  change: VersionChange,
): Promise<{ document: ProjectDocument; archived: string[] }> {
  const card = versionCardOf(document, id);
  const { today } = change;
  const given = (['name', 'note', 'state', 'releasedOn', 'validUntil'] as const).filter((field) => change[field] !== undefined);
  const next: Record<string, unknown> = { ...card };
  for (const field of given) {
    if ((field === 'note' || field === 'validUntil') && change[field] === null) delete next[field];
    else next[field] = change[field];
  }
  assertFields(next);
  if (!isDate(today)) throw new VersionError('invalid', 'today');
  if (change.name !== undefined) next.name = change.name.trim();

  // The dates table of § 4.2.
  const to = change.state ?? card.state;
  if (to !== 'released') {
    for (const field of ['releasedOn', 'validUntil'] as const) if (change[field] !== undefined) throw new VersionError('invalid', field);
    // A transition keeps them only from `released` to `archived`.
    if (change.state !== undefined && !(card.state === 'released' && to === 'archived')) {
      delete next.releasedOn;
      delete next.validUntil;
    }
  } else {
    const entering = card.state !== 'released';
    if (entering) {
      next.releasedOn = change.releasedOn ?? today;
      if (typeof change.validUntil !== 'string') delete next.validUntil;
    }
    const releasedOn = next.releasedOn as string | undefined;
    const validUntil = next.validUntil as string | undefined;
    if (change.releasedOn !== undefined && change.releasedOn > today) throw new VersionError('invalid', 'releasedOn');
    const dated = entering || change.releasedOn !== undefined || typeof change.validUntil === 'string';
    if (dated && releasedOn !== undefined && validUntil !== undefined && validUntil < releasedOn) {
      throw new VersionError('invalid', typeof change.validUntil === 'string' ? 'validUntil' : 'releasedOn');
    }
  }

  const released: VersionCard[] = [];
  if (change.state !== undefined) {
    if (!TRANSITIONS[card.state].includes(change.state)) throw new VersionError('transition', card.state, change.state);
    if (change.state === 'released') {
      const { integrity } = await readVersion(document, read, id);
      if (integrity !== 'ok') throw new VersionError(integrity === 'missing' ? 'content-missing' : 'content-changed');
      released.push(...versionsOf(document, card.process).filter((other) => other.state === 'released' && other.id !== id));
      const [previous] = released;
      if (previous !== undefined && change.archivePrevious !== true) throw new VersionError('released-exists', previous.name, previous.id);
    }
  }

  const written = new Map<string, VersionCard>([[id, next as unknown as VersionCard]]);
  writtenCard(next as unknown as VersionCard, given[0] ?? 'files');
  for (const previous of released) {
    const archived: VersionCard = { ...previous, state: 'archived' };
    writtenCard(archived, 'state');
    written.set(previous.id, archived);
  }
  return {
    document: { ...document, versions: document.versions!.map((held) => written.get(held.id) ?? held) },
    archived: released.map((previous) => previous.id).sort(),
  };
}

/** `document` without the cards of `ids` and their texts not saved yet. */
function withoutVersions(document: ProjectDocument, ids: ReadonlySet<string>): ProjectDocument {
  const { versions, versionContents, ...rest } = document;
  const cards = versions!.filter((card) => !ids.has(card.id));
  // `fromEntries` defines own properties: a version may be called `constructor`.
  const contents = Object.entries(versionContents ?? {}).filter(([held]) => !ids.has(held));
  return {
    ...rest,
    ...(cards.length === 0 ? {} : { versions: cards }),
    ...(contents.length === 0 ? {} : { versionContents: Object.fromEntries(contents) }),
  };
}

/** The document without version `id` (§ 3.3). A released one is refused: archive it first. */
export function deleteVersion(document: ProjectDocument, id: string): ProjectDocument {
  if (versionCardOf(document, id).state === 'released') throw new VersionError('released');
  return withoutVersions(document, new Set([id]));
}

/**
 * The document without any version of process `process`, released ones included: for the delete of
 * that process, when the person asks for it (§ 3.4), and for nothing else. `deleted` has their ids
 * in code unit order. A card that could not be read stays: nothing says which process it is of.
 */
export function deleteProcessVersions(document: ProjectDocument, process: string): { document: ProjectDocument; deleted: string[] } {
  const deleted = (document.versions ?? []).filter((card) => card.process === process).map((card) => card.id).sort();
  return { document: deleted.length === 0 ? document : withoutVersions(document, new Set(deleted)), deleted };
}

/** Where a version is recovered, and what to do with a working draft that no version holds (§ 5). */
export interface RecoverOptions {
  /** `draft`: the working draft of its process. `process`: a new process. */
  readonly as: 'draft' | 'process';
  /** Freeze the present draft under this name first. */
  readonly saveDraftAs?: string;
  /** Recover over a draft that no version holds. */
  readonly discardDraft?: boolean;
  /** The instant of creation of the version `saveDraftAs` makes. */
  readonly createdAt: string;
}

/**
 * `true` when a version of `process` has the digests of its working draft and its frozen files, read
 * now, are `ok` (§ 5, step 1). A card alone never counts. Nor does any version hold a model with U+FFFD:
 * a reader puts it where the bytes were not text (#726), and those bytes are only in the draft. Nor a
 * scenario that was not UTF-8 (#1361).
 */
async function draftIsSaved(document: ProjectDocument, read: ReadVersionFile, process: ProcessDocument): Promise<boolean> {
  if (process.model.xml.includes('\uFFFD') || notUtf8Scenarios(document, process).length > 0) return false;
  const draft = draftTexts(process).map(fileEntry);
  for (const card of versionsOf(document, process.id)) {
    const same =
      card.files.length === draft.length &&
      card.files.every(({ name, sha256: digest }, at) => name === draft[at]!.name && digest === draft[at]!.sha256);
    if (same && (await readVersion(document, read, card.id)).integrity === 'ok') return true;
  }
  return false;
}

/** The scenario a frozen text holds, or `undefined` when a project could not hold it: not a JSON object, or too deep (#1414). */
function scenarioOf(text: string): ScenarioDocument | undefined {
  try {
    const value = parseProjectEntry(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as ScenarioDocument) : undefined;
  } catch {
    return undefined;
  }
}

/** One more than the largest of `current` and what the stored runs say, so that no run looks current. */
const nextRevision = (current: number, runs: readonly number[]): number =>
  // A folder read does not check what a run holds: what is not a revision is not compared.
  runs.reduce((a, b) => (isRevision(b) && b > a ? b : a), current) + 1;

/**
 * Copies the model and scenarios of version `id` to a working draft (§ 5); the version does not
 * change, and a refusal changes nothing. `leftOut` lists the scenarios of the version that cannot be
 * in a project (`scenarioOf`): the caller says so.
 *
 * `document.problems` must hold the scenarios that opening the project could not read, as a `.lila`
 * read has them; a folder read returns them apart (`readProjectFolder(…).problems`), and the caller
 * merges them in, or a file somebody has to fix could be overwritten.
 */
export async function recoverVersion(
  document: ProjectDocument,
  read: ReadVersionFile,
  id: string,
  options: RecoverOptions,
): Promise<{ document: ProjectDocument; process: string; savedAs?: string; leftOut: string[] }> {
  const card = versionCardOf(document, id);
  // Anything but `draft` makes a new process, which overwrites nothing.
  const target = options.as === 'draft' ? processesOf(document).find((p) => p.id === card.process) : undefined;
  if (options.as === 'draft' && target === undefined) throw new VersionError('no-process', card.process);
  const saved = target !== undefined && (await draftIsSaved(document, read, target));
  const { saveDraftAs: name, createdAt } = options;
  const save = target !== undefined && !saved && name !== undefined;
  // Refuses a name or scenario names that no version can hold (§ 3.1), in the order of § 9.
  if (save) versionSize(document, card.process, { name, createdAt });

  const { content } = await readVersion(document, read, id);
  if (content === undefined) throw new VersionError('content-missing');
  const scenarios: [string, ScenarioDocument][] = [];
  const leftOut: string[] = [];
  for (const [file, text] of Object.entries(content.scenarios)) {
    const scenario = scenarioOf(text);
    if (scenario === undefined) leftOut.push(file);
    else scenarios.push([file, scenario]);
  }
  const xml = content.model;

  if (target === undefined) {
    const processes = processesOf(document);
    // A folder under `processes/` that holds files nobody loaded is not free either.
    const kept = (document.problems ?? []).flatMap(({ file }) => /^processes\/([^/]+)\//.exec(file)?.[1] ?? []);
    const processName = card.processName.trim() === '' ? card.name : `${card.processName} (${card.name})`;
    const created: ProcessDocument = {
      id: newProcessId(),
      slug: processSlug(processName, [...processes.map((p) => p.slug), ...kept]),
      name: processName,
      model: { id: processIds(xml)[0] ?? 'Process_1', name: 'model.bpmn', xml, revision: 1 },
      scenarios: Object.fromEntries(scenarios),
      scenarioRevisions: Object.fromEntries(scenarios.map(([file]) => [file, 1])),
      runs: [],
    };
    return { document: withProcesses(document, [...processes, created], { repository: true }), process: created.id!, leftOut };
  }

  if (!saved && !save && options.discardDraft !== true) throw new VersionError('draft-not-saved');
  const held = new Set(card.files.map((file) => folderNameKey(file.name)));
  const blocked = unreadScenarios(document, target).find((file) => held.has(folderNameKey(file)));
  if (blocked !== undefined) {
    const path = `processes/${target.slug}/${blocked}`;
    throw new VersionError('unreadable-scenario', document.problems!.some((p) => p.file === path) ? path : blocked);
  }
  const made = save ? await createVersion(document, read, card.process, { name, createdAt }) : undefined;
  const next = made?.document ?? document;
  const recovered: ProcessDocument = {
    ...target,
    model: {
      ...target.model,
      xml,
      revision: nextRevision(target.model.revision, target.runs.map((run) => run.inputs.modelRevision)),
    },
    scenarios: Object.fromEntries(scenarios),
    scenarioRevisions: Object.fromEntries(
      scenarios.map(([file]) => [
        file,
        nextRevision(
          Object.hasOwn(target.scenarioRevisions, file) ? target.scenarioRevisions[file]! : 0,
          target.runs.filter((run) => run.scenarioName === file).map((run) => run.inputs.scenarioRevision),
        ),
      ]),
    ),
  };
  return {
    // By slug: a repository keeps each process where it is.
    document: withProcesses(next, processesOf(next).map((p) => (p.slug === target.slug ? recovered : p)), {
      repository: next.process !== undefined,
    }),
    process: card.process,
    ...(made === undefined ? {} : { savedAs: made.id }),
    leftOut,
  };
}
