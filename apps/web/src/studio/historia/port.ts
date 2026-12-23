// What the history of Studio needs from outside (#1086; design 4.8). #1108 fills it with the
// registry of modelers, the project and the runs; the tests fake it. No React, no bpmn-js.
import type { HistoryEntry, InPlace, ProjectFile } from '../contracts';

/** Why entries left. Data, not words: the screen says them (#1108). */
export type Reason =
  | 'entries' | 'memory' | 'modelers'   // one of the three limits
  | 'reread'                            // the project was read again
  | 'modeler-failed'                    // a modeler failed and its diagram was opened again
  | 'classic-undo'                      // something was undone in Classic
  | 'export-loss'                       // a loss was accepted and the text took the place of the modeler
  | 'history-failed';                   // listening, or putting a change back, failed: all of it went

/**
 * Entries that left: `undo` and `redo` of them, and `label`, that of the nearest one to go.
 * `work-lost` is apart, with no count: what was done in `file` in the last seconds is gone.
 */
export type Notice =
  | { readonly reason: Reason; readonly undo: number; readonly redo: number; readonly label: string }
  | { readonly reason: 'work-lost'; readonly file: ProjectFile };

/** What a change that was already made consists of, as its author knows it. The history gives the versions. */
export type Part =
  /** One command of that modeler. */
  | { readonly on: 'canvas'; readonly modeler: number }
  /** A change in place on that modeler, outside its `commandStack`, and how to put it back. */
  | { readonly on: 'in-place'; readonly modeler: number; readonly changes: InPlace; readonly revert: InPlace }
  /**
   * The text of a file, without its revision; `null` when there is none. `was`: the revision of
   * `before`. A new file with a name used before already has a number above any it had: that is the
   * writer's rule, in both interfaces, so that a visit to Studio changes nothing in Classic.
   */
  | { readonly on: 'text'; readonly file: ProjectFile; readonly before: string | null; readonly after: string | null; readonly was?: number };

/**
 * The history waits on `settle`, `undo`, `redo`, `apply`, `export`, `recover` and `import`, and a
 * change may be recorded, or the project read again, during any of those waits. A call that throws is
 * allowed for; see `historia.ts`.
 *
 * A modeler number names a bpmn-js modeler or the canvas of a map; it is never used twice.
 */
export interface Port {
  /** The text of the file, without its revision; `null` when there is none. */
  read(file: ProjectFile): string | null;
  /** Puts a text in the file, or removes the file. It does not touch revisions: the history does. */
  write(file: ProjectFile, text: string | null): void;
  /** `null` when the file is not there. */
  revision(file: ProjectFile): number | null;
  setRevision(file: ProjectFile, revision: number): void;
  /** The scenarios that extend this one directly; empty for any other file. */
  heirs(file: ProjectFile): readonly ProjectFile[];
  /**
   * The id of each process, by slug. The history keeps the first one it sees for a slug, so a slug
   * of a deleted process, or of an undone creation, is not to be used again while the project is
   * open (the app keeps them in `slugsBorrados`).
   */
  ids(): Iterable<readonly [string, string]>;
  /** After the manifest was put back: each process that is there takes the id it has in `ids`. */
  giveIds(ids: ReadonlyMap<string, string>): void;
  /** Removes and returns the runs of a file that is going, as text. */
  takeRuns(file: ProjectFile): readonly string[];
  putRuns(file: ProjectFile, runs: readonly string[]): void;
  /** “Undo last catalog change” has nothing to undo any more. */
  emptyCatalogUndo(): void;
  /** Writes a value being typed, as leaving its field does (it records it). False: it is not valid. */
  settle(): boolean | Promise<boolean>;

  /** `undo()`, `redo()` and a change in place on one modeler. Throwing means that the modeler failed. */
  undo(modeler: number): void | Promise<void>;
  redo(modeler: number): void | Promise<void>;
  apply(modeler: number, changes: InPlace): void | Promise<void>;
  /** The text of what the modeler holds; `loses` when it would not keep all of it. */
  export(modeler: number): Promise<{ readonly text: string; readonly loses: boolean }>;
  /** After a failure: takes the command back and exports, also when something is lost, which is then
   *  said as lost work. Rejects when it cannot. Asked again when a change landed while it ran. */
  recover(modeler: number): Promise<{ readonly text: string; readonly loses: boolean }>;
  /** A new modeler with that text. */
  import(file: ProjectFile, text: string): Promise<number>;
  /** It is the modeler of `file` now: attach it where the file is shown, if it is. */
  show(file: ProjectFile, modeler: number): void;
  /** Whether it is on screen now. */
  shown(modeler: number): boolean;
  /** It is gone. After `reread` it can come while a call on that modeler is pending: what that call
   *  answers, or that it throws, is not used. */
  discard(modeler: number): void;

  say(notice: Notice): void;
}

/**
 * What `undo` and `redo` did. `value`: a value being typed is not valid, so nothing moved. `failed`:
 * the entry is not offered the other way; it is not always that nothing happened. When everything
 * had to be given up (after a ⌘Z of Classic during the move, for one) the change may have been
 * undone, and the notice `history-failed` says what there is to say.
 */
export type Moved =
  | { readonly entry: HistoryEntry }
  | { readonly entry: null; readonly why: 'value' | 'end' | 'failed' };
