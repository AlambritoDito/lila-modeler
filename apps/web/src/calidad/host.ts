/**
 * What the screens of quality records (RM-10, #919) take from the app that mounts them. Classic and
 * Studio each give one; the views read nothing else of the app, and never keep a document of their
 * own. The sister of `versiones/host.ts`, whose window and rules they share.
 */
import type { ProjectDocument, ReadVersionFile } from '@lila-modeler/engine/project';

/** One operation of the engine: `setQualityEnabled`, `createQualityRecord`… over the document as it is when its turn comes. */
export type QualityOperation<R extends { readonly document: ProjectDocument }> = (document: ProjectDocument) => R | Promise<R>;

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
  /** Settings, Advanced: ids are shown. */
  readonly showIds: boolean;
}
