/**
 * Attachments of a `.lila` for the CLI (RM-04 § 6, § 14.2, § 15): attach, detach, extract one, list
 * and verify, and remove the unreferenced ones. The rules are `project/attachments.ts`'s and the
 * writer's; this is the disk half. The MCP server uses none of it but the summary: it takes no path
 * to attach and returns no bytes (§ 15).
 */
import { createHash } from 'node:crypto';
import { constants, existsSync, mkdirSync, statSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

import { agentToolMessages, messages } from '../messages/index.js';
import {
  asVersion3,
  AttachmentError,
  attachFile,
  attachmentOf,
  checkNewAttachment,
  copyLilaEntries,
  detachFile,
  evidenceOf,
  folderNameKey,
  getCatalogObject,
  isAttachmentEntry,
  limitsOf,
  referredEntries,
  safeExportName,
  sha256Hex,
  unsupportedLilaVersion,
  upgradesToVersion3,
  verifyAttachment,
} from '../project/index.js';
import type { AttachmentIndex, Evidence, LilaPreserved, ProjectDocument } from '../project/index.js';
import { noteDamagedCarried } from './damaged-carried.js';
import { guarded, writeOperation, type LilaCatalogTarget, type LilaCatalogWrite } from './catalog.js';
import { assertExportTarget, stageExportFile, writeExportFile } from './exports.js';
import { lilaWriteError, openLilaProject, writeLilaProject } from './input.js';
import { errorCode } from './lock.js';
import { asProjectIOError, assertWritable, attachmentIndexOf, NewerLilaError, planLilaWrite, readLilaBytes, withLilaLock } from './lilaFile.js';
import { isLilaPath } from './paths.js';
import { LeftoverError, ProjectIOError, writeReport } from './projectIO.js';

export interface LilaAttachmentSummary {
  /** The entries of § 2.2 the file holds, unreferenced ones included. */
  readonly count: number;
  /** What they count against `repositoryBytes`. */
  readonly bytes: number;
  /** Documents whose file is not in this copy. */
  readonly missing: number;
  /** Entries nothing refers to. */
  readonly unreferenced: number;
}

/** The numbers of `project show`, or `undefined` for a repository that has nothing to say (§ 13). */
export function attachmentSummaryOf(document: ProjectDocument, preserved: LilaPreserved): LilaAttachmentSummary | undefined {
  const names = Object.keys(preserved.entries);
  if (!names.some((name) => name.startsWith('attachments/')) && !document.catalog?.some((o) => o['attachment'] !== undefined)) {
    return undefined;
  }
  const index = attachmentIndexOf(document, preserved);
  return {
    count: names.filter(isAttachmentEntry).length,
    bytes: index.bytes,
    missing: [...index.documents.values()].filter(({ state }) => state === 'missing').length,
    unreferenced: index.unreferenced.length,
  };
}

/**
 * The file a user gave to attach, opened once and without blocking on a FIFO: a regular file, or
 * `unreadable`. A symlink is followed, and the name is the link's own. The checks of § 6.1 come
 * before the content is read, and the limit holds again on the bytes really read.
 */
async function readSource(path: string, document: ProjectDocument): Promise<{ name: string; bytes: Uint8Array }> {
  const name = basename(path);
  const unreadable = (error: unknown): never => {
    throw error instanceof AttachmentError ? error : new AttachmentError({ reason: 'unreadable' });
  };
  // `O_NONBLOCK` is not defined on Windows, which has no FIFO among its files.
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(unreadable);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new AttachmentError({ reason: 'unreadable' });
    checkNewAttachment(document, [], { name, size: info.size });
    const chunks: Buffer[] = [];
    let size = 0;
    // `end` is inclusive: one byte past the limit is enough to tell, whatever the file has grown to.
    const stream = handle.createReadStream({ autoClose: false, start: 0, end: limitsOf(document).attachmentBytes });
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      chunks.push(chunk);
      size += chunk.length;
    }
    checkNewAttachment(document, [], { name, size });
    return { name, bytes: Buffer.concat(chunks) };
  } catch (error) {
    return unreadable(error);
  } finally {
    await handle.close();
  }
}

