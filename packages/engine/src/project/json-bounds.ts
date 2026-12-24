/**
 * The bounds a JSON text of a project must be within to be parsed at all (#1080). `JSON.parse` takes
 * some 55 to 200 bytes per value, so an archive of 100 KB that inflates to 100 MB of `[` costs
 * gigabytes. No real file comes near either bound. A text of up to `JSON_SMALL` characters cannot
 * cost much, so only its depth is looked at, and only for a file that a save indents again
 * (`parseProjectEntry`, #1414).
 */
import { agentToolMessages } from '../messages/agent-tools.js';
import { esProblem } from '../messages/es-problems.js';
import type { Locale } from '../messages/index.js';

/** A text this short costs about 100 MB at its worst, whatever it holds. */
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

/**
 * The values of `text`, or the bound it is over: that of the depth, or `most` values. One pass that
 * skips strings, stopping at the bound.
 */
function count(text: string, most: number): number | 'depth' | 'values' {
  let depth = 0;
  let values = 0;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 32) continue; // most of an indented file
    if (code === 34) {
      // To the closing quote: the first one after an even number of backslashes.
      for (let escapes = 1; escapes % 2 === 1; ) {
        at = text.indexOf('"', at + 1);
        if (at < 0) return values; // unterminated: `JSON.parse` stops here too
        escapes = 0;
        while (text.charCodeAt(at - 1 - escapes) === 92) escapes++;
      }
    } else if (code === 91 || code === 123) {
      if (++depth > JSON_DEPTH) return 'depth';
      if (++values > most) return 'values';
    } else if (code === 93 || code === 125) depth--;
    else if (code === 44 && ++values > most) return 'values';
  }
  return values;
}

/**
 * Which bound a `text` longer than `unchecked` is over, or `null`. A text of up to `JSON_SMALL`
 * characters is never over that of the values.
 */
function excess(text: string, unchecked: number): 'depth' | 'values' | null {
  if (text.length <= unchecked) return null;
  const found = count(text, Math.max(JSON_VALUES, text.length / JSON_CHARS_PER_VALUE));
  return typeof found === 'number' ? null : found;
}

/** The reason of each bound, as `problems` holds it: in English, naming no content of the file. */
const reasons = (locale: Locale): { readonly depth: string; readonly values: string } => ({
  depth: agentToolMessages(locale).jsonTooDeep(JSON_DEPTH),
  values: agentToolMessages(locale).jsonTooManyValues(),
});

/** `true` for a text that `parseProjectJson` refuses. */
export const overBounds = (text: string): boolean => excess(text, JSON_SMALL) !== null;

/** `JSON.parse` for a file of a project: a text over a bound is refused before it is parsed. */
export function parseProjectJson(text: string): unknown {
  return parseWithin(text, JSON_SMALL);
}

/**
 * `parseProjectJson` for a scenario, run, catalog object, measurement file or version card: its depth
 * is bounded however short it is. A save indents it, and a short deep one would grow past `JSON_SMALL`
 * and be left out by the next open (#1414). The manifest is not read with it: refusing one would refuse
 * the whole project. A save does write members of it back as found (`limits`, `scenarioRevisions`), so
 * the writers keep it from growing over a bound instead (`manifestText`).
 */
export function parseProjectEntry(text: string): unknown {
  return parseWithin(text, JSON_DEPTH); // a shorter text cannot open that many
}

function parseWithin(text: string, unchecked: number): unknown {
  const over = excess(text, unchecked);
  if (over !== null) throw new JsonBoundsError(reasons('en')[over]);
  return JSON.parse(text);
}

/**
 * `true` when `value` nests more than `JSON_DEPTH` arrays and objects inside one another. Iterative,
 * and it holds only the arrays and objects still to visit.
 */
export function isDeeper(value: unknown): boolean {
  const open: object[] = [];
  const depths: number[] = [];
  const add = (inner: unknown, depth: number): void => {
    if (typeof inner !== 'object' || inner === null) return;
    open.push(inner);
    depths.push(depth);
  };
  add(value, 1);
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const depth = depths.pop()!;
    if (depth > JSON_DEPTH) return true;
    if (Array.isArray(next)) for (const inner of next) add(inner, depth + 1);
    else for (const key of Object.keys(next)) add((next as Record<string, unknown>)[key], depth + 1);
  }
  return false;
}

/**
 * The name of the first scenario of `processes` that `parseProjectEntry` would refuse for its depth, or
 * `undefined`. A scenario is the one document a writer takes as given, a draft included, so it is
 * looked at before it is indented: the text of a very deep one can be too long to make.
 */
export function tooDeepScenario(processes: readonly { readonly scenarios: Readonly<Record<string, unknown>> }[]): string | undefined {
  for (const { scenarios } of processes) {
    for (const [name, scenario] of Object.entries(scenarios)) if (isDeeper(scenario)) return name;
  }
  return undefined;
}

/** How `JSON.stringify(…, null, 2)` indents a member of an array or object `JSON_DEPTH` levels down. */
const DEEP_INDENT = ' '.repeat(2 * JSON_DEPTH);

/**
 * `false` only when `text` cannot be over `JSON_VALUES`. It counts what strings hold too, and takes
 * native searches: about a quarter of the time of `excess`.
 */
function mayHoldTooMany(text: string): boolean {
  if (text.length <= JSON_VALUES) return false;
  let values = 0;
  for (const mark of [',', '[', '{']) {
    for (let at = text.indexOf(mark); at >= 0; at = text.indexOf(mark, at + 1)) if (++values > JSON_VALUES) return true;
  }
  return false;
}

/** The longest text a reader takes: the longest string of Node. */
const MOST_CHARS = 2 ** 29 - 24;

/**
 * The spaces `made`, the entry a writer composed, needs at its end for `parseProjectEntry` to take its
 * values (#1440), or the bound that no space gets it past. A string is `JSON.stringify(…, null, 2)`
 * output, scanned only when a line of it is that deep or it may hold too many values; bytes may be
 * laid out any way, and are always scanned.
 */
export function roomToRead(made: string | Uint8Array): number | 'depth' | 'values' {
  if (typeof made === 'string' && !made.includes(DEEP_INDENT) && !mayHoldTooMany(made)) return 0;
  const text = typeof made === 'string' ? made : new TextDecoder().decode(made);
  const values = count(text, MOST_CHARS / JSON_CHARS_PER_VALUE);
  if (typeof values !== 'number') return values;
  return values <= JSON_VALUES ? 0 : Math.max(0, values * JSON_CHARS_PER_VALUE - text.length);
}

export class JsonBoundsError extends Error {}

/** `message`, a reason of `problems` (#1436), in `locale`; what has no words in it stays. */
export function localizedReason(message: string, locale: Locale): string {
  if (locale === 'en') return message;
  const english = reasons('en');
  const bound = (['depth', 'values'] as const).find((key) => message.includes(english[key]));
  return esProblem(bound === undefined ? message : message.replace(english[bound], reasons(locale)[bound]));
}
