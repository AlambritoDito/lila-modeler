/**
 * Reading quality records (RM-10, `docs/QUALITY_RECORDS.md` §§ 4.3, 5.1, 5.2, 7.1, 7.4, 7.5; #1293):
 * what each reference resolves to, what a record concerns, what is overdue, the list with its filters
 * and the answer for one record. Read only and without a clock: `today` is an argument, and so are the
 * elements of the models (`recordModels`). The lint of § 9.1 (`catalog-lint.ts`) resolves with the
 * same lookups. Every lookup is a `Map` or a `Set`: ids such as `constructor` are ordinary ones.
 */
import type { ModdleElement } from '../bpmn/moddle.js';
import { readLossless } from '../bpmn/preserve.js';
import { agentToolMessages, type Locale } from '../messages/index.js';
import { isDate } from './catalog-values.js';
import type { CatalogObject } from './catalog.js';
import { personRule, scrubber } from './insights-persons.js';
import {
  QUALITY_SETTINGS_FILE,
  QUALITY_STATES,
  qualityEnabled,
  qualityFieldNames,
  qualityRecordEntry,
  qualityRecordPath,
  recordTargetKey,
  type QualityRecord,
  type RecordTarget,
  type RecordType,
} from './quality.js';
import { RecordError } from './quality-ops.js';
import { processesOf } from './repository.js';
import type { ProjectDocument } from './types.js';
import { readVersion, type ReadVersionFile } from './versions.js';

/** Every id of a model, with the `name` of its element (`''` when it has none). */
type Elements = ReadonlyMap<string, string>;

/** The elements of the models `about` may name (RM-10 § 12). `null` or absent: that model was not read. */
export interface RecordModels {
  /** The working draft of each process, by process id. */
  readonly drafts: ReadonlyMap<string, Elements | null>;
  /** The frozen model of each version, by version id. */
  readonly versions: ReadonlyMap<string, Elements | null>;
}

export interface QualityFilters {
  readonly type?: RecordType | undefined;
  readonly kind?: string | undefined;
  /** A state token; `pending` is the pending state of each type. */
  readonly state?: string | undefined;
  readonly overdue?: boolean | undefined;
  /** A process id, of a process of the repository or one that is gone. */
  readonly process?: string | undefined;
  /** With `process` only. */
  readonly element?: string | undefined;
  /** With `process` only. */
  readonly version?: string | undefined;
  /** `<type>/<id>` of a risk, control, role or document. */
  readonly object?: string | undefined;
  readonly audit?: string | undefined;
  readonly finding?: string | undefined;
}

export interface QualityAnswerOptions {
  readonly today: string;
  /** Print the ids of persons that stand where they do not resolve, and what a parser quotes (§§ 7.5, 11). */
  readonly persons?: boolean | undefined;
  readonly locale?: Locale | undefined;
  /** The most references of the answer (§ 7.5): 50,000, or 1,000 for the MCP server. */
  readonly references?: number | undefined;
}

export interface QualityListOptions extends QualityFilters, QualityAnswerOptions {
  /** The rows of the answer, of those that pass the filters; `total` counts them all. */
  readonly offset?: number | undefined;
  readonly limit?: number | undefined;
}

export interface QualityShowOptions extends QualityAnswerOptions {
  /** The most `linked` rows (§ 7.5): all of them unless given. */
  readonly linked?: number | undefined;
}

/** A reference of a record (§ 7.4). `resolved: null` is an element whose model was not read. */
export interface QualityReference {
  readonly id: string;
  readonly name: string | null;
  readonly resolved: boolean | null;
}

export type QualityTarget =
  | {
      readonly process: QualityReference & { readonly slug?: string };
      readonly version?: QualityReference;
      readonly element?: QualityReference;
    }
  | { readonly object: QualityReference & { readonly type: string } };

export interface QualityRow {
  readonly type: RecordType;
  readonly id: string;
  readonly name: string;
  readonly state: string;
  readonly kind?: string;
  /** The finding through which the row passed a filter. */
  readonly via?: string;
  readonly about?: readonly QualityTarget[];
  readonly aboutNotListed?: number;
  readonly audit?: QualityReference;
  readonly findings?: readonly QualityReference[];
  readonly findingsNotListed?: number;
  readonly owner?: QualityReference;
  readonly evidence?: readonly QualityReference[];
  readonly evidenceNotListed?: number;
  readonly foundOn?: string;
  readonly dueOn?: string;
  readonly overdue: boolean;
  readonly doneOn?: string;
  readonly closedOn?: string;
  readonly verifiedOn?: string;
  readonly effective?: boolean;
}

