/**
 * A list of entries written as text, one line per entry, `head: rest` (RM-08 § 4): the sheets, the
 * cells of the app's table and the options of the CLI. `head` and `rest` are the names of the two
 * members (`name` and `description` for `dataFields`). Pure and browser-safe, no imports.
 */

/** The nesting a JSON cell may have: no field of the catalog needs more, and writing recurses over it. */
export const MAX_DEPTH = 64;

/** `true` when `text` opens more than `MAX_DEPTH` arrays or objects inside one another. */
export function tooDeep(text: string): boolean {
  let depth = 0;
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const c = text[at];
    if (quoted) {
      if (c === '\\') at++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '[' || c === '{') {
      if (++depth > MAX_DEPTH) return true;
    } else if (c === ']' || c === '}') depth--;
  }
  return false;
}

/**
 * One line, never read as JSON (an option of the CLI is one entry): cut at its first colon that a
 * space or the end of the line follows, both parts trimmed, an empty rest being no rest.
 */
export function parseEntryLine(line: string, head: string, rest: string): Record<string, string> {
  const at = line.search(/:(?= |$)/);
  const after = at < 0 ? '' : line.slice(at + 1).trim();
  const first = (at < 0 ? line : line.slice(0, at)).trim();
  return after === '' ? { [head]: first } : { [head]: first, [rest]: after };
}

/**
 * The value of `text`: its lines, or, when it starts with `[`, the JSON it holds, whatever its
 * entries are. Throws `RangeError` for JSON nested past `MAX_DEPTH` and `SyntaxError` for text that
 * is not JSON; the caller words both.
 */
export function parseEntryLines(text: string, head: string, rest: string): unknown {
  const whole = text.trim();
  if (whole.startsWith('[')) {
    if (tooDeep(whole)) throw new RangeError('nested too deeply');
    return JSON.parse(whole) as unknown;
  }
  return whole.split(/\r\n|\r|\n/).flatMap((line) => (line.trim() === '' ? [] : [parseEntryLine(line.trim(), head, rest)]));
}

/** The line of one entry, `null` when reading it back would not give the same entry. */
function lineOf(entry: unknown, head: string, rest: string): string | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const member = (key: string): unknown => (Object.hasOwn(entry, key) ? (entry as Record<string, unknown>)[key] : undefined);
  const first = member(head);
  const second = member(rest);
  if (typeof first !== 'string' || (second !== undefined && typeof second !== 'string')) return null;
  if (Object.keys(entry).length !== (second === undefined ? 1 : 2)) return null;
  const line = second === undefined ? first : `${first}: ${second}`;
  if (line === '' || line !== line.trim() || /[\r\n]/.test(line)) return null;
  const back = parseEntryLine(line, head, rest);
  return back[head] === first && back[rest] === second ? line : null;
}

/** `value` as lines when reading them back gives it, else as compact JSON (a value that is not a list too). */
export function formatEntryLines(value: unknown, head: string, rest: string): string {
  if (Array.isArray(value)) {
    const lines: string[] = [];
    for (const entry of value) {
      const line = lineOf(entry, head, rest);
      if (line === null || (lines.length === 0 && line.startsWith('['))) return JSON.stringify(value);
      lines.push(line);
    }
    return lines.join('\n');
  }
  return JSON.stringify(value) ?? '';
}
