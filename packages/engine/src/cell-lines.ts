/**
 * The printed lines of a table cell, estimated, and the cell in pieces that each fit on a page
 * (#1083, #1214): Word cuts a row taller than its page. The repository manual continues the rows of
 * its annexes with it, and the Word writer those of every other table. Pure: no `node:*`.
 */
import type { CellLink } from './process-document.js';

/** The printed lines a cell may hold before its row continues. */
export const CELL_LINES = 30;

/** One cell: its text, or the texts it links. */
export type Cell = string | readonly CellLink[];

/** A character printed twice as wide as a Latin letter: East Asian wide and full-width, and emoji. */
export const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u4DBF\u4E00-\uA4CF\uA960-\uA97F\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE19\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{16FE0}-\u{18CFF}\u{1AFF0}-\u{1B2FF}\u{20000}-\u{3FFFD}\p{Emoji_Presentation}\uFE0F]/u;

/**
 * A line break, a flag, or a character with what combines with it: a row is not cut inside one. The
 * vowels and finals of a decomposed Hangul syllable, Thai and Lao SARA AM and the halfwidth sound
 * marks combine too, though they are not marks.
 */
const CLUSTER =
  /\r\n?|\n|\p{RI}{2}|[^\r\n](?:\u200D(?:\p{RI}{2}|[^\r\n])?|[\p{M}\u0E33\u0EB3\u1160-\u11FF\uD7B0-\uD7FF\uFF9E\uFF9F\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]){0,30}/gu;

/** Of those, the ones drawn beside their letter, a letter wide. */
const BESIDE = /[\u0E33\u0EB3\uFF9E\uFF9F]/;

/** Drawn with the emoji font, symbols and dingbats too: wider than two Latin letters. */
const EMOJI = /[\u2600-\u27BF\u{1F000}-\u{1FAFF}\p{Emoji_Presentation}\uFE0F\u20E3]/u;

/** A default tab stop, 720 twips, in Latin letters of 8 pt. */
const TAB = 9;

/**
 * The width of a cluster in Latin letters of 8 pt, as measured in LibreOffice with room to spare: an
 * emoji 10 pt (each of those a joiner holds, for a font that lacks the whole), a flag 20 pt.
 */
function size(cluster: string): number {
  if (!EMOJI.test(cluster)) return (WIDE.test(cluster) ? 2 : 1) + (BESIDE.test(cluster) ? 1 : 0);
  if (/^\p{RI}{2}/u.test(cluster)) return 5;
  if (cluster.includes('\u{E007F}')) return 3.5;
  return 2.5 * cluster.split('\u200D').length;
}

/** Whether `text` holds what takes more room than Latin letters. */
const isWide = (text: string): boolean => WIDE.test(text) || EMOJI.test(text) || text.includes('\t');

/** `text` in printed lines of at most `width` units, cut after a space where there is one. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  let used = 0;
  // The length of `line` up to its last space, and the units up to there.
  let cut = 0;
  let cutUsed = 0;
  for (const cluster of text.match(CLUSTER) ?? []) {
    const end = cluster[0] === '\r' || cluster[0] === '\n';
    // A tab goes to the next stop, and to the next line when that is past the width.
    const tab = cluster === '\t';
    let wide = end ? 0 : tab ? TAB - (used % TAB) : size(cluster);
    const space = !end && !tab && /^\s/.test(cluster);
    if (used + wide > width && !space && line !== '') {
      lines.push(cut > 0 ? line.slice(0, cut) : line);
      line = cut > 0 ? line.slice(cut) : '';
      used = cut > 0 ? used - cutUsed : 0;
      cut = 0;
      if (tab) wide = TAB - (used % TAB);
      // What was carried over may still leave no room.
      if (used + wide > width && line !== '') {
        lines.push(line);
        line = '';
        used = 0;
        if (tab) wide = TAB;
      }
    }
    line += cluster;
    used += wide;
    // A space past the width closes its line, as a line break does.
    if (end || used > width) {
      lines.push(line);
      line = '';
      used = 0;
      cut = 0;
    } else if (space || tab) {
      cut = line.length;
      cutUsed = used;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/** The units `text` takes of a cell of lines `width` wide: whole lines where it has breaks or tabs. */
const units = (text: string, width: number): number =>
  /[\t\r\n]/.test(text)
    ? wrap(text, width).length * width
    : (text.match(CLUSTER) ?? []).reduce((sum, cluster) => sum + size(cluster), 0);

/**
 * `cell` in pieces of at most `most` lines of `width` characters. `room` is what the column really
 * takes, the limit where there are wide characters or tabs.
 */
export function pieces(cell: Cell, width: number, room: number, most = CELL_LINES): Cell[] {
  const wide = typeof cell === 'string' ? isWide(cell) : cell.some((link) => isWide(link.text));
  if (wide) width = Math.min(width, room);
  if (typeof cell === 'string') {
    const lines = wrap(cell, width);
    if (lines.length <= most) return [cell];
    const out: string[] = [];
    // The row break stands for the space or line break at the cut; a tab is kept.
    for (let at = 0; at < lines.length; at += most) out.push(lines.slice(at, at + most).join('').replace(/(?<![^\S\t])[^\S\t]+$/, ''));
    return out;
  }
  const out: CellLink[][] = [[]];
  let used = 0;
  for (const link of cell) {
    // A text too long for one row goes on the next ones, each part a link of its own.
    for (const [at, text] of (pieces(link.text, width, room, most) as string[]).entries()) {
      used += units(text, width) + 2;
      // Never two parts of one text in a row: they would be joined by a comma.
      if ((at > 0 || used > most * width) && out.at(-1)!.length > 0) {
        out.push([]);
        used = units(text, width);
      }
      out.at(-1)!.push({ ...link, text });
    }
  }
  return out;
}
