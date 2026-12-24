import { readFileSync } from 'node:fs';
import { decodeBpmnBytes, type EncodingNote } from '../bpmn/decode.js';
import { messages, type Locale } from '../messages/index.js';
import type { LilaProcess } from './input.js';

/** A `.bpmn` on disk as text, with the localized warning when its encoding had to be guessed. */
export function readBpmnFile(path: string, locale: Locale = 'en'): { xml: string; encodingWarning?: string } {
  const { xml, encoding } = decodeBpmnBytes(readFileSync(path));
  return encoding === undefined ? { xml } : { xml, encodingWarning: warningOf(path, encoding, locale) };
}

function warningOf(path: string, encoding: EncodingNote, locale: Locale): string {
  const C = messages(locale).cli;
  return encoding.kind === 'assumed' ? C.encodingAssumed(path)
    : encoding.kind === 'mismatch' ? C.encodingMismatch(path, encoding.declared!, encoding.readAs)
    : C.encodingReplaced(path, encoding.readAs);
}

type Problem = NonNullable<LilaProcess['document']['problems']>[number];

const indexes = new WeakMap<readonly Problem[], ReadonlyMap<string, readonly Problem[]>>();

/**
 * The problems of `lila`'s own folder that have an encoding note. Indexed once per project: a search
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
      const folder = problem.file.slice(0, problem.file.lastIndexOf('/') + 1);
      const held = folders.get(folder);
      if (held === undefined) folders.set(folder, [problem]);
      else held.push(problem);
    }
    indexes.set(problems, (index = folders));
  }
  const own = lila.root.slice(lila.file.length + 1);
  const folder = index.has(own) ? own : '';
  return { folder, problems: index.get(folder) ?? [] };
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
 * #1361: every encoding warning of the process `lila`: its model's and its scenarios', each with the
 * entry it is about and the line (`<entry>: …`) its reader's problem makes, which says the same (#1311).
 */
export function lilaEncodingWarnings(lila: LilaProcess, locale: Locale): { entry: string; warning: string; said: string }[] {
  const model = lilaEncodingWarning(lila, locale).encodingWarning;
  const { folder, problems } = encodingProblems(lila);
  const scenarios = problems.flatMap(({ file, encoding, message }) => {
    if (encoding === undefined || !file.endsWith('.scenario.json')) return [];
    return [{ entry: file, warning: warningOf(`${lila.file}/${file}`, encoding, locale), said: `${file}: ${message}` }];
  });
  const entry = `${folder}model.bpmn`;
  const read = problems.find((p) => p.file === entry);
  return [
    ...(model === undefined ? [] : [{ entry, warning: model, said: `${entry}: ${read!.message}` }]),
    ...scenarios.sort((a, b) => (a.entry < b.entry ? -1 : 1)),
  ];
}