export interface QualityCounts {
  readonly audits: number;
  readonly findings: number;
  readonly actions: number;
  /** `null` while off. */
  readonly overdue: number | null;
  readonly unreadable: number;
}

/** The answer of § 7.4 without `file`, which the caller knows. */
export interface QualityList {
  readonly enabled: boolean;
  readonly today: string;
  readonly counts: QualityCounts;
  readonly total: number;
  readonly records: readonly QualityRow[];
  readonly unreadable: readonly { readonly file: string; readonly message: string }[];
  readonly unreadableNotListed?: number;
}

export interface QualityDetail extends QualityRow {
  readonly description?: string;
  readonly cause?: string;
  readonly through?: readonly (QualityTarget & { readonly finding: string })[];
  readonly throughNotListed?: number;
}

/** The answer for one record (§ 7.4) without `file`. */
export interface QualityShow {
  readonly today: string;
  readonly record: QualityDetail;
  readonly linked: readonly QualityRow[];
  readonly linkedNotListed?: number;
}

/** The rows of one answer hold at most this many references, unless the caller says (§ 7.5). */
const MAX_REFERENCES = 50_000;
/** The `name` of a reference, and the `message` of an unreadable file (§ 7.5). */
const MAX_TEXT = 200;
/** The unreadable files of one answer (§ 7.5). */
const MAX_UNREADABLE = 100;

const TYPE_ORDER: readonly RecordType[] = ['quality-audit', 'quality-finding', 'quality-action'];

const aboutOf = (record: QualityRecord): readonly RecordTarget[] => record.about ?? [];
/** A field a type does not have is an unknown one there (§ 2.2): only an action has `findingRefs`. */
const findingRefsOf = (record: QualityRecord): readonly string[] =>
  record.type === 'quality-action' ? [...new Set((record.findingRefs as readonly string[] | undefined) ?? [])] : [];
const auditRefOf = (record: QualityRecord): string | undefined =>
  record.type === 'quality-finding' ? (record.auditRef as string | undefined) : undefined;
const isPending = (record: QualityRecord): boolean => record.state === QUALITY_STATES[record.type][0];

/** The entries of `about`, equal ones once (§ 2.2). */
function distinctTargets(targets: readonly RecordTarget[]): RecordTarget[] {
  const seen = new Map<string, RecordTarget>();
  for (const target of targets) {
    const key = recordTargetKey(target);
    if (!seen.has(key)) seen.set(key, target);
  }
  return [...seen.values()];
}

/** Whether `record` is overdue on `today` (§ 4.3): pending, with a `dueOn` before `today`. */
export function isOverdue(record: QualityRecord, today: string): boolean {
  return isPending(record) && record.dueOn !== undefined && today > record.dueOn;
}

/**
 * The ids of every element of the model, those that `annotatableElements` does not walk included (data
 * inputs, event definitions…). The diagram (shapes and edges) is not the model, and neither is what
 * `extensionElements` holds (the ids of attribute definitions, say).
 */
async function elementNames(xml: string): Promise<Elements> {
  const { root } = await readLossless(xml, { readOnly: true });
  const names = new Map<string, string>();
  const open: ModdleElement[] = [root];
  while (open.length > 0) {
    const element = open.pop()!;
    if (typeof element.id === 'string' && !names.has(element.id)) names.set(element.id, typeof element.name === 'string' ? element.name : '');
    // A generic element (a foreign one) has no descriptor of its properties.
    const { properties = [] } = (element.$descriptor ?? {}) as { properties?: readonly { name: string; isReference?: boolean; isVirtual?: boolean }[] };
    for (const property of properties) {
      // A reference points at an element that another property contains.
      if (property.isReference || property.isVirtual || property.name === 'diagrams' || property.name === 'extensionElements') continue;
      for (const child of [(element as unknown as Record<string, unknown>)[property.name]].flat()) {
        if (typeof child === 'object' && child !== null && '$type' in child) open.push(child as ModdleElement);
      }
    }
  }
  return names;
}

