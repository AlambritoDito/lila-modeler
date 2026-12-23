/**
 * The quality records of a `.lila` or a project folder, read (#1297, RM-10 § 7.4): `lila quality list|show` and the MCP
 * tools `list_quality_records` and `get_quality_record`. Thin layers over `qualityList` and
 * `qualityShow` of `@lila-modeler/engine/project`; nothing here writes. A command names a process by
 * its slug; the records store its id.
 */
import { agentToolMessages, type Locale } from '../messages/index.js';
import { isDate } from '../project/catalog-values.js';
import {
  qualityList,
  qualityShow,
  recordModels,
  type QualityList,
  type QualityListOptions,
  type QualityShow,
  type QualityShowOptions,
} from '../project/quality-list.js';
import { RecordError, recordProblemText } from '../project/quality-ops.js';
import { processesOf } from '../project/repository.js';
import { today as localToday } from './exports.js';
import { openReadableProject } from './input.js';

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

async function open(file: string, today: string | undefined, locale: Locale) {
  const day = today ?? localToday();
  if (!isDate(day)) throw new Error(agentToolMessages(locale).kpiBadDate(day));
  const { file: path, document: read, problems } = await openReadableProject(file, { locale });
  // A folder gives what its reader reported beside the document, and the list and the refusals read it there.
  const document = { ...read, problems };
  // #1224: `readVersion` goes here, as the second argument.
  const models = await recordModels(document);
  return { path, document, models, today: day };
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
  return inLocale(locale, () => ({
    file: read.path,
    ...qualityList(read.document, read.models, { ...options, process: slugged ?? process, today: read.today }),
  }));
}

export async function lilaQualityShow(request: LilaQualityShowRequest): Promise<{ readonly file: string } & QualityShow> {
  const locale = request.locale ?? 'en';
  const { file, record, today, ...options } = request;
  const read = await open(file, today, locale);
  return inLocale(locale, () => ({ file: read.path, ...qualityShow(read.document, read.models, record, { ...options, today: read.today }) }));
}
