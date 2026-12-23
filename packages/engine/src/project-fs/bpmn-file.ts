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

/** #726: a `.lila` whose model is not the UTF-8 it must be, or a project folder whose model is not UTF-8, says so in the CLI and MCP too. */
export function lilaEncodingWarning(lila: LilaProcess, locale: Locale): { encodingWarning?: string } {
  const encoding = lila.document.problems?.find((p) => p.encoding !== undefined && lila.modelPath.endsWith(`/${p.file}`))?.encoding;
  // #1147: in a repository, which model; with one at the root, the file is enough.
  const path = lila.modelPath === `${lila.file}/model.bpmn` ? lila.file : lila.modelPath;
  return encoding === undefined ? {} : { encodingWarning: warningOf(path, encoding, locale) };
}

/**
 * #1361: every encoding warning of the process `lila`: its model's and its scenarios', each with the
 * entry it is about.
 */
export function lilaEncodingWarnings(lila: LilaProcess, locale: Locale): { entry: string; warning: string }[] {
  const prefix = lila.root.slice(lila.file.length + 1);
  const model = lilaEncodingWarning(lila, locale).encodingWarning;
  const scenarios = (lila.document.problems ?? []).flatMap(({ file, encoding }) => {
    const name = file.startsWith(prefix) ? file.slice(prefix.length) : '';
    if (encoding === undefined || name.includes('/') || !name.endsWith('.scenario.json')) return [];
    return [{ entry: file, warning: warningOf(`${lila.file}/${file}`, encoding, locale) }];
  });
  return [
    ...(model === undefined ? [] : [{ entry: lila.modelPath.slice(lila.file.length + 1), warning: model }]),
    ...scenarios.sort((a, b) => (a.entry < b.entry ? -1 : 1)),
  ];
}