/**
 * The elements of the models that the records of `document` name. `versionModel` gives the `model.bpmn`
 * of a version, or `null` when its content cannot be read; without it no version is read. Each model is
 * parsed once, and one that cannot be is `null`. Nothing is read while the records are off.
 */
export async function recordModels(
  document: ProjectDocument,
  versionModel?: (version: string) => Promise<string | null>,
): Promise<RecordModels> {
  const drafts = new Map<string, Elements | null>();
  const versions = new Map<string, Elements | null>();
  if (!qualityEnabled(document)) return { drafts, versions };
  const xml = new Map(processesOf(document).flatMap((p) => (p.id === undefined ? [] : [[p.id, p.model.xml] as const])));
  const cards = new Map((document.versions ?? []).map((card) => [card.id, card.process]));
  const read = (model: string): Promise<Elements | null> => elementNames(model).catch(() => null);
  for (const record of document.qualityRecords ?? []) {
    for (const target of aboutOf(record)) {
      const { process, version, element } = target as { process?: string; version?: string; element?: string };
      if (element === undefined) continue;
      if (version === undefined) {
        const model = xml.get(process!);
        if (model !== undefined && !drafts.has(process!)) drafts.set(process!, await read(model));
      } else if (versionModel !== undefined && cards.get(version) === process && !versions.has(version)) {
        const model = await versionModel(version);
        versions.set(version, model === null ? null : await read(model));
      }
    }
  }
  return { drafts, versions };
}

/**
 * The `versionModel` of `recordModels` over the frozen files: the model of `readVersion` (RM-09 § 2.3).
 * One whose content changed is read as it is, which `W-VERSION-CAMBIADA` says; `null` when a file of the
 * version is missing, the model or another one, or its files cannot be read.
 */
export function versionModelReader(document: ProjectDocument, read: ReadVersionFile): (version: string) => Promise<string | null> {
  return (version) =>
    readVersion(document, read, version).then(
      ({ content }) => content?.model ?? null,
      () => null,
    );
}

/** @internal What the references of the records of `document` resolve against (§ 5.1). */
export function recordLookups(document: ProjectDocument, models: RecordModels) {
  const processes = new Map(processesOf(document).flatMap((p) => (p.id === undefined ? [] : [[p.id, p] as const])));
  const cards = new Map((document.versions ?? []).map((card) => [card.id, card]));
  const objects = new Map<string, CatalogObject>((document.catalog ?? []).map((o) => [`${o.type}/${o.id}`, o]));
  const records = new Map<string, QualityRecord>((document.qualityRecords ?? []).map((r) => [`${r.type}/${r.id}`, r]));

  const object = (type: string, id: string): CatalogObject | undefined => objects.get(`${type}/${id}`);
  /** A risk or a control; another type never resolves. */
  const concerned = (type: string, id: string): CatalogObject | undefined =>
    type === 'risk' || type === 'control' ? object(type, id) : undefined;
  /** The card of the version of `process`: never another one, and never the draft. */
  const version = (process: string, id: string) => {
    const card = cards.get(id);
    return card?.process === process ? card : undefined;
  };
  /** The name of the element in a model that was read: `undefined` when it is not there, `null` when nothing was read. */
  const element = (process: string, versionId: string | undefined, id: string): string | null | undefined => {
    const elements = versionId === undefined ? models.drafts.get(process) : models.versions.get(versionId);
    if (elements === undefined || elements === null) return null;
    return elements.get(id);
  };
  /** The first part of an entry of `about` that does not resolve, as § 9.1 writes it, or `null`. */
  const missingTarget = (target: RecordTarget): string | null => {
    const { process, version: versionId, element: elementId, object: named } = target as {
      process?: string;
      version?: string;
      element?: string;
      object?: { type: string; id: string };
    };
    if (named !== undefined) return concerned(named.type, named.id) === undefined ? `${named.type}/${named.id}` : null;
    if (versionId === undefined || version(process!, versionId) === undefined) {
      // A kept version resolves even when its process is gone.
      if (!processes.has(process!)) return `process ${process}`;
      if (versionId !== undefined) return `version ${versionId}`;
    }
    return elementId !== undefined && element(process!, versionId, elementId) === undefined ? `${elementId} (process ${process})` : null;
  };
  return {
    processes,
    object,
    concerned,
    version,
    element,
    record: (type: RecordType, id: string): QualityRecord | undefined => records.get(`${type}/${id}`),
    missingTarget,
  };
}

