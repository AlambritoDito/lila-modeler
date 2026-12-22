/**
 * The bounds a JSON text of a project must be within to be parsed at all (#1080). `JSON.parse` takes
 * some 55 to 200 bytes per value, so an archive of 100 KB that inflates to 100 MB of `[` costs
 * gigabytes. No real file comes near either bound. A text of up to `JSON_SMALL` characters cannot
 * cost much, so it is parsed as it always was: normal files are not even scanned.
 */
import { agentToolMessages } from '../messages/agent-tools.js';
import type { Locale } from '../messages/index.js';

/** A text this short is parsed without a look: at its worst it takes about 100 MB. */
export const JSON_SMALL = 1_000_000;
/** Arrays and objects inside one another. Real files stay under ten; unknown fields have room. */
export const JSON_DEPTH = 100;
/**
 * Arrays, objects and commas (at least the number of values of the text) that any text may hold.
 * A longer one may hold one per `JSON_CHARS_PER_VALUE` characters: there is no limit on the size of
 * a model, so none on a run of it. What separates a hostile text from a real one is density: `{},`
 * is 1.5 characters a value; a run Lila writes, some 28 (14 minified); its densest file, a
 * measurement file, some 10.
 */
export const JSON_VALUES = 2_000_000;
export const JSON_CHARS_PER_VALUE = 8;

/** Which bound a long `text` is over, or `null`. One pass that skips strings, stopping at the bound. */
function excess(text: string): 'depth' | 'values' | null {
  if (text.length <= JSON_SMALL) return null;
  const most = Math.max(JSON_VALUES, text.length / JSON_CHARS_PER_VALUE);
  let depth = 0;
  let values = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 32) continue; // most of an indented file
    if (code === 34) {
      // To the closing quote: the first one after an even number of backslashes.
      for (let escapes = 1; escapes % 2 === 1; ) {
        at = text.indexOf('"', at + 1);
        if (at < 0) return null; // unterminated: `JSON.parse` stops here too
        escapes = 0;
        while (text.charCodeAt(at - 1 - escapes) === 92) escapes++;
      }
    } else if (code === 91 || code === 123) {
      if (++depth > JSON_DEPTH) return 'depth';
      if (++values > most) return 'values';
    } else if (code === 93 || code === 125) depth--;
    else if (code === 44 && ++values > most) return 'values';
  }
  return null;
}

/** The reason of each bound, as `problems` holds it: in English, naming no content of the file. */
const reasons = (locale: Locale): { readonly depth: string; readonly values: string } => ({
  depth: agentToolMessages(locale).jsonTooDeep(JSON_DEPTH),
  values: agentToolMessages(locale).jsonTooManyValues(),
});

/** `JSON.parse` for a file of a project: a text over a bound is refused before it is parsed. */
export function parseProjectJson(text: string): unknown {
  const over = excess(text);
  if (over !== null) throw new JsonBoundsError(reasons('en')[over]);
  return JSON.parse(text);
}

export class JsonBoundsError extends Error {}

/** `message` with the reason of a bound, if it holds one, in `locale`; any other stays. */
export function localizedReason(message: string, locale: Locale): string {
  if (locale === 'en') return message;
  const english = reasons('en');
  const bound = (['depth', 'values'] as const).find((key) => message.includes(english[key]));
  if (bound === undefined) return message;
  return message.replace(english[bound], reasons(locale)[bound]).replace(' Not loaded; kept as is.', ` ${agentToolMessages(locale).jsonNotLoaded()}`);
}