/** `lila catalog attach`: the file at `path` becomes the file of the document `id`. */
export async function attachLilaFile(
  request: LilaCatalogTarget & {
    readonly id: string;
    readonly baseRevision: number;
    readonly path: string;
    readonly dryRun?: boolean | undefined;
    readonly dropEvidence?: boolean | undefined;
  },
): Promise<LilaCatalogWrite> {
  const { id, baseRevision, path, dropEvidence } = request;
  const staged = new Map<string, Uint8Array>();
  const { write, report } = await writeOperation(
    request,
    async (document, preserved) => {
      const { name, bytes } = await readSource(path, document);
      const entries = Object.keys(preserved.entries).map((file) => ({ file, size: preserved.entries[file]!.length }));
      const result = attachFile(document, entries, { id, baseRevision, name, size: bytes.length, sha256: await sha256Hex(bytes), dropEvidence });
      staged.set(result.entry.file, bytes);
      return result;
    },
    staged,
  );
  return { ...write, attachmentsWritten: report.attachmentsWritten, attachmentsRemoved: report.attachmentsRemoved };
}

/** `lila catalog detach`: removes the field; the save removes the entry when § 4.3 allows. */
export async function detachLilaFile(
  request: LilaCatalogTarget & { readonly id: string; readonly baseRevision: number; readonly dryRun?: boolean | undefined; readonly dropEvidence?: boolean | undefined },
): Promise<LilaCatalogWrite> {
  const { id, baseRevision, dropEvidence } = request;
  const { write, report } = await writeOperation(request, async (document) => detachFile(document, { id, baseRevision, dropEvidence }));
  return { ...write, attachmentsWritten: report.attachmentsWritten, attachmentsRemoved: report.attachmentsRemoved };
}

/**
 * `lila catalog extract`: the file of the document `id`, verified, written to `out` (inside it under
 * `safeExportName` when it is a folder). Refused before anything is created; an existing file needs
 * `overwrite`, and the `.lila` itself is never a destination (§ 15).
 */
export async function extractLilaAttachment(
  request: LilaCatalogTarget & { readonly id: string; readonly out: string; readonly overwrite?: boolean | undefined },
): Promise<{ readonly file: string; readonly bytes: number }> {
  const { id, out, overwrite } = request;
  const locale = request.locale ?? 'en';
  const project = await openLilaProject(request.file, { locale });
  const { ref, bytes } = await guarded(project.file, locale, async () => {
    const object = project.document.catalog?.find((o) => o.type === 'document' && o.id === id) ?? getCatalogObject(project.document, { id });
    if (object.type !== 'document') throw new AttachmentError({ reason: 'not-a-document' });
    if (object['attachment'] === undefined) throw new AttachmentError({ reason: 'no-attachment' });
    const ref = attachmentOf(object);
    if (ref === null) throw new AttachmentError({ reason: 'invalid' });
    // The entries have no prototype, and `ref.file` is a name of the grammar.
    const bytes = project.preserved.entries[ref.file];
    if (bytes === undefined) throw new AttachmentError({ reason: 'missing' });
    await verifyAttachment(ref, bytes);
    return { ref, bytes };
  });
  const target = existsSync(out) && statSync(out).isDirectory() ? join(out, safeExportName(ref.name, ref.file)) : out;
  return { file: writeExportFile(target, bytes, { overwrite, source: project.file, locale }), bytes: bytes.length };
}

export type LilaAttachmentList = AttachmentIndex & {
  readonly file: string;
  /** The ids of the documents whose entry is not what they declare: by size, and with `verify` by hash. */
  readonly damaged: readonly string[];
};

/** `lila catalog attachments`: the index of the file; `verify` also hashes what documents refer to. */
export async function lilaAttachmentList(request: LilaCatalogTarget & { readonly verify?: boolean | undefined }): Promise<LilaAttachmentList> {
  const project = await openLilaProject(request.file, { locale: request.locale });
  const index = attachmentIndexOf(project.document, project.preserved);
  const hashes = new Map<string, string>(); // each entry once, however many documents share it
  const damaged: string[] = [];
  for (const [id, { ref, state }] of index.documents) {
    let bad = state === 'damaged';
    if (request.verify === true && state === 'present') {
      const hash = hashes.get(ref!.file) ?? (await sha256Hex(project.preserved.entries[ref!.file]!));
      hashes.set(ref!.file, hash);
      bad = hash !== ref!.sha256;
    }
    if (bad) damaged.push(id);
  }
  return { ...index, file: project.file, damaged };
}

/** `lila catalog attachments --prune`: removes the entries nothing refers to (§ 4.3), and only those. */
export async function pruneLilaAttachments(target: LilaCatalogTarget): Promise<readonly string[]> {
  const locale = target.locale ?? 'en';
  const project = await openLilaProject(target.file, { locale });
  let { attachmentsRemoved } = await planLilaWrite(project.file, project.document, { prune: true, asRead: true });
  // Nothing to remove: the file is not rewritten.
  if (attachmentsRemoved.length > 0) {
    await writeLilaProject(project.processes[0]!, project.document, locale, {
      prune: true,
      onReport: (done) => ({ attachmentsRemoved } = done),
    });
  }
  return attachmentsRemoved;
}