/** @internal A name as an answer bounds it (§ 7.5). */
export function cut(text: string): string {
  if (text.length <= MAX_TEXT) return text;
  const points = [...text];
  return points.length <= MAX_TEXT ? text : `${points.slice(0, MAX_TEXT - 1).join('')}…`;
}

/**
 * The reader's `message` without the value of an unknown `formatVersion`, which may be any text of the
 * file and is quoted as a parser quotes (§ 7.5). A number stays: it says which version wrote the file.
 */
function withoutVersionQuote(message: string): string {
  const start = '"formatVersion" ';
  const end = message.lastIndexOf(' is not understood by this version.');
  if (!message.startsWith(start) || end < 0 || /^[-+.0-9e]+$/.test(message.slice(start.length, end))) return message;
  return `${start}…${message.slice(end)}`;
}

/** @internal The rows of one answer: they share the references that are left (§ 7.5). The workbook takes the names whole. */
export function answer(document: ProjectDocument, models: RecordModels, options: QualityAnswerOptions & { readonly wholeNames?: boolean }) {
  const short = options.wholeNames === true ? (text: string): string => text : cut;
  const lookups = recordLookups(document, models);
  const hidden = options.persons === true ? undefined : personRule(document);
  const label = agentToolMessages(options.locale ?? 'en').insightPersonHidden();
  let left = options.references ?? MAX_REFERENCES;

  const printed = (type: string, id: string): string => (hidden?.(type, id) === true ? label : id);
  /** A reference to what has a `name`, or does not resolve: then a person's id in it is left out (§ 11). */
  const reference = (type: string, id: string, name: string | undefined): QualityReference =>
    name === undefined ? { id: printed(type, id), name: null, resolved: false } : { id, name: short(name), resolved: true };
  const recordReference = (type: RecordType, id: string): QualityReference => reference(type, id, lookups.record(type, id)?.name);
  const objectReference = (type: string, id: string): QualityReference => reference(type, id, lookups.object(type, id)?.name);

  const target = (entry: RecordTarget): QualityTarget => {
    const { process, version, element, object } = entry as {
      process?: string;
      version?: string;
      element?: string;
      object?: { type: string; id: string };
    };
    if (object !== undefined) {
      const name = lookups.concerned(object.type, object.id)?.name;
      // As a map target (`targetPrinter`): a person's is left out, and else no object has the type '', so the id decides.
      const shown =
        name === undefined && object.type === 'person' && hidden !== undefined
          ? { id: label, name: null, resolved: false }
          : reference('', object.id, name);
      return { object: { ...shown, type: object.type } };
    }
    const found = lookups.processes.get(process!);
    const card = version === undefined ? undefined : lookups.version(process!, version);
    const inModel = (id: string): QualityReference => {
      // Without its process, or its version, there is no model to look in.
      const here = version === undefined ? found !== undefined : card !== undefined;
      const at = here ? lookups.element(process!, version, id) : undefined;
      // Not found or not read, it may be a person's id.
      if (at === undefined || at === null) return { id: printed('', id), name: null, resolved: at === null ? null : false };
      return { id, name: at === '' ? null : short(at), resolved: true };
    };
    return {
      process: { ...reference('process', process!, found?.name), ...(found === undefined ? {} : { slug: found.slug }) },
      ...(version === undefined ? {} : { version: reference('version', version, card?.name) }),
      ...(element === undefined ? {} : { element: inModel(element) }),
    };
  };

  /** `member` with as many entries of `list` as references are left, and how many are not listed. */
  const listed = <T, R>(member: string, list: readonly T[], build: (item: T) => R): Record<string, unknown> => {
    if (list.length === 0) return {};
    const count = Math.max(0, Math.min(list.length, left));
    left -= count;
    const rest = list.length - count;
    return { [member]: list.slice(0, count).map(build), ...(rest === 0 ? {} : { [`${member}NotListed`]: rest }) };
  };

  const row = (record: QualityRecord, via?: string): QualityRow => {
    const has = new Set(qualityFieldNames(record.type));
    const own = (field: string): Record<string, unknown> =>
      has.has(field) && record[field] !== undefined ? { [field]: record[field] } : {};
    const audit = auditRefOf(record);
    return {
      type: record.type,
      id: record.id,
      name: record.name,
      state: record.state,
      ...own('kind'),
      ...(via === undefined ? {} : { via }),
      ...listed('about', distinctTargets(aboutOf(record)), target),
      ...(audit === undefined ? {} : { audit: recordReference('quality-audit', audit) }),
      ...listed('findings', findingRefsOf(record), (id) => recordReference('quality-finding', id)),
      ...(record.ownerRef === undefined ? {} : { owner: objectReference('role', record.ownerRef) }),
      ...listed('evidence', [...new Set(record.evidenceRefs ?? [])], (id) => objectReference('document', id)),
      ...own('foundOn'),
      ...own('dueOn'),
      overdue: isOverdue(record, options.today),
      ...own('doneOn'),
      ...own('closedOn'),
      ...own('verifiedOn'),
      ...own('effective'),
    } as unknown as QualityRow;
  };

  return { lookups, row, target, listed };
}

