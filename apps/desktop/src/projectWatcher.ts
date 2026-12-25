/**
 * Watches the open project on disk (#539): agents write the `.lila` (or the project folder)
 * through the CLI and MCP, and the open app picks the change up. Pure Node, no Electron, so the
 * debounce and the own-write filter are tested with fake timers and real temporary folders.
 *
 * - A `.lila` is replaced whole by an atomic write (temporary file + `rename`), which gives the
 *   path a new inode: watching the file itself would go deaf after the first save. The containing
 *   folder is watched instead (not recursively) and events are filtered by the file's name. A loose
 *   `.bpmn` (LILA-072) is watched the same way: its folder may be `~/Downloads` or the home folder,
 *   and nothing else in it is the user's document.
 * - A project folder is watched recursively, and only the files a project is made of count
 *   (`relevantProjectFile`). On Linux, Node's recursive watch follows each file's inode and goes
 *   deaf to a file after the first rename over it (#1064), so each folder that can hold project
 *   files is watched on its own instead (`watchFolders`).
 * - Lila's own writes are told apart by `isOwn` (main passes `isOwnSnapshot` from
 *   `@lila-modeler/engine/project-fs`): what is on disk is exactly what this process last read or
 *   wrote. It is asked after the debounce, when the save that caused the event has recorded its
 *   snapshot.
 */
import { lstatSync, readdirSync, watch as fsWatch } from 'node:fs';
import type { FSWatcher } from 'node:fs';
import path from 'node:path';
import { isAttachmentEntry, isQualityEntry, QUALITY_DIRS } from '@lila-modeler/engine/project';

/** How long the watcher waits for a burst of events (a save writes and renames) to settle. */
export const RELOAD_DEBOUNCE_MS = 300;

export interface ProjectWatcherOptions {
  /** The open project: a `.lila`, a loose `.bpmn` or a project folder (`realpath`). */
  readonly target: string;
  /** `target` is one file (a `.lila` or a loose `.bpmn`), not a project folder. */
  readonly singleFile: boolean;
  /** `true` when `file` on disk is what Lila itself last read or wrote. */
  readonly isOwn: (file: string) => Promise<boolean>;
  /** Something other than Lila changed the project. */
  readonly onChange: () => void;
  readonly debounceMs?: number;
  /** Test seam: `fs.watch`. */
  readonly watch?: typeof fsWatch;
  /** Test seam: `process.platform`. */
  readonly platform?: NodeJS.Platform;
}

export interface ProjectWatcher {
  readonly target: string;
  close(): void;
}

/** The folders of `records/` whose files are part of the project. */
const RECORD_FOLDERS = ['kpi-observation', 'process-version', ...[...QUALITY_DIRS.values()].map((folder) => folder.slice('records/'.length))];

/**
 * The files of a project folder that make up the project (ADR-018, ADR-029), by their path
 * relative to it: `lila-project.json`, `model.bpmn` and `*.scenario.json` at the top,
 * `model.bpmn` and `*.scenario.json` of `processes/<slug>/`, and the catalog objects
 * `catalog/<type>/<id>.json` of a version 3 repository (RM-01 § 1.1), with its maps and KPI
 * measurement files (`records/kpi-observation/<KPI id>.json`, RM-05 § 2.1), its version cards
 * (`records/process-version/<id>.json`, RM-09 § 2.1; the frozen files under them do not count), its quality
 * records and their switch (`isQualityEntry`, RM-10 § 2.1) and attached files
 * (`attachments/<entry name>`, RM-04 § 2.2). Nothing deeper or elsewhere: a copy
 * the user keeps in a subfolder (`copia-vieja/model.bpmn`) is not the project. Also left out:
 * temporary files of an atomic write (`*.tmp-…`), hidden files, exports, and `runs/*.result.json`,
 * which the snapshot bookkeeping does not track and which Lila itself writes on every save.
 * ponytail: a run written by an agent alone does not reload; the next scenario or model change does.
 */
export function relevantProjectFile(relative: string): boolean {
  const parts = relative.split(/[\\/]/);
  const name = parts.at(-1) ?? '';
  if (name.startsWith('.')) return false;
  const modelOrScenario = name === 'model.bpmn' || name.endsWith('.scenario.json');
  if (parts.length === 1) return modelOrScenario || name === 'lila-project.json';
  // An attached file (RM-04 § 2.2): the entry grammar only.
  if (parts.length === 2 && parts[0] === 'attachments') return isAttachmentEntry(parts.join('/'));
  // The switch of the quality records, and the records, which are three parts and match below.
  if (parts.length === 2 && isQualityEntry(parts.join('/'))) return true;
  // A map (RM-02 § 1.1): `maps/<id>.json`, one level deep.
  if (parts.length === 2) return parts[0] === 'maps' && name.endsWith('.json') && name.length > '.json'.length;
  if (parts.length !== 3 || parts[1]!.startsWith('.')) return false;
  if (parts[0] === 'catalog') return /^[a-z][a-z0-9-]{0,31}$/.test(parts[1]!) && name.endsWith('.json') && name.length > '.json'.length;
  if (parts[0] === 'records') return RECORD_FOLDERS.includes(parts[1]!) && name.endsWith('.json') && name.length > '.json'.length;
  return parts[0] === 'processes' && modelOrScenario;
}

