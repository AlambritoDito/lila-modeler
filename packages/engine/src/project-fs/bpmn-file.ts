import { readFileSync } from 'node:fs';
import { decodeBpmnBytes } from '../bpmn/decode.js';
import { messages, type Locale } from '../messages/index.js';
import type { LilaProcess } from './input.js';

/** A `.bpmn` on disk as text, with the localized warning when its encoding had to be guessed. */
export function readBpmnFile(path: string, locale: Locale = 'en'): { xml: string; encodingWarning?: string } {
  const { xml, encoding } = decodeBpmnBytes(readFileSync(path));
  if (encoding === undefined) return { xml };
  const C = messages(locale).cli;
  const encodingWarning =
    encoding.kind === 'assumed' ? C.encodingAssumed(path)
    : encoding.kind === 'mismatch' ? C.encodingMismatch(path, encoding.declared!, encoding.readAs)
    : C.encodingReplaced(path, encoding.readAs);
  return { xml, encodingWarning };
}

/** #726: a `.lila` whose model is not the UTF-8 it must be says so in the CLI and MCP too. */
export function lilaEncodingWarning(lila: LilaProcess, locale: Locale): { encodingWarning?: string } {
  const bad = lila.document.problems?.some((p) => p.encoding !== undefined && lila.modelPath.endsWith(`/${p.file}`));
  return bad === true ? { encodingWarning: messages(locale).cli.encodingReplaced(lila.file, 'UTF-8') } : {};
}