/** The day a record stopped being pending: the newest of its dates (§ 7.1). */
function finishedOn(record: QualityRecord): string | undefined {
  const has = qualityFieldNames(record.type);
  return ['doneOn', 'closedOn', 'verifiedOn']
    .flatMap((field) => (has.includes(field) && record[field] !== undefined ? [record[field] as string] : []))
    .sort()
    .at(-1);
}

/** The records in the order of § 7.1. */
function inListOrder(records: readonly QualityRecord[]): QualityRecord[] {
  const keyed = records.map((record) => {
    const pending = isPending(record);
    return { record, pending, date: pending ? record.dueOn : finishedOn(record), rank: TYPE_ORDER.indexOf(record.type) };
  });
  keyed.sort((a, b) => {
    if (a.pending !== b.pending) return a.pending ? -1 : 1;
    if (a.date !== b.date) {
      // Without a date, last; pending ones the earliest first, the others the newest first.
      if (a.date === undefined || b.date === undefined) return a.date === undefined ? 1 : -1;
      return a.date < b.date === a.pending ? -1 : 1;
    }
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0;
  });
  return keyed.map((k) => k.record);
}

function refuseInvalid(field: string): never {
  throw new RecordError({ reason: 'invalid', field });
}

/** The records that pass the filters (§ 7.1), each with `via` when only a finding made it pass. */
function filtered(
  records: readonly QualityRecord[],
  lookups: ReturnType<typeof recordLookups>,
  options: QualityListOptions,
): { record: QualityRecord; via?: string }[] {
  const { type, kind, state, overdue, process, element, version, object, audit, finding, today } = options;
  // `no-record` goes before `invalid` (§ 9.2).
  for (const [wanted, id] of [['quality-audit', audit], ['quality-finding', finding]] as const) {
    if (id !== undefined && lookups.record(wanted, id) === undefined) throw new RecordError({ reason: 'no-record', id });
  }
  if (type !== undefined && !TYPE_ORDER.includes(type)) refuseInvalid('type');
  if (process === undefined && element !== undefined) refuseInvalid('element');
  if (process === undefined && version !== undefined) refuseInvalid('version');

  /** The filters of what a record concerns (§ 5.2), each with what it found in the findings it looked at. */
  const concerns: { passes: (targets: readonly RecordTarget[]) => boolean; findings: Map<string, boolean> }[] = [];
  const concern = (matches: (target: Readonly<Record<string, unknown>>) => boolean): void => {
    concerns.push({ passes: (targets) => targets.some((t) => matches(t as Readonly<Record<string, unknown>>)), findings: new Map() });
  };
  if (process !== undefined) {
    concern((t) => t.process === process && (element === undefined || t.element === element) && (version === undefined || t.version === version));
  }
  let named: (record: QualityRecord) => boolean = () => true;
  if (object !== undefined) {
    const at = object.indexOf('/');
    if (at < 0) refuseInvalid('object');
    const [objectType, id] = [object.slice(0, at), object.slice(at + 1)];
    if (objectType === 'risk' || objectType === 'control') {
      concern((t) => {
        const found = t.object as { type: string; id: string } | undefined;
        return found?.type === objectType && found.id === id;
      });
    } else if (objectType === 'role') named = (record) => record.ownerRef === id;
    else if (objectType === 'document') named = (record) => record.evidenceRefs?.includes(id) === true;
    else named = () => false;
  }

  const ofAudit = (id: string): boolean => {
    const found = lookups.record('quality-finding', id);
    return found !== undefined && auditRefOf(found) === audit;
  };

  return records.flatMap((record) => {
    if (type !== undefined && record.type !== type) return [];
    if (kind !== undefined && (record.type === 'quality-audit' || record.kind !== kind)) return [];
    if (state !== undefined && !(state === 'pending' ? isPending(record) : record.state === state)) return [];
    if (overdue === true && !isOverdue(record, today)) return [];
    const refs = findingRefsOf(record);
    if (audit !== undefined && !(record.type === 'quality-audit' && record.id === audit) && auditRefOf(record) !== audit && !refs.some(ofAudit)) return [];
    if (finding !== undefined && !(record.type === 'quality-finding' && record.id === finding) && !refs.includes(finding)) return [];
    if (!named(record)) return [];
    let through = Infinity;
    for (const { passes, findings } of concerns) {
      if (passes(aboutOf(record))) continue;
      const at = refs.findIndex((id) => {
        let found = findings.get(id);
        if (found === undefined) {
          const referred = lookups.record('quality-finding', id);
          findings.set(id, (found = referred !== undefined && passes(aboutOf(referred))));
        }
        return found;
      });
      if (at < 0) return [];
      through = Math.min(through, at);
    }
    return [through === Infinity ? { record } : { record, via: refs[through]! }];
  });
}

