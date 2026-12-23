/**
 * Creating a version of a process, giving it a state and deleting it (RM-09, ADR-042, `docs/VERSIONS.md`
 * §§ 3.1, 3.3, 4.2, 10). Pure functions over the document: no clock, the caller passes the instant and
 * the day; nothing is written until the next save. Refusals are those of § 9, the first that applies.
 */
import { processesOf } from './repository.js';
import { JSON_DEPTH, JSON_SMALL } from './json-bounds.js';
import { archiveSize, folderNameKey, MAX_SEGMENT_BYTES, packedEntry } from './lila.js';
import { isDate } from './catalog-values.js';
import type { ProcessDocument, ProjectDocument } from './types.js';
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
  const texts: [string, string][] = [
    ['model.bpmn', process.model.xml],
    // As every writer of a project writes a scenario.
    ...names.map((name): [string, string] => [name, `${JSON.stringify(process.scenarios[name], null, 2)}\n`]),
  ];
  const files = texts.map(([name, text]) => {
    const normalized = encoder.encode(text.replaceAll('\r\n', '\n'));
    return { name, size: normalized.length, sha256: sha256(normalized) };
  });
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

/** The document without version `id` (§ 3.3). A released one is refused: archive it first. */
export function deleteVersion(document: ProjectDocument, id: string): ProjectDocument {
  if (versionCardOf(document, id).state === 'released') throw new VersionError('released');
  const { versions, versionContents, ...rest } = document;
  const cards = versions!.filter((card) => card.id !== id);
  // `fromEntries` defines own properties: a version may be called `constructor`.
  const contents = Object.entries(versionContents ?? {}).filter(([held]) => held !== id);
  return {
    ...rest,
    ...(cards.length === 0 ? {} : { versions: cards }),
    ...(contents.length === 0 ? {} : { versionContents: Object.fromEntries(contents) }),
  };
}
