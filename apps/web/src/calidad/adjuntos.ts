/**
 * Files added as evidence (#1306, RM-10 § 6, RM-04 § 6.1): the document each one becomes, and how a
 * store stages its bytes. Bytes never enter `ProjectDocument`.
 */
import {
  attachFile, AttachmentError, createCatalogObject, withCatalog,
  type AttachmentEntry, type ProjectDocument,
} from '@lila-modeler/engine/project';
import type { ProjectSessionStore } from '../store/ProjectStore';
import type { PickedFile, QualityFiles } from './host';

export type StagedFile = Extract<PickedFile, { readonly id: string }>;

/** A name of somebody else's file as it is shown: RM-04 § 2.3, steps 1 and 2. */
export const shownName = (name: string): string =>
  name.slice(0, 1_024).normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');

/** What the document of a file is called: the name without its extension, or all of it when that leaves nothing. */
export function documentName(file: string): string {
  const stem = file.slice(0, file.lastIndexOf('.'));
  return stem.trim() === '' ? file : stem;
}

/**
 * `document` with one new `document` object for each file, named after it without its extension, and
 * the file attached to it. `present` are the entries of the container and those staged, for
 * `repository-full`: an attachment whose file is not there does not count (RM-04 § 2.5). Refused as
 * `attachFile` refuses, and then there is no result at all.
 */
export function addDocuments(document: ProjectDocument, files: readonly Pick<StagedFile, 'id' | 'attachment'>[], present: readonly AttachmentEntry[]): ProjectDocument {
  let next = document;
  const held = new Map(present.map((e) => [e.file, e.size]));
  for (const { id, attachment } of files) {
    const { name, size, sha256 } = attachment;
    const made = createCatalogObject(next, { type: 'document', name: documentName(name) });
    // The id the bytes were staged for (RM-04 § 5.2), not the one the operation drew.
    const named = withCatalog(made.document, made.document.catalog!.map((o) => (o.id === made.object.id ? { ...o, id } : o)));
    const entries = [...held].map(([file, bytes]) => ({ file, size: bytes }));
    next = attachFile(named, entries, { id, baseRevision: made.object.revision, name, size, sha256 }).document;
    held.set(attachment.file, size);
  }
  return next;
}

/** What each store staged and a screen kept, for the opening of the project on screen. */
const keptBy = new WeakMap<object, { readonly of: string; readonly files: Map<string, number> }>();

/**
 * `QualityFiles` of a store that stages by itself, with a dialog that takes one file (`stage`, #938).
 * A store that offers `stage` writes what it staged when it saves (`ProjectSessionStore`); one
 * without it offers no file (`undefined`). `project` is the id of the open project, `opening` a number
 * that changes each time one is opened: what was staged is held until then (RM-04 § 5), also reopening.
 */
export function storeFiles(store: Pick<ProjectSessionStore, 'stage' | 'presentEntries'>, project: () => string, opening = 0): QualityFiles | undefined {
  if (store.stage === undefined) return undefined;
  // What was staged stays held while its project stays open, whatever is saved or read again meanwhile.
  const staged = () => {
    const of = `${opening} ${project()}`;
    let now = keptBy.get(store);
    if (now === undefined || now.of !== of) keptBy.set(store, now = { of, files: new Map() });
    return now.files;
  };
  return {
    entries: () => [...new Map([...(store.presentEntries?.() ?? []).map((e) => [e.file, e.size] as const), ...staged()])].map(([file, size]) => ({ file, size })),
    pick: async (nextId, onReading) => {
      const [id, files] = [nextId(), staged()];
      // The dialog of the store is modal and always answers: from here on the file is on its way.
      onReading?.();
      try {
        const attachment = await store.stage!(project(), id);
        return attachment === null ? null : { id, attachment, keep: () => { files.set(attachment.file, attachment.size); } };
      } catch (error) {
        if (!(error instanceof AttachmentError)) throw error;
        return { refused: error.problem };
      }
    },
  };
}