/** @internal The excluded record files (§ 2.4), by file. */
export function unreadableFiles(document: ProjectDocument): { file: string; message: string }[] {
  const byFile = new Map<string, string>();
  for (const { file, message } of document.problems ?? []) {
    if (file !== undefined && qualityRecordEntry(file) !== null && !byFile.has(file)) byFile.set(file, message);
  }
  return [...byFile].sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, message]) => ({ file, message }));
}

/** @internal An excluded file with its `message` as an answer or the workbook prints it (§ 7.5). */
export function unreadablePrinter(document: ProjectDocument, options: QualityAnswerOptions) {
  const scrub = scrubber(document, options.persons, options.locale);
  return ({ file, message }: { readonly file: string; readonly message: string }): { file: string; message: string } => ({
    file,
    message: cut(scrub(options.persons === true ? message : withoutVersionQuote(message))),
  });
}

/** A number of rows: a whole one, zero or more. */
function checkRows(field: string, rows: number | undefined): void {
  if (rows !== undefined && (!Number.isInteger(rows) || rows < 0)) refuseInvalid(field);
}

/** @internal */
export function checkToday(today: string): void {
  if (!isDate(today)) throw new RangeError(`"today" must be a date (YYYY-MM-DD), not ${JSON.stringify(today)}.`);
}

/**
 * The list of the quality records (§§ 7.1, 7.4), the only one. While off it gives the numbers and no
 * content (§ 7.5), whatever the filters say. `models` comes from `recordModels`.
 */
