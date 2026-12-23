/**
 * The quality records of a `.lila`, read (#1297, RM-10 § 7.4): `lila quality list|show|export` and the
 * MCP tools `list_quality_records`, `get_quality_record` and `export_quality_records` (#1298). Thin
 * layers over `qualityList`, `qualityShow` and `qualityWorkbook` of `@lila-modeler/engine/project`;
 * nothing here writes. A command names a process by its slug; the records store its id. A project
 * folder is refused (§ 7.4).
 */
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { agentToolMessages, messages, type Locale } from '../messages/index.js';
import { isDate } from '../project/catalog-values.js';
import {
  qualityList,
  qualityShow,
  recordModels,
  unreadableFiles,
  type QualityList,
  type QualityListOptions,
  type QualityShow,
  type QualityShowOptions,
  type RecordModels,
  versionModelReader,
} from '../project/quality-list.js';
import { qualityUses, type DeletedTargets } from '../project/quality.js';
import { RecordError, recordProblemText } from '../project/quality-ops.js';
import { qualityWorkbook, type QualityLeftOut, type QualityLossy } from '../project/quality-sheets.js';
import { processesOf } from '../project/repository.js';
import type { ProjectDocument } from '../project/types.js';
import { workbook } from '../xlsx.js';
import type { ReadVersionFile } from '../project/versions.js';
import { today as localToday } from './exports.js';
import { openLilaProject } from './input.js';
import { isLilaPath } from './paths.js';

/** The options of `qualityList` but `today`, optional here, and `process`, a slug or the id of a process that is gone. */
export interface LilaQualityListRequest extends Omit<QualityListOptions, 'today'> {
  readonly file: string;
  readonly today?: string | undefined;
}

export interface LilaQualityShowRequest extends Omit<QualityShowOptions, 'today'> {
  readonly file: string;
  /** `<id>` or `<type>/<id>`. */
  readonly record: string;
  readonly today?: string | undefined;
}

/** The numbers of § 5.3 in the answer of a delete: each member only when it is not 0, and no name or id of a record. */
export interface DeleteQualityNumbers {
  readonly qualityUses?: number;
  readonly unreadableRecords?: number;
}

export function deleteQualityNumbers(document: ProjectDocument, deleted: DeletedTargets): DeleteQualityNumbers {
  const { qualityUses: uses, unreadableRecords: unread } = qualityUses(document, deleted);
  return { ...(uses === 0 ? {} : { qualityUses: uses }), ...(unread === 0 ? {} : { unreadableRecords: unread }) };
}

/** The lines a person reads for those numbers. */
export function deleteQualityLines({ qualityUses: uses, unreadableRecords: unread }: DeleteQualityNumbers, locale: Locale): string[] {
  const T = agentToolMessages(locale);
  return [...(uses === undefined ? [] : [T.qualityNamedBy(uses)]), ...(unread === undefined ? [] : [T.qualityUnreadRecords(unread)])];
}

async function open(file: string, today: string | undefined, locale: Locale) {
  const given = resolve(file).replaceAll('\\', '/');
  if (!isLilaPath(given) || (existsSync(given) && statSync(given).isDirectory())) throw new Error(messages(locale).cli.processNotLila(given));
  const day = today ?? localToday();
  if (!isDate(day)) throw new Error(agentToolMessages(locale).kpiBadDate(day));
  const { file: path, document, processes } = await openLilaProject(file, { locale });
  // Any process carries the reader of the whole archive's frozen files.
  return { path, document, today: day, readVersionFile: processes[0]!.readVersionFile };
}

/** For the first reading of an answer, which says what it prints: filters and order use no model (§ 7.1). */
const UNREAD: RecordModels = { drafts: new Map(), versions: new Map() };

/** The models of the records an answer prints, so no other draft or saved version is read. */
function modelsOf(
  { document, readVersionFile }: { readonly document: ProjectDocument; readonly readVersionFile: ReadVersionFile },
  printed: readonly { readonly type: string; readonly id: string }[],
): Promise<RecordModels> {
  const keys = new Set(printed.map(({ type, id }) => `${type}/${id}`));
  const qualityRecords = (document.qualityRecords ?? []).filter(({ type, id }) => keys.has(`${type}/${id}`));
  return recordModels({ ...document, qualityRecords }, versionModelReader(document, readVersionFile));
}

