/**
 * What the screens of quality records (RM-10, #919) take from the app that mounts them. Classic and
 * Studio each give one; the views read nothing else of the app, and never keep a document of their
 * own. The sister of `versiones/host.ts`, whose window and rules they share.
 */
import type { AttachmentEntry, AttachmentProblem, AttachmentRef, ProjectDocument, ReadVersionFile } from '@lila-modeler/engine/project';

/** One operation of the engine: `setQualityEnabled`, `createQualityRecord`… over the document as it is when its turn comes. */
export type QualityOperation<R extends { readonly document: ProjectDocument }> = (document: ProjectDocument) => R | Promise<R>;

/** One file the person picked: its bytes staged for the document `id`, not created yet; or why it was refused. */
export type PickedFile =
  | { readonly id: string; readonly attachment: AttachmentRef }
  | { readonly name?: string | undefined; readonly refused: AttachmentProblem };

/** How the app adds files (RM-04 § 6.1): `browserFiles` and `storeFiles` of `adjuntos.ts`. */
export interface QualityFiles {
  /**
   * Asks for files and stages their bytes, and no more: no document changes. It takes one id from
   * `nextId` for each file it stages, and answers one entry for each file in the order picked,
   * `[]` when cancelled. The bytes go to the session byte store of the repository that was open
   * when it was called, and stay until that repository is closed.
   */
  readonly pick: (nextId: () => string) => Promise<readonly PickedFile[]>;
  /** The entries under `attachments/` of the open container, names and sizes: what `repository-full` counts. */
  readonly entries: () => readonly AttachmentEntry[];
}

export interface QualityHost {
  /** Changes when the project does: a view that shows something of it calls `current` again. */
  readonly revision: unknown;
  /** The project as the person sees it now, unsaved edits included; `problems` holds what opening could not read. */
  readonly current: () => Promise<ProjectDocument>;
  /** The frozen files of the versions, for the names of their elements (`versionModelReader`). */
  readonly read: ReadVersionFile;
  /**
   * Runs `operation` and puts its document in the app as one change that *Undo last catalog change*
   * takes back: it waits for a save or an opening that is running. Rejects with what the operation
   * threw (`RecordError`) or with why the app could not take the result, and then nothing has changed.
   * `null`: the person did not accept that the project becomes version 3. It always settles.
   */
  readonly change: <R extends { readonly document: ProjectDocument }>(operation: QualityOperation<R>) => Promise<R | null>;
  /** The calendar day of this machine, `YYYY-MM-DD`. Asked each time: a window can stay open past midnight. */
  readonly today: () => string;
  /** Left out where the app cannot stage files: then no screen offers to add one. */
  readonly files?: QualityFiles | undefined;
  /** Settings, Advanced: ids are shown. */
  readonly showIds: boolean;
}
