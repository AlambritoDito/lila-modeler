/** The clipboard as cells (#811): TSV with Excel quoting and the formula prefix of #743 / #822. */
import { describe, expect, it } from 'vitest';
import { parseTsv, toTsv, tsvCell } from './tsv';

describe('copy: tsvCell and toTsv', () => {
  it('a plain text and a number are as they are; empty and null are empty', () => {
    expect(tsvCell('Key card encoder')).toBe('Key card encoder');
    expect(tsvCell(3)).toBe('3');
    expect(tsvCell(-7)).toBe('-7');
    expect(tsvCell('')).toBe('');
    expect(tsvCell(null)).toBe('');
    expect(tsvCell(undefined)).toBe('');
  });
  it('the formula prefix of the engine: =, +, -, @, TAB and CR get one quote; only the first character counts', () => {
    expect(tsvCell('@finance; back office')).toBe("'@finance; back office");
    expect(tsvCell('+1')).toBe("'+1");
    expect(tsvCell('-x')).toBe("'-x");
    expect(tsvCell('a=b')).toBe('a=b');
    expect(tsvCell('[{"value":"-7 years"}]')).toBe('"[{""value"":""-7 years""}]"');
  });
  it('a tab, a line break or a quote quotes the cell, quotes doubled; a comma does not', () => {
    expect(tsvCell('a\tb')).toBe('"a\tb"');
    expect(tsvCell('a\nb')).toBe('"a\nb"');
    expect(tsvCell('a\r\nb')).toBe('"a\r\nb"');
    expect(tsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(tsvCell('a, b')).toBe('a, b');
    expect(tsvCell('=HYPERLINK("https://x.test")')).toBe('"\'=HYPERLINK(""https://x.test"")"');
    expect(tsvCell('\tlead')).toBe('"\'\tlead"');
  });
  it('every row ends with \\n, as Excel ends every copied row; cells joined by a tab', () => {
    expect(toTsv([['a', 1, null], ['', 'b', true]])).toBe('a\t1\t\n\tb\ttrue\n');
    expect(toTsv([['x']])).toBe('x\n');
    expect(toTsv([['']])).toBe('\n');
  });
});

describe('paste: parseTsv', () => {
  it('an empty text has no cells; one line break alone is one empty cell', () => {
    expect(parseTsv('')).toEqual([]);
    expect(parseTsv('\n')).toEqual([['']]);
    expect(parseTsv('\r\n')).toEqual([['']]);
  });
  it('LF, CRLF and CR end lines; one trailing line break is ignored, a second one is an empty row', () => {
    expect(parseTsv('a\tb\nc\td')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseTsv('a\tb\r\nc\td\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(parseTsv('a\rb\r')).toEqual([['a'], ['b']]);
    expect(parseTsv('a\n\n')).toEqual([['a'], ['']]);
    expect(parseTsv('a\t\t')).toEqual([['a', '', '']]);
  });
  it('quoted cells hold tabs, line breaks and doubled quotes, as Excel, Numbers and Google Sheets write them', () => {
    expect(parseTsv('"a\tb"\t"line 1\nline 2"\t"say ""hi"""\r\n')).toEqual([['a\tb', 'line 1\nline 2', 'say "hi"']]);
    expect(parseTsv('"x\r\ny"\tz\nw\t""')).toEqual([['x\r\ny', 'z'], ['w', '']]);
  });
  it('a quote that does not close the field is text: the field is taken as it is', () => {
    expect(parseTsv('"abc\tdef')).toEqual([['"abc', 'def']]);
    expect(parseTsv('"ab"c\td')).toEqual([['"ab"c', 'd']]);
    expect(parseTsv('5" disk\t2')).toEqual([['5" disk', '2']]);
  });
  it('ragged rows keep their own lengths', () => {
    expect(parseTsv('a\tb\tc\nd\ne\tf')).toEqual([['a', 'b', 'c'], ['d'], ['e', 'f']]);
  });
  it("exactly one formula quote is removed (csvUnprefix); other quotes stay", () => {
    expect(parseTsv("'=SUM(A1)\t'@x\t'-7\t'plain\t''=x")).toEqual([['=SUM(A1)', '@x', '-7', "'plain", "''=x"]]);
    expect(parseTsv('"\'=HYPERLINK(""https://x.test"")"')).toEqual([['=HYPERLINK("https://x.test")']]);
    // Leading =, +, -, @ without the quote are text as they are.
    expect(parseTsv('=1+1\t+2\t-3\t@4')).toEqual([['=1+1', '+2', '-3', '@4']]);
  });
  it('round trip: what toTsv writes parses back to the same texts (but a stored "\'=…", #822\'s documented limit)', () => {
    const filas = [['=a', 'b\tc', 'd\ne', '"q"', '', '@'], ['x', 'y', 'z', 'w', 'v', 'u']];
    expect(parseTsv(toTsv(filas))).toEqual(filas);
    expect(parseTsv(toTsv([["'=x"]]))).toEqual([['=x']]);
  });
  it('round trip (QA of #811): every N × M shape with empty cells at every edge reads back as the same rectangle', () => {
    const valores = ['', 'a', 'b\nc'];
    for (let alto = 1; alto <= 3; alto += 1) {
      for (let ancho = 1; ancho <= 3; ancho += 1) {
        // Every filling of the rectangle with '' or a text, by counting in base 3 (27 cells at most: sampled).
        for (let n = 0; n < 3 ** (alto * ancho) && n < 400; n += 1) {
          let k = n;
          const filas = Array.from({ length: alto }, () => Array.from({ length: ancho }, () => { const v = valores[k % 3]!; k = Math.floor(k / 3); return v; }));
          expect(parseTsv(toTsv(filas))).toEqual(filas);
        }
      }
    }
    expect(parseTsv(toTsv([['a'], ['']]))).toEqual([['a'], ['']]);
    expect(parseTsv(toTsv([['', ''], ['', '']]))).toEqual([['', ''], ['', '']]);
    expect(parseTsv(toTsv([['a', ''], ['b', '']]))).toEqual([['a', ''], ['b', '']]);
  });
  it('what Excel and Numbers put on the clipboard (every row ended by CRLF or LF) reads as its rectangle', () => {
    expect(parseTsv('a\r\n\r\n')).toEqual([['a'], ['']]);
    expect(parseTsv('a\t\r\nb\t\r\n')).toEqual([['a', ''], ['b', '']]);
    expect(parseTsv('\t\r\n\t\r\n')).toEqual([['', ''], ['', '']]);
  });
});