/** The folders, relative to the project's, where a `relevantProjectFile` or one of these can be. */
function relevantProjectFolder(relative: string): boolean {
  const [top = '', sub, ...rest] = relative.split(/[\\/]/);
  if (rest.length > 0) return false;
  if (sub === undefined) return ['attachments', 'processes', 'catalog', 'maps', 'records'].includes(top);
  if (top === 'processes') return !sub.startsWith('.');
  if (top === 'catalog') return /^[a-z][a-z0-9-]{0,31}$/.test(sub);
  return top === 'records' && RECORD_FOLDERS.includes(sub);
}

/**
 * One non-recursive watch per folder of the project (`relevantProjectFolder`): a folder's watch
 * reports its entries by name, so a rename over a file does not end it. Nothing else under `root`
 * (`.git`, `node_modules`) is read or watched. A folder that appears, goes or is replaced is
 * watched again from scratch, and every project file it had or now has is reported, so that what
 * was written before the new watch existed is not missed (`isOwn` drops what Lila wrote). A folder
 * that cannot be watched (inotify limit, no permission) is left out; only `root` failing throws.
 * ponytail: `root` itself replaced by another folder is not noticed, as before.
 */
function watchFolders(
  root: string,
  watch: typeof fsWatch,
  onFile: (relative: string) => void,
  onRootLost: () => void,
): { close(): void } {
  const folders = new Map<string, { watcher: FSWatcher; files: Set<string> }>();

  const drop = (folder: string): void => {
    for (const [key, { watcher, files }] of folders) {
      if (key !== folder && !key.startsWith(folder + path.sep)) continue;
      watcher.close();
      folders.delete(key);
      files.forEach(onFile);
    }
  };

  const add = (folder: string, report: boolean): void => {
    const full = path.join(root, folder);
    const files = new Set<string>();
    const watcher = watch(full, { recursive: false, persistent: false }, (_event, filename) => {
      if (filename === null) return;
      const child = path.join(folder, filename.toString());
      if (relevantProjectFile(child)) {
        files.add(child);
        onFile(child);
      } else if (relevantProjectFolder(child)) {
        drop(child);
        addIfPresent(child, true);
      }
    });
    watcher.on('error', () => (folder === '' ? onRootLost() : drop(folder)));
    folders.set(folder, { watcher, files });
    // Read after the watch exists: an entry created in between is seen by one of the two.
    for (const entry of readdirSync(full, { withFileTypes: true })) {
      const child = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (relevantProjectFolder(child)) addIfPresent(child, report);
      } else if (relevantProjectFile(child)) {
        files.add(child);
        if (report) onFile(child);
      }
    }
  };

  const addIfPresent = (folder: string, report: boolean): void => {
    try {
      // `lstat`: a link is not followed, so the watch never leaves the project.
      if (lstatSync(path.join(root, folder)).isDirectory()) add(folder, report);
    } catch {
      // Gone again, or it cannot be watched: the rest of the project still is.
    }
  };

  add('', false);
  return {
    close: () => {
      for (const { watcher } of folders.values()) watcher.close();
      folders.clear();
    },
  };
}

export function watchProject(options: ProjectWatcherOptions): ProjectWatcher {
  const { target, singleFile, isOwn, onChange } = options;
  const debounceMs = options.debounceMs ?? RELOAD_DEBOUNCE_MS;
  const watch = options.watch ?? fsWatch;
  const dir = singleFile ? path.dirname(target) : target;
  const name = path.basename(target);
  const changed = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  const settle = async (): Promise<void> => {
    timer = null;
    const files = [...changed];
    changed.clear();
    for (const file of files) {
      // A folder that went away mid-check, a permission error: not a reason to reload.
      const own = await isOwn(file).catch(() => true);
      if (closed) return;
      if (!own) {
        onChange();
        return;
      }
    }
  };

  const note = (file: string): void => {
    if (closed) return;
    changed.add(file);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => void settle(), debounceMs);
  };

  let watcher: { close(): void };
  try {
    if (!singleFile && (options.platform ?? process.platform) === 'linux') {
      watcher = watchFolders(dir, watch, (relative) => note(path.join(dir, relative)), () => close());
    } else {
      const native = watch(dir, { recursive: !singleFile, persistent: false }, (_event, filename) => {
        if (filename === null) return;
        const relative = filename.toString();
        if (singleFile ? relative !== name : !relevantProjectFile(relative)) return;
        note(singleFile ? target : path.join(dir, relative));
      });
      // A watched folder that is deleted or unmounted: stop quietly, the next save says what happened.
      native.on('error', () => close());
      watcher = native;
    }
  } catch {
    // The folder cannot be watched (gone, no permission, unsupported): the app works as before.
    return { target, close: () => {} };
  }

  function close(): void {
    if (closed) return;
    closed = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    watcher.close();
  }

  return { target, close };
}
