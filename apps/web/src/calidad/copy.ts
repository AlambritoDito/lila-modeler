/**
 * The two things of the quality records that leave the app as a file (#1309, RM-10 §§ 7.3 and 8.2):
 * the copy of the project without them and their workbook. Both are the engine's own, so they give
 * what `lila project copy --without-records` and `lila quality export` give for the saved file. Pure:
 * no React and no DOM, so the desktop's main process can run the copy too.
 */
import type { Locale } from '@lila-modeler/engine/messages';
import {
  attachmentIndexOf,
  copyLilaEntries,
  decodeLilaArchive,
  encodeLila,
  evidenceOf,
  filesOnlyOf,
  isUnderQuality,
  qualityWorkbook,
  recordModels,
  versionFileReader,
  versionModelReader,
  type Evidence,
  type LilaPreserved,
  type ProjectDocument,
  type QualityWorkbook,
  type ReadVersionFile,
} from '@lila-modeler/engine/project';
import { workbook } from '@lila-modeler/engine/xlsx';

/**
 * Whether the project holds one of the four names (RM-10 § 8.2), on or off: the condition of *Save a
 * copy without quality records…*. Cheap enough for a menu that is drawn again.
 */
export function holdsQualityData(document: ProjectDocument, kept?: LilaPreserved | null): boolean {
  return (
    document.quality !== undefined ||
    (document.qualityRecords?.length ?? 0) > 0 ||
    // An excluded or foreign file: opening names it, and where the app holds the kept entries it is there.
    (document.problems ?? []).some(({ file }) => file !== undefined && isUnderQuality(file)) ||
    Object.keys(kept?.entries ?? {}).some(isUnderQuality)
  );
}

export interface CopyWithoutRecordsResult {
  /** The `.lila` of the copy. */
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** What the copy holds, by entry name. */
  readonly entries: Readonly<Record<string, Uint8Array>>;
  readonly recordsLeftOut: number;
  /** The evidence documents, whether or not they were left out. */
  readonly evidence: Evidence;
  /** The name of each document of `evidence` that could be read, by id. */
  readonly names: ReadonlyMap<string, string>;
  /** How many attached files in the copy no document refers to. */
  readonly unreferencedAttachments: number;
}

/**
 * The copy of § 8.2 of `document` as a save would write it now, unsaved changes included, with what
 * `kept` holds beside it: the steps of `copyLilaProject` of `@lila-modeler/engine/project-fs`, without
 * its disk. `document` and `kept` are only read.
 */
export async function copyWithoutRecords(
  document: ProjectDocument,
  kept: LilaPreserved | null,
  { withoutEvidence = false }: { readonly withoutEvidence?: boolean } = {},
): Promise<CopyWithoutRecordsResult> {
  const saved = encodeLila(document, kept);
  const { document: read, preserved } = decodeLilaArchive(saved);
  const evidence = await evidenceOf(read, versionFileReader(preserved), preserved.entries);
  const leftOut = new Set(withoutEvidence ? evidence.only : []);
  const copied: ProjectDocument =
    leftOut.size === 0 ? read : { ...read, catalog: read.catalog!.filter((o) => o.type !== 'document' || !leftOut.has(o.id)) };
  const without =
    leftOut.size === 0 ? [] : [...Array.from(leftOut, (id) => `catalog/document/${id}.json`), ...filesOnlyOf(read, copied, preserved)];
  const copy = copyLilaEntries(saved, { withoutRecords: true, without });
  return {
    bytes: copy.bytes,
    entries: copy.entries,
    recordsLeftOut: copy.recordsLeftOut,
    evidence,
    names: new Map((read.catalog ?? []).filter((o) => o.type === 'document').map((o) => [o.id, o.name])),
    unreferencedAttachments: attachmentIndexOf(copied, { ...preserved, entries: copy.entries }).unreferenced.length,
  };
}

/** The workbook of § 7.3 of `document`, as `lila quality export` writes it. Refused while off (§ 9.2). */
export async function exportWorkbook(
  document: ProjectDocument,
  read: ReadVersionFile,
  today: string,
  locale: Locale,
): Promise<Pick<QualityWorkbook, 'leftOut' | 'lossy'> & { readonly data: Uint8Array }> {
  const models = await recordModels(document, versionModelReader(document, read));
  const { sheets, leftOut, lossy } = qualityWorkbook(document, models, { today, locale });
  return { data: workbook(sheets), leftOut, lossy };
}
