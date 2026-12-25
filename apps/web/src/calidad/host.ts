/**
 * What the screens of quality records (RM-10, #919) take from the app that mounts them. Classic and
 * Studio each give one; the views read nothing else of the app, and never keep a document of their
 * own. The sister of `versiones/host.ts`, whose window and rules they share.
 */
import type { AttachmentEntry, AttachmentProblem, AttachmentRef, ProjectDocument, ReadVersionFile } from '@lila-modeler/engine/project';

/** One operation of the engine: `setQualityEnabled`, `createQualityRecord`… over the document as it is when its turn comes. */
export type QualityOperation<R extends { readonly document: ProjectDocument }> = (document: ProjectDocument) => R | Promise<R>;

/** The file the person picked: its bytes staged for the document `id`, not created yet; or why it was refused. */
export type PickedFile =
  /** `keep` stages for good a file the screen accepted; one it refused is never kept. */
  | { readonly id: string; readonly attachment: AttachmentRef; readonly keep: () => void }
  | { readonly refused: AttachmentProblem };

/** How the app adds files (RM-04 § 6.1): `storeFiles` of `adjuntos.ts`, over a store that can stage one. */
export interface QualityFiles {
  /**
   * Asks for a file and stages it; no document changes. It takes an id from `nextId` for it, and
   * answers `null` when cancelled. It calls `onReading` before a dialog that is modal and always
   * answers, and the screen then writes nothing until `pick` settles.
   */
  readonly pick: (nextId: () => string, onReading?: () => void) => Promise<PickedFile | null>;
  /** The entries under `attachments/` of the container and those staged and kept: what `repository-full` counts (§ 2.5). */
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
