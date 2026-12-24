/**
 * The `QualityHost` of the app (#1300), from what it holds. The same for both shells: each gives
 * its own getters and setters (`QualityApp`) and mounts the screens with what `useQualityHost`
 * answers. Writing is as for the catalog (`cambiarCatalogo`): the version 3 question, one entry for
 * «Undo last catalog change», and nothing on a project other than the one the person acted on.
 */
import { useMemo, useRef } from 'react';
import { upgradesToVersion3, type ProjectDocument, type ReadVersionFile } from '@lila-modeler/engine/project';
import type { UpgradeQuestion } from '../catalogUpgrade';
import { qualityUndo, type CatalogUndoEntry } from '../catalogUndo';
import { strings } from '../i18n';
import type { QualityHost } from './host';

/** How often a change looks whether the save or the opening it waits for has ended. */
const WAIT_MS = 50;

export interface QualityApp {
  /** A new value when the project changes. */
  readonly revision: unknown;
  /** The project as a save would write it, the canvas read back (`snapshot`). */
  readonly snapshot: () => Promise<ProjectDocument>;
  readonly read: ReadVersionFile;
  readonly showIds: boolean;
  /** A save, an opening or another holder of the file lock is running. */
  readonly busy: () => boolean;
  /** Which opened project this is: a new number for another one, the same for a reload of it. */
  readonly opening: () => number;
  /** What `document` is built from, by identity: a new object when any of it changed. */
  readonly extras: () => object;
  /** A diagram with no project around it: it has no switch (§ 3.2). */
  readonly loose: boolean;
  /**
   * The document the writes are given, read without waiting (`documentoDeMediciones`): the catalog,
   * the versions, the records, the problems and the processes with their ids. Its diagrams may be
   * old: no record operation reads them.
   */
  readonly document: () => ProjectDocument;
  /** The version 3 question (`preguntarMejora`). */
  readonly ask: (question: UpgradeQuestion) => Promise<boolean>;
  /** Puts `document` in the app, with `entry` as what «Undo last catalog change» takes back. */
  readonly apply: (document: ProjectDocument, entry: CatalogUndoEntry) => void;
}

const localDay = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** `app` is read each time: a change that waited uses the getters of the latest render. */
export function appQualityHost(app: { readonly current: QualityApp }): QualityHost {
  const idle = async (): Promise<void> => {
    while (app.current.busy()) await new Promise((resolve) => { setTimeout(resolve, WAIT_MS); });
  };
  /** Waits, and refuses when another project was opened since `opening`. */
  const same = async (opening: number): Promise<void> => {
    await idle();
    if (app.current.opening() !== opening) throw new Error(strings().calidad.host.projectChanged);
  };
  return {
    get revision() { return app.current.revision; },
    get showIds() { return app.current.showIds; },
    read: (version, name) => app.current.read(version, name),
    today: () => localDay(new Date()),
    current: async () => {
      await idle();
      return app.current.snapshot();
    },
    change: async (operation) => {
      const opening = app.current.opening();
      let accepted = false;
      for (;;) {
        await same(opening);
        if (app.current.loose) throw new Error(strings().calidad.host.loose);
        const before = app.current.document();
        const read = app.current.extras();
        const result = await operation(before);
        if (result.document === before) return result;
        // Something else wrote while the operation ran, or while the question was up: run it again
        // on what there is now, so that neither write is lost.
        if (app.current.busy() || app.current.extras() !== read) continue;
        if (!accepted && upgradesToVersion3(before, result.document)) {
          const yes = await app.current.ask({ appVersion: __LILA_VERSION__ });
          // A project opened over the question cancels it: that is not the person saying no.
          await same(opening);
          if (!yes) return null;
          accepted = true;
          continue;
        }
        const entry = qualityUndo(before, result.document);
        if (entry !== null) app.current.apply(result.document, entry);
        return result;
      }
    },
  };
}

/** The host for a component: a new one when the project or «show ids» changes, so what reads it reads again. */
export function useQualityHost(app: QualityApp): QualityHost {
  const latest = useRef(app);
  latest.current = app;
  return useMemo(() => appQualityHost(latest), [app.revision, app.showIds]);
}