export function qualityList(document: ProjectDocument, models: RecordModels, options: QualityListOptions): QualityList {
  const { today } = options;
  checkToday(today);
  const enabled = qualityEnabled(document);
  const records = document.qualityRecords ?? [];
  const excluded = unreadableFiles(document);
  const count = (type: RecordType): number => records.filter((r) => r.type === type).length;
  const counts: QualityCounts = {
    audits: count('quality-audit'),
    findings: count('quality-finding'),
    actions: count('quality-action'),
    overdue: enabled ? records.filter((r) => isOverdue(r, today)).length : null,
    unreadable: excluded.length,
  };
  const notListed = (rest: number) => (rest > 0 ? { unreadableNotListed: rest } : {});
  if (!enabled) return { enabled, today, counts, total: 0, records: [], unreadable: [], ...notListed(excluded.length) };

  const { lookups, row } = answer(document, models, options);
  const passed = new Map(filtered(records, lookups, options).map((p) => [p.record, p.via]));
  const ordered = inListOrder([...passed.keys()]);
  checkRows('offset', options.offset);
  checkRows('limit', options.limit);
  const offset = options.offset ?? 0;
  const page = ordered.slice(offset, options.limit === undefined ? undefined : offset + options.limit);
  return {
    enabled,
    today,
    counts,
    total: ordered.length,
    records: page.map((record) => row(record, passed.get(record))),
    unreadable: excluded.slice(0, MAX_UNREADABLE).map(unreadablePrinter(document, options)),
    ...notListed(excluded.length - MAX_UNREADABLE),
  };
}

/** @internal The first two refusals of § 9.2, of what gives the content of records. */
export function refuseHidden(document: ProjectDocument): void {
  if (document.problems?.some((p) => p.file === QUALITY_SETTINGS_FILE) === true) throw new RecordError({ reason: 'settings-unreadable' });
  if (!qualityEnabled(document)) throw new RecordError({ reason: 'off' });
}

/** The record that `ref`, `<id>` or `<type>/<id>`, names, or the refusal of § 9.2 that applies first. */
function named(document: ProjectDocument, ref: string): QualityRecord {
  refuseHidden(document);
  const at = ref.indexOf('/');
  const [type, id] = at < 0 ? [undefined, ref] : [ref.slice(0, at), ref.slice(at + 1)];
  const is = (name: string, of: string): boolean => name === id && (type === undefined || type === of);
  const broken = unreadableFiles(document).find(({ file }) => {
    const entry = qualityRecordEntry(file)!;
    return is(entry.name, entry.type);
  });
  if (broken !== undefined) throw new RecordError({ reason: 'unreadable', file: broken.file });
  const found = (document.qualityRecords ?? []).filter((r) => is(r.id, r.type));
  if (found.length === 0) throw new RecordError({ reason: 'no-record', id: ref });
  if (found.length > 1) throw new RecordError({ reason: 'ambiguous-id', id, types: found.map((r) => r.type) });
  return found[0]!;
}

/**
 * The answer for one record (§ 7.4): its row with `description`, `cause` and `through`, and the rows of
 * the findings of an audit or the actions of a finding. Refused while off.
 */
export function qualityShow(document: ProjectDocument, models: RecordModels, ref: string, options: QualityShowOptions): QualityShow {
  checkToday(options.today);
  const record = named(document, ref);
  checkRows('linked', options.linked);
  const { lookups, row, target, listed } = answer(document, models, options);
  const own = row(record);
  const first = new Map<string, { entry: RecordTarget; finding: string }>();
  for (const finding of findingRefsOf(record)) {
    const referred = lookups.record('quality-finding', finding);
    for (const entry of referred === undefined ? [] : aboutOf(referred)) {
      const key = recordTargetKey(entry);
      if (!first.has(key)) first.set(key, { entry, finding });
    }
  }
  const detail = {
    ...own,
    ...(record.description === undefined ? {} : { description: record.description }),
    ...(record.type === 'quality-finding' && record.cause !== undefined ? { cause: record.cause as string } : {}),
    ...listed('through', [...first.values()], ({ entry, finding }) => ({ ...target(entry), finding })),
  } as QualityDetail;
  const linked = inListOrder(
    (document.qualityRecords ?? []).filter((r) =>
      record.type === 'quality-audit' ? auditRefOf(r) === record.id : record.type === 'quality-finding' && findingRefsOf(r).includes(record.id),
    ),
  );
  const shown = linked.slice(0, options.linked ?? linked.length);
  return {
    today: options.today,
    record: detail,
    linked: shown.map((r) => row(r)),
    ...(linked.length > shown.length ? { linkedNotListed: linked.length - shown.length } : {}),
  };
}

/** @internal The entry of each record with the record, by entry name. */
export function recordsByFile(document: ProjectDocument): [string, QualityRecord][] {
  return (document.qualityRecords ?? [])
    .map((record): [string, QualityRecord] => [qualityRecordPath(record), record])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}
