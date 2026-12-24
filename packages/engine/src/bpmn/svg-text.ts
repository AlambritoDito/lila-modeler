/**
 * The width of a line of text and its wrapping, estimated: what `renderSvg` draws labels with. On
 * its own so that a map drawing (`project/map-render.ts`) brings only this into a bundle, not the
 * diagram renderer (#990: the web app loads that one when a manual is exported).
 */

/** Estimated advances, in ems, for a sans-serif like Archivo: of each ASCII character, and of any other. */
const OTHER_WIDTH = 0.53;
const ASCII_WIDTHS: readonly number[] = Array.from({ length: 128 }, (_, code) => {
  const ch = String.fromCharCode(code);
  if (/[ilj.,:;'|!()[\]{} ]/.test(ch)) return 0.3;
  if (/[mwMW@]/.test(ch)) return 0.85;
  if (/[A-Z0-9#%&]/.test(ch)) return 0.65;
  return OTHER_WIDTH;
});

/** The advance of one character: a table, since a map name can have two million of them (#1186). */
const charWidth = (ch: string): number => ASCII_WIDTHS[ch.charCodeAt(0)] ?? OTHER_WIDTH;

/** The estimated width of `text` in one line: no font is measured. */
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const ch of text) width += charWidth(ch);
  return width * size;
}

const isHighSurrogate = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** `textWidth(word.slice(start), size) > max`, summing only until the answer is known. */
function wider(word: string, start: number, max: number, size: number): boolean {
  let em = 0;
  for (const ch of word.slice(start)) {
    em += charWidth(ch);
    if (em * size > max) return true;
  }
  return false;
}

/**
 * Splits `text` into lines no wider than `max`, at spaces, and inside a word only when it alone is
 * wider. Linear in the length of `text` (#783: a map name can be 2 MiB long): every width is summed
 * character by character in `textWidth`'s order, so each comparison has the answer measuring the
 * whole string would give, and a sum stops once it is wider than `max` (advances are positive, so a
 * longer prefix is never narrower).
 */
export function wrapText(text: string, max: number, size: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    let lineEm = 0;
    for (const word of paragraph.split(/\s+/).filter((w) => w !== '')) {
      // The width of `line word` (of `word` alone on an empty line).
      let em = line === '' ? 0 : lineEm + charWidth(' ');
      let fits = true;
      for (const ch of word) {
        em += charWidth(ch);
        if (!(em * size <= max)) { // NaN `max` (a broken dc:Bounds) fits nothing, as before the rewrite
          fits = false;
          break;
        }
      }
      if (fits) {
        line = line === '' ? word : `${line} ${word}`;
        lineEm = em;
        continue;
      }
      if (line !== '') lines.push(line);
      // A word wider than the box is cut where it overflows; the rest starts at `start`.
      let start = 0;
      while (word.length - start > 1 && wider(word, start, max, size)) {
        // The longest prefix of the rest that fits, in UTF-16 units and at least one. A prefix that
        // ends between the halves of a pair measures that half alone, as a slice of it would.
        let cut = 1;
        let full = 0; // the width of the whole characters of word[start, fullEnd)
        let fullEnd = start;
        while (start + cut < word.length) {
          const end = start + cut + 1;
          while (fullEnd < end) {
            const pair = isHighSurrogate(word.charCodeAt(fullEnd)) && isLowSurrogate(word.charCodeAt(fullEnd + 1));
            if (pair && fullEnd + 2 > end) break;
            full += charWidth(word.slice(fullEnd, fullEnd + (pair ? 2 : 1)));
            fullEnd += pair ? 2 : 1;
          }
          const width = fullEnd === end ? full : full + charWidth(word.slice(fullEnd, end));
          if (width * size > max) break;
          cut++;
        }
        lines.push(word.slice(start, start + cut));
        start += cut;
      }
      line = word.slice(start);
      lineEm = 0;
      for (const ch of line) lineEm += charWidth(ch);
    }
    if (line !== '') lines.push(line);
  }
  return lines;
}