/** What a copy without records adds to its answer (RM-10 § 8.2); the last five only when not empty or 0. */
export interface LilaRecordsLeftOut {
  /** How many entries of the quality records are not in the copy. */
  readonly recordsLeftOut?: number;
  /** How many documents `withoutEvidence` left out. */
  readonly evidenceLeftOut?: number;
  /** Ids of the documents that are only evidence, left out or not. */
  readonly evidenceOnly?: readonly string[];
  readonly evidenceKept?: Evidence['kept'];
  readonly recordsUnreadable?: readonly string[];
  /** How many attached files in the copy no document refers to. */
  readonly unreferencedAttachments?: number;
}

/** The attachment entries `after` no longer refers to and `before` did (RM-04 § 4.3). */
function filesOnlyOf(before: ProjectDocument, after: ProjectDocument, preserved: LilaPreserved): string[] {
  const unused = new Set(attachmentIndexOf(before, preserved).unreferenced);
  return attachmentIndexOf(after, preserved).unreferenced.filter((name) => !unused.has(name));
}

/**
 * `lila project copy` (§ 9.1, § 15): `file` written to `out`, a copy that never merges into what is
 * there. The input is only read. The destination rules are `writeExportFile`'s (an existing file
 * needs `overwrite`, the input is never one, a symlink is replaced and not followed), under the
 * destination's lock, and a `.lila` of a newer format or a read-only one is left as it is.
 * `withoutRecords` leaves the quality records out (RM-10 § 8.2), and with `withoutEvidence` the
 * documents that are only evidence, with the files no other document refers to.
 */
export async function copyLilaProject(request: {
  readonly file: string;
  readonly out: string;
  readonly withoutAttachments?: boolean | undefined;
  readonly withoutRecords?: boolean | undefined;
  readonly withoutEvidence?: boolean | undefined;
  readonly overwrite?: boolean | undefined;
  readonly locale?: LilaCatalogTarget['locale'];
}): Promise<
  {
    readonly file: string;
    readonly attachmentsNotIncluded: readonly string[];
    readonly attachmentsDamaged: readonly string[];
    /** #1367: entries that do not match their CRC-32, copied as found under a valid one. */
    readonly damagedCarried?: readonly string[];
  } & LilaRecordsLeftOut
