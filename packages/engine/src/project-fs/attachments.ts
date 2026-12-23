/**
 * Attachments of a `.lila` for the CLI (RM-04 § 6, § 14.2, § 15): attach, detach, extract one, list
 * and verify, and remove the unreferenced ones. The rules are `project/attachments.ts`'s and the
 * writer's; this is the disk half. The MCP server uses none of it but the summary: it takes no path
 * to attach and returns no bytes (§ 15).
 */
import { constants, existsSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, join } from 'node:path';

import {
  AttachmentError,
  attachFile,
  attachmentOf,
  checkNewAttachment,
  detachFile,
  getCatalogObject,
  isAttachmentEntry,
  limitsOf,
  safeExportName,
  sha256Hex,
  verifyAttachment,
} from '../project/index.js';
import type { AttachmentIndex, LilaPreserved, ProjectDocument } from '../project/index.js';
import { guarded, writeOperation, type LilaCatalogTarget, type LilaCatalogWrite } from './catalog.js';
import { writeExportFile } from './exports.js';
import { openLilaProject, writeLilaProject } from './input.js';
import { attachmentIndexOf, planLilaWrite } from './lilaFile.js';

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
  let { attachmentsRemoved } = await planLilaWrite(project.file, project.document, { prune: true });
  // Nothing to remove: the file is not rewritten.
  if (attachmentsRemoved.length > 0) {
    await writeLilaProject(project.processes[0]!, project.document, locale, {
      prune: true,
      onReport: (done) => ({ attachmentsRemoved } = done),
    });
  }
  return attachmentsRemoved;
}
