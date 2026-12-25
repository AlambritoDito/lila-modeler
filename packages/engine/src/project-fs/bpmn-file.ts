import { decodeBpmnBytes, type EncodingNote } from '../bpmn/decode.js';
import { messages, type Locale } from '../messages/index.js';
import { localizedReason } from '../project/json-bounds.js';
import type { LilaProcess } from './input.js';
import { readFileSync, saidIn } from './read-file.js';

/** A `.bpmn` on disk as text, with the localized warning when its encoding had to be guessed. */
export function readBpmnFile(path: string, locale: Locale = 'en'): { xml: string; encodingWarning?: string } {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw saidIn(error, locale);
  }
  const { xml, encoding } = decodeBpmnBytes(bytes);
  return encoding === undefined ? { xml } : { xml, encodingWarning: warningOf(path, encoding, locale) };
}

function warningOf(path: string, encoding: EncodingNote, locale: Locale): string {
  const C = messages(locale).cli;
  return encoding.kind === 'assumed' ? C.encodingAssumed(path)
    : encoding.kind === 'mismatch' ? C.encodingMismatch(path, encoding.declared!, encoding.readAs)
    : C.encodingReplaced(path, encoding.readAs);
}

/** #1421: the warning of a text file read straight from disk that is not UTF-8. */
export function notUtf8Warning(path: string, locale: Locale): string {
  return warningOf(path, { kind: 'replaced', readAs: 'UTF-8' }, locale);
}

type Problem = NonNullable<LilaProcess['document']['problems']>[number];

/**
 * The line a report's `notes` give a problem of the reader. In one place, so that the line a caller
 * leaves off (`lilaEncodingWarnings`) is the line that was written, whatever the reason says.
 */
export function problemLine({ file, message }: Pick<Problem, 'file' | 'message'>, locale: Locale): string {
  return `${file}: ${localizedReason(message, locale)}`;
}

const indexes = new WeakMap<readonly Problem[], ReadonlyMap<string, readonly Problem[]>>();

/**
 * The problems that have an encoding note, of `lila`'s own process and, after them, of the files of no
 * process of a repository (the manifest, the catalog and the maps). Indexed once per project: a search
 * of the list for each process opened costs the square of the damaged files (#1311).
 *
 * `folder` is where the files of that process are on disk. It is not always `lila.root`: a version 1
 * project that holds a map, an attachment… is read as version 3 and keeps its files at the root (#1443).
 */
function encodingProblems(lila: LilaProcess): { folder: string; problems: readonly Problem[] } {
  const problems = lila.document.problems ?? [];
  let index = indexes.get(problems);
  if (index === undefined) {
    const folders = new Map<string, Problem[]>();
    for (const problem of problems) {
      if (problem.encoding === undefined) continue;
      const folder = /^processes\/[^/]+\//.exec(problem.file)?.[0] ?? '';
      const held = folders.get(folder);
      if (held === undefined) folders.set(folder, [problem]);
      else held.push(problem);
    }
    indexes.set(problems, (index = folders));
  }
  const own = lila.root.slice(lila.file.length + 1);
  const folder = index.has(own) ? own : '';
  const shared = index.get('') ?? [];
  return { folder, problems: folder === '' ? shared : [...index.get(folder)!, ...shared] };
}

/** #726: a `.lila` whose model is not the UTF-8 it must be, or a project folder whose model is not UTF-8, says so in the CLI and MCP too. */
export function lilaEncodingWarning(lila: LilaProcess, locale: Locale): { encodingWarning?: string } {
  const { folder, problems } = encodingProblems(lila);
  const encoding = problems.find((p) => p.file === `${folder}model.bpmn`)?.encoding;
  // #1147: in a repository, which model; with one at the root, the file is enough.
  const path = folder === '' ? lila.file : lila.modelPath;
  return encoding === undefined ? {} : { encodingWarning: warningOf(path, encoding, locale) };
}

/**
 * #1361, #1421: every encoding warning of the process `lila` and of the project's own files: its model's
 * first, then by name, each with the entry it is about and the line its reader's problem makes in a
 * report (`problemLine`), which says the same (#1311).
 */
export function lilaEncodingWarnings(lila: LilaProcess, locale: Locale): { entry: string; warning: string; said: string }[] {
  const model = lilaEncodingWarning(lila, locale).encodingWarning;
  const { folder, problems } = encodingProblems(lila);
  const entry = `${folder}model.bpmn`;
  const others = problems.flatMap((problem) => {
    const { file, encoding } = problem;
    if (encoding === undefined || file === entry) return [];
    return [{ entry: file, warning: warningOf(`${lila.file}/${file}`, encoding, locale), said: problemLine(problem, locale) }];
  });
  const read = problems.find((p) => p.file === entry);
  return [
    ...(model === undefined ? [] : [{ entry, warning: model, said: problemLine(read!, locale) }]),
    ...others.sort((a, b) => (a.entry < b.entry ? -1 : 1)),
  ];
}