> {
  const { out, withoutAttachments, withoutRecords, withoutEvidence, overwrite } = request;
  const locale = request.locale ?? 'en';
  const C = messages(locale).cli;
  if (withoutEvidence === true && withoutRecords !== true) throw new Error(agentToolMessages(locale).evidenceNeedsNoRecords());
  if (!isLilaPath(out)) throw new Error(agentToolMessages(locale).createNotLila(out));
  const project = await openLilaProject(request.file, { locale });
  const target = resolve(out).replaceAll('\\', '/');
  const options = { overwrite, source: project.file, locale };
  // Before the lock: a destination refused here, the input first of all, is not even locked.
  assertExportTarget(target, options);

  // Any process carries the reader of the whole archive's frozen files.
  const evidence = withoutRecords === true ? await evidenceOf(project.document, project.processes[0]!.readVersionFile, project.preserved.entries) : undefined;
  const leftOut = new Set(withoutEvidence === true ? evidence!.only : []);
  /** The document of the copy. */
  const document: ProjectDocument =
    leftOut.size === 0
      ? project.document
      : { ...project.document, catalog: project.document.catalog!.filter((o) => o.type !== 'document' || !leftOut.has(o.id)) };
  const without =
    leftOut.size === 0
      ? []
      : [...Array.from(leftOut, (id) => `catalog/document/${id}.json`), ...filesOnlyOf(project.document, document, project.preserved)];

  let copy: ReturnType<typeof copyLilaEntries>;
  try {
    copy = copyLilaEntries(project.bytes, { withoutAttachments, withoutRecords, without });
  } catch (error) {
    asProjectIOError(error);
  }
  // A copy hash-verifies what a document refers to: a mismatch is copied as found and reported.
  const referred = referredEntries(document.catalog ?? []);
  const measured = new Map<string, { sha256: string; size: number }>();
  for (const [name, bytes] of Object.entries(copy.entries)) {
    // `node:crypto`, not `sha256Hex`: tens of thousands of small entries cost seconds through `crypto.subtle`.
    if (isAttachmentEntry(name) && referred(name)) measured.set(name, { sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length });
  }
  const report = writeReport(document, [], [], (name) => Object.hasOwn(copy.entries, name), measured);

  mkdirSync(dirname(target), { recursive: true });
  try {
    await withLilaLock(target, async (held) => {
      if (overwrite === true && (await stat(target).catch(() => null))?.isFile() === true) {
        await assertWritable(target);
        const there = await readLilaBytes(target).catch(() => null);
        const newer = there === null ? null : unsupportedLilaVersion(there);
        if (newer !== null) throw new NewerLilaError(basename(target), newer);
      }
      const staged = stageExportFile(target, copy.bytes, options);
      // Suspended for longer than the lock lasts: another writer may have saved meanwhile (#1031).
      if (!(await held())) {
        staged.discard();
        throw new ProjectIOError('E-ARCHIVO-OCUPADO', '');
      }
      try {
        staged.publish();
      } catch (error) {
        // The writer that took the lock over removed the temporary (#1340).
        if (errorCode(error) === 'ENOENT' && existsSync(dirname(target))) throw new ProjectIOError('E-ARCHIVO-OCUPADO', '');
        throw error;
      }
      noteDamagedCarried(copy.damaged, locale);
    });
  } catch (error) {
    if (error instanceof NewerLilaError) throw new Error(`${error.code}: ${C.lilaNewerVersion(target, error.version)}`);
    if (error instanceof ProjectIOError && error.code === 'E-ARCHIVO-OCUPADO') throw new Error(C.lilaBusy(target));
    if (error instanceof ProjectIOError && error.code === 'E-SOLO-LECTURA') throw new Error(C.lilaReadOnly(target));
    if (error instanceof LeftoverError) throw lilaWriteError(error, target, locale);
    throw error;
  }
  const answer = {
    file: target,
    attachmentsNotIncluded: report.attachmentsNotIncluded,
    attachmentsDamaged: report.attachmentsDamaged,
    ...(copy.damaged.length > 0 ? { damagedCarried: copy.damaged } : {}),
  };
  if (evidence === undefined) return answer;
  const unreferenced = attachmentIndexOf(document, { ...project.preserved, entries: copy.entries }).unreferenced.length;
  return {
    ...answer,
    recordsLeftOut: copy.recordsLeftOut,
    ...(leftOut.size > 0 ? { evidenceLeftOut: leftOut.size } : {}),
    ...(evidence.only.length > 0 ? { evidenceOnly: evidence.only } : {}),
    ...(evidence.kept.length > 0 ? { evidenceKept: evidence.kept } : {}),
    ...(evidence.unreadable.length > 0 ? { recordsUnreadable: evidence.unreadable } : {}),
    ...(unreferenced > 0 ? { unreferencedAttachments: unreferenced } : {}),
  };
}

export interface LilaLimits {
  readonly file: string;
  /** The limits in effect: the manifest's where valid, the defaults otherwise (§ 2.5). */
  readonly limits: { readonly attachmentBytes: number; readonly repositoryBytes: number };
  readonly dryRun: boolean;
  readonly changed: boolean;
  readonly written: boolean;
  /** The write takes a version 1 or 2 file to version 3, the only one whose manifest has `limits`. */
  readonly wouldUpgrade: boolean;
}

/**
 * `lila project limits` (§ 15): the effective limits, after writing the given ones into the
 * manifest, each an integer the caller checked (1 to `MAX_LIMIT`). Nothing given, nothing written;
 * a limit never removes an attachment.
 */
export async function lilaProjectLimits(
  request: LilaCatalogTarget & {
    readonly attachmentBytes?: number | undefined;
    readonly repositoryBytes?: number | undefined;
    readonly dryRun?: boolean | undefined;
  },
): Promise<LilaLimits> {
  const { attachmentBytes, repositoryBytes } = request;
  const locale = request.locale ?? 'en';
  const project = await openLilaProject(request.file, { locale });
  const before = project.document;
  // What the manifest holds, members this build does not know included.
  const current = (typeof before.limits === 'object' && before.limits !== null && !Array.isArray(before.limits) ? before.limits : {}) as Record<string, unknown>;
  const given = {
    ...(attachmentBytes === undefined ? {} : { attachmentBytes }),
    ...(repositoryBytes === undefined ? {} : { repositoryBytes }),
  };
  const changed = Object.entries(given).some(([member, value]) => current[member] !== value);
  const document = changed ? asVersion3({ ...before, limits: { ...current, ...given } }) : before;
  const dryRun = request.dryRun === true;
  const written = changed && !dryRun;
  if (written) await writeLilaProject(project.processes[0]!, document, locale);
  return { file: project.file, limits: limitsOf(document), dryRun, changed, written, wouldUpgrade: upgradesToVersion3(before, document) };
}