/** A refusal of § 9.2 in the language of the call; anything else as it is. */
function inLocale<T>(locale: Locale, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof RecordError)) throw error;
    throw new Error(recordProblemText(error.problem, locale));
  }
}

export async function lilaQualityList(request: LilaQualityListRequest): Promise<{ readonly file: string } & QualityList> {
  const locale = request.locale ?? 'en';
  const { file, today, process, ...options } = request;
  const read = await open(file, today, locale);
  const slugged = process === undefined ? undefined : processesOf(read.document).find((p) => p.slug === process)?.id;
  const list = (models: RecordModels): QualityList =>
    inLocale(locale, () => qualityList(read.document, models, { ...options, process: slugged ?? process, today: read.today }));
  const models = await modelsOf(read, list(UNREAD).records);
  return { file: read.path, ...list(models) };
}

export async function lilaQualityShow(request: LilaQualityShowRequest): Promise<{ readonly file: string } & QualityShow> {
  const locale = request.locale ?? 'en';
  const { file, record, today, ...options } = request;
  const read = await open(file, today, locale);
  const show = (models: RecordModels): QualityShow =>
    inLocale(locale, () => qualityShow(read.document, models, record, { ...options, today: read.today }));
  const unread = show(UNREAD);
  // `through` comes from the findings of an action.
  const own = read.document.qualityRecords!.find((r) => r.type === unread.record.type && r.id === unread.record.id)!;
  const findings = own.type === 'quality-action' ? ((own.findingRefs as readonly string[] | undefined) ?? []) : [];
  const models = await modelsOf(read, [unread.record, ...unread.linked, ...findings.map((id) => ({ type: 'quality-finding', id }))]);
  return { file: read.path, ...show(models) };
}

/** The entries of `leftOut`, and of `lossy`, an answer holds (§ 7.5). */
const MAX_LISTED = 100;

export interface LilaQualityExportRequest {
  readonly file: string;
  readonly today?: string | undefined;
  readonly persons?: boolean | undefined;
  readonly locale?: Locale | undefined;
}

export interface LilaQualityExport {
  /** The `.lila` that was read. */
  readonly file: string;
  readonly today: string;
  /** The workbook; the caller writes it. */
  readonly data: Uint8Array;
  /** The records that have a row. */
  readonly rows: number;
  readonly leftOut: readonly QualityLeftOut[];
  readonly leftOutNotListed?: number;
  /** Cells whose text lost characters a workbook cannot hold (RM-03 § 10); absent when none did. */
  readonly lossy?: readonly QualityLossy[];
  readonly lossyNotListed?: number;
  /** How many record files were excluded. */
  readonly unreadable: number;
}

/** The workbook of § 7.3 of the quality records of a project. Writes nothing. */
export async function lilaQualityExport(request: LilaQualityExportRequest): Promise<LilaQualityExport> {
  const locale = request.locale ?? 'en';
  const read = await open(request.file, request.today, locale);
  // The workbook prints every record.
  const models = await modelsOf(read, read.document.qualityRecords ?? []);
  const { sheets, leftOut, lossy } = inLocale(locale, () =>
    qualityWorkbook(read.document, models, { today: read.today, persons: request.persons, locale }),
  );
  const rows = sheets.reduce((n, sheet) => (sheet.name.startsWith('quality-') ? n + sheet.rows.length : n), 0);
  return {
    file: read.path,
    today: read.today,
    data: workbook(sheets),
    rows,
    leftOut: leftOut.slice(0, MAX_LISTED),
    ...(leftOut.length > MAX_LISTED ? { leftOutNotListed: leftOut.length - MAX_LISTED } : {}),
    unreadable: unreadableFiles(read.document).length,
    ...(lossy.length > 0 ? { lossy: lossy.slice(0, MAX_LISTED) } : {}),
    ...(lossy.length > MAX_LISTED ? { lossyNotListed: lossy.length - MAX_LISTED } : {}),
  };
}
