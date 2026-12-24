/**
 * What the screens of versions (RM-09, #918) take from the app that mounts them. Classic and Studio
 * each give one; the views read nothing else of the app, and never keep a document of their own.
 */
import type { ProjectDocument, ReadVersionFile } from '@lila-modeler/engine/project';

/** The project as the person sees it now. */
export interface Current {
  /** Unsaved edits included, and a value half typed in the properties panel; `problems` holds what opening could not read. */
  readonly document: ProjectDocument;
  /** The slug of the process on the canvas. */
  readonly onCanvas: string;
}

/** One operation of the engine: `createVersion`, `updateVersion`, `recoverVersion`… over the document as it is when its turn comes. */
export type VersionOperation<R extends { readonly document: ProjectDocument }> = (document: ProjectDocument, read: ReadVersionFile) => Promise<R>;

export interface VersionsHost {
  /** Changes when the project does: a view that shows something of it calls `current` again. */
  readonly revision: unknown;
  readonly current: () => Promise<Current>;
  /** The frozen files, read one version at a time. */
  readonly read: ReadVersionFile;
  /**
   * Runs `operation` and puts its document in the app, as one step: it waits for a save or an opening
   * that is running. Rejects with what the operation threw (`VersionError`) or with why the app could
   * not take the result, and then nothing has changed. `null`: the person did not accept that the
   * project becomes version 3.
   */
  readonly change: <R extends { readonly document: ProjectDocument }>(operation: VersionOperation<R>) => Promise<R | null>;
  /** The calendar day of this machine, `YYYY-MM-DD`. Asked each time: a window can stay open past midnight. */
  readonly today: () => string;
  /** Settings, Advanced: ids are shown. */
  readonly showIds: boolean;
  /** Changes with the theme: a diagram is drawn again with its colours. */
  readonly theme: string;
}

