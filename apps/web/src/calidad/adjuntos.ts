/**
 * Files added as evidence (#1306, RM-10 § 6, RM-04 § 6.1): the document each one becomes, and the two
 * ways an app stages their bytes. Bytes never enter `ProjectDocument`.
 */
import {
  ATTACHMENT_TYPES, attachFile, AttachmentError, attachmentExtension, attachmentName, attachmentPath,
  checkNewAttachment, createCatalogObject, sha256Hex, withCatalog,
  type AttachmentEntry, type AttachmentRef, type ProjectDocument,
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

/** The files the person picks with the dialog of the browser; `[]` when cancelled. */
function askForFiles(): Promise<readonly File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = [...ATTACHMENT_TYPES.keys()].map((e) => `.${e}`).join(',');
    input.addEventListener('change', () => resolve([...(input.files ?? [])]));
    input.addEventListener('cancel', () => resolve([]));
    input.click();
  });
}

/**
 * `QualityFiles` of the browser. `open` is asked when the picker is, and answers where the bytes of
 * the repository of that moment go: its session byte store (RM-04 § 5.3, #940). `entries` are those
 * of that store, what `open` was given included.
 */
export function browserFiles(app: {
  /** Said by whoever gives it: saving writes what `open` was given, when a document refers to it (#940). */
  readonly savesStaged: true;
  readonly limits: () => Pick<ProjectDocument, 'limits'>;
  readonly open: () => (entry: string, bytes: Uint8Array) => void;
  readonly entries: () => readonly AttachmentEntry[];
}): QualityFiles {
  const read = async (file: File): Promise<{ readonly attachment: AttachmentRef; readonly bytes: Uint8Array }> => {
    const limits = app.limits();
    // Before the content is read (§ 6.1, step 2), and again on the bytes really read.
    checkNewAttachment(limits, [], { name: file.name, size: file.size });
    const bytes = new Uint8Array(await file.arrayBuffer().catch(() => { throw new AttachmentError({ reason: 'unreadable' }); }));
    checkNewAttachment(limits, [], { name: file.name, size: bytes.length });
    const name = attachmentName(file.name);
    const sha256 = await sha256Hex(bytes);
    const mediaType = ATTACHMENT_TYPES.get(attachmentExtension(name)!)!;
    return { attachment: { file: attachmentPath(sha256, name), name, mediaType, size: bytes.length, sha256 }, bytes };
  };
  return {
    entries: app.entries,
    pick: async (nextId, onReading) => {
      const store = app.open();
      const picked: PickedFile[] = [];
      const files = await askForFiles();
      if (files.length > 0) onReading?.();
      // One after another: never all being read at once.
      for (const file of files) {
        try {
          const { attachment, bytes } = await read(file);
          picked.push({ id: nextId(), attachment, keep: () => store(attachment.file, bytes) });
        } catch (error) {
          if (!(error instanceof AttachmentError)) throw error;
          picked.push({ name: file.name, refused: error.problem });
        }
      }
      return picked;
    },
  };
}

const NONE: readonly AttachmentEntry[] = [];
/** What each store staged and a screen kept, since its container was last read. */
const keptBy = new WeakMap<object, { readonly read: readonly AttachmentEntry[]; readonly project: string; readonly files: Map<string, number> }>();

/**
 * `QualityFiles` of a store that stages by itself, with a dialog that takes one file (`stage`, #938).
 * `undefined` where the store cannot stage, or does not say that its save writes what it staged
 * (`savesStaged`): the desktop until #948. `project` is the id of the open project.
 */
export function storeFiles(store: Pick<ProjectSessionStore, 'stage' | 'presentEntries' | 'savesStaged'>, project: () => string): QualityFiles | undefined {
  if (store.stage === undefined || store.savesStaged !== true) return undefined;
  const kept = () => {
    const [read, id] = [store.presentEntries?.() ?? NONE, project()];
    let now = keptBy.get(store);
    if (now === undefined || now.read !== read || now.project !== id) keptBy.set(store, now = { read, project: id, files: new Map() });
    return now;
  };
  return {
    entries: () => {
      const { read, files } = kept();
      return [...new Map([...read.map((e) => [e.file, e.size] as const), ...files])].map(([file, size]) => ({ file, size }));
    },
    pick: async (nextId, onReading) => {
      const [id, { files }] = [nextId(), kept()];
      // The dialog of the store is modal and always answers: from here on the file is on its way.
      onReading?.();
      try {
        const attachment = await store.stage!(project(), id);
        return attachment === null ? [] : [{ id, attachment, keep: () => { files.set(attachment.file, attachment.size); } }];
      } catch (error) {
        if (!(error instanceof AttachmentError)) throw error;
        return [{ refused: error.problem }];
      }
    },
  };
}
