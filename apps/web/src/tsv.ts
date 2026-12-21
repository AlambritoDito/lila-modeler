/**
 * The clipboard of the tables view as cells (#811): tab-separated text as Excel, Numbers and Google
 * Sheets write and read it. A cell that holds a tab, a line break or a quote is quoted (`"…"`, `""`
 * for a quote); a text that starts with `=`, `+`, `-`, `@`, TAB or CR gets the `'` prefix of #743
 * through the engine's own rule (`csvText`), and loses exactly that one `'` when pasted back
 * (`csvUnprefix`, #822). Numbers are never prefixed.
 */
import { csvText, csvUnprefix } from '@lila-modeler/engine';

export type TsvValue = string | number | boolean | null | undefined;

/** One cell as copied: the formula prefix, then quoted when it holds a tab, a line break or a quote. */
export function tsvCell(value: TsvValue): string {
  const text = csvText(typeof value === 'boolean' ? String(value) : value);
  return /[\t\r\n"]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * A block of cells: cells joined by a tab, every row ended by `\n`, as Excel ends every copied row.
 * `parseTsv` drops exactly that last line break, so a block whose last row or last cell is empty, an
 * empty cell alone (`\n`) and an all-empty block read back as the same rectangle.
 */
export function toTsv(rows: readonly (readonly TsvValue[])[]): string {
  return rows.map((row) => `${row.map(tsvCell).join('\t')}\n`).join('');
}

/**
 * The cells of a pasted text. Lines end in `\r\n`, `\n` or `\r`; one line break at the very end is
 * the last row's end (Excel and `toTsv` end every row with one), so it is dropped: a text that is
 * only a line break is one empty cell, `a\n\n` is `a` over an empty cell. A field that starts with `"` and whose closing quote is
 * followed by a tab, a line break or the end is quoted: tabs and line breaks inside it are its own,
 * `""` is a quote. Any other field is taken as it is, quotes included. Rows may have different
 * lengths (no cell is made up for a short row). Each cell then loses one formula `'` (`csvUnprefix`).
 * An empty text has no cells: `[]`.
 */
export function parseTsv(text: string): string[][] {
  const s = text.endsWith('\r\n') ? text.slice(0, -2) : text.endsWith('\n') || text.endsWith('\r') ? text.slice(0, -1) : text;
  if (text === '') return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  for (;;) {
    let field = '';
    let quoted = false;
    if (s[i] === '"') {
      // Quoted only when its closing quote ends the field.
      let j = i + 1;
      let value = '';
      for (;;) {
        if (j >= s.length) { j = -1; break; }
        if (s[j] === '"') {
          if (s[j + 1] === '"') { value += '"'; j += 2; continue; }
          j += 1;
          break;
        }
        value += s[j];
        j += 1;
      }
      if (j >= 0 && (j === s.length || s[j] === '\t' || s[j] === '\r' || s[j] === '\n')) {
        field = value;
        i = j;
        quoted = true;
      }
    }
    if (!quoted) {
      let j = i;
      while (j < s.length && s[j] !== '\t' && s[j] !== '\r' && s[j] !== '\n') j += 1;
      field = s.slice(i, j);
      i = j;
    }
    row.push(csvUnprefix(field));
    if (i >= s.length) { rows.push(row); break; }
    if (s[i] === '\t') { i += 1; continue; }
    rows.push(row);
    row = [];
    i += s[i] === '\r' && s[i + 1] === '\n' ? 2 : 1;
  }
  return rows;
}
