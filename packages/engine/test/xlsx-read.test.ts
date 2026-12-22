/**
 * `readWorkbook` and number formats (#822): numeric cells whose style is a date or time format are
 * listed in `ReadSheet.dates`; everything else reads as before, a workbook without `styles.xml` too.
 */
import { strToU8, zipSync } from 'fflate';
import { describe, expect, test, vi } from 'vitest';

import { dateStyles, readWorkbook } from '../src/xlsx-read.js';
import { workbook } from '../src/xlsx.js';

function book(cells: string, styles?: string): Uint8Array {
  const files: Record<string, Uint8Array> = {
    'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`),
  };
  if (styles !== undefined) files['xl/styles.xml'] = strToU8(styles);
  return zipSync(files);
}

const STYLES =
  '<styleSheet><numFmts count="4"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.###"/>' +
  '<numFmt numFmtId="166" formatCode="&quot;day&quot; 0"/><numFmt numFmtId="167" formatCode="[h]:mm"/></numFmts>' +
  '<cellXfs count="7"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="10"/></cellXfs></styleSheet>';

describe('date styles', () => {
  test('built-in ids 14–22 and 45–47 and custom date or time codes are dates; numbers, quoted text and percentages are not', () => {
    expect([...dateStyles(STYLES)]).toEqual([1, 2, 5]);
    expect(dateStyles(undefined).size).toBe(0);
  });

  test('a numeric cell with a date style is listed; text and booleans with it are not', () => {
    const cells = '<c r="A1" s="1"><v>45000</v></c><c r="B1" s="3"><v>45000</v></c><c r="C1" s="2" t="inlineStr"><is><t>x</t></is></c><c r="D1" s="5"><v>0.5</v></c><c r="E1" t="d"><v>2026-12-08</v></c>';
    const [sheet] = readWorkbook(book(cells, STYLES));
    expect(sheet!.rows).toEqual([[45000, 45000, 'x', 0.5, '2026-12-08']]);
    expect(sheet!.dates).toEqual([
      { row: 1, column: 0 },
      { row: 1, column: 3 },
      { row: 1, column: 4 },
    ]);
  });

  test('without styles.xml, and for the workbooks the engine writes, nothing changes: no `dates`', () => {
    const [plain] = readWorkbook(book('<c r="A1" s="1"><v>45000</v></c>'));
    expect(plain).toEqual({ name: 'S', rows: [[45000]] });
    const written = readWorkbook(workbook([{ name: 'T', headers: ['a', 'b'], rows: [[1, 0.25]], formats: [undefined, 'percent'] }]));
    expect(written[0]!.dates).toBeUndefined();
  });

  test('a CR in a text cell is written as &#13; and read back', () => {
    const [sheet] = readWorkbook(workbook([{ name: 'T', headers: ['a'], rows: [['x\r\ny\rz\nw']] }]));
    expect(sheet!.rows[1]).toEqual(['x\r\ny\rz\nw']);
  });

  test('unclosed tags in styles.xml do not make the read quadratic (QA of #836)', () => {
    const started = performance.now();
    expect(dateStyles('<cellXfs>'.repeat(200000)).size).toBe(0);
    expect(dateStyles(`<cellXfs>${'<xf>'.repeat(200000)}</cellXfs>`).size).toBe(0);
    expect(dateStyles('<xf '.repeat(200000)).size).toBe(0);
    expect(dateStyles('<numFmt '.repeat(200000)).size).toBe(0);
    expect(dateStyles(`<numFmt ${'a'.repeat(200000)}/><cellXfs><xf ${'a'.repeat(200000)}/></cellXfs>`).size).toBe(0);
    expect(dateStyles(`<numFmt numFmtId="200" formatCode="${'['.repeat(200000)}"/><cellXfs><xf numFmtId="200"/></cellXfs>`).size).toBe(0);
    expect([...dateStyles('<cellXfs count="2"><xf numFmtId="0"><alignment/></xf><xf numFmtId="14"/></cellXfs>')]).toEqual([1]);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('percentage cells and the date system (#963)', () => {
  const PERCENTS =
    '<styleSheet><numFmts count="6"><numFmt numFmtId="164" formatCode="0.0%"/><numFmt numFmtId="165" formatCode="0 &quot;%&quot;"/>' +
    '<numFmt numFmtId="166" formatCode="0\\%"/><numFmt numFmtId="167" formatCode="[$%-409]0"/><numFmt numFmtId="168" formatCode="0_%;0*%"/>' +
    '<numFmt numFmtId="169" formatCode="\\&quot;0%"/></numFmts><cellXfs count="10"><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="10"/>' +
    '<xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="168"/><xf numFmtId="169"/><xf numFmtId="2"/></cellXfs></styleSheet>';

  test('numbers with format 9, 10 or a percentage code are listed; a literal % and text are not', () => {
    const cells =
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => `<c s="${s}"><v>0.95</v></c>`).join('') + '<c s="1" t="inlineStr"><is><t>x</t></is></c>';
    const [sheet] = readWorkbook(book(cells, PERCENTS));
    expect(sheet!.rows[0]).toEqual([...Array<number>(9).fill(0.95), 'x']);
    expect(sheet!.percents).toEqual([0, 1, 2, 7].map((column) => ({ row: 1, column })));
  });

  test('a percentage column of a workbook the engine writes is listed', () => {
    const [sheet] = readWorkbook(workbook([{ name: '__proto__', headers: ['a', 'constructor'], rows: [[1, 0.25]], formats: ['number', 'percent'] }]));
    expect(sheet).toEqual({ name: '__proto__', rows: [['a', 'constructor'], [1, 0.25]], percents: [{ row: 2, column: 1 }] });
  });

  test.each([
    ['<workbookPr date1904="1"/>', true],
    ['<x:workbookPr defaultThemeVersion="1" date1904="true"></x:workbookPr>', true],
    ['<workbookPr date1904="0"/>', false],
    ['<workbookPr date1904="false"/>', false],
    ['<workbookPr/>', false],
    ['', false],
  ])('%s', (properties, from1904) => {
    const sheets = readWorkbook(zipSync({
      'xl/workbook.xml': strToU8(`<workbook>${properties}<sheets><sheet name="constructor"/><sheet name="H" state="hidden"/></sheets></workbook>`),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row><c><v>45000</v></c></row></sheetData></worksheet>'),
    }));
    const flag = from1904 ? { date1904: true } : {};
    expect(sheets).toStrictEqual([{ name: 'constructor', rows: [[45000]], ...flag }, { name: 'H', rows: [], hidden: true, ...flag }]);
  });

  test('a format code is classified once, however many cell formats use it (QA of #983)', () => {
    const code = '\\'.repeat(255);
    const styles = `<styleSheet><numFmts><numFmt numFmtId="1" formatCode="${code}"/></numFmts><cellXfs>${'<xf numFmtId="1"/>'.repeat(1000)}</cellXfs></styleSheet>`;
    const bytes = book('<c s="1"><v>1</v></c>', styles);
    const replace = vi.spyOn(String.prototype, 'replace');
    readWorkbook(bytes);
    const overTheCode = replace.mock.contexts.filter((text) => text === code).length;
    replace.mockRestore();
    // Decoding the attribute and the two classifications, not one of each per `xf`.
    expect(overTheCode).toBeLessThan(10);
  });

  test('a broken reference in another workbookPr attribute reads as before (QA of #983)', () => {
    const read = (properties: string) =>
      readWorkbook(zipSync({ 'xl/workbook.xml': strToU8(`<workbook>${properties}<sheets><sheet name="a"/></sheets></workbook>`) }));
    expect(read('<workbookPr codeName="&#1114112;"/>')).toStrictEqual([{ name: 'a', rows: [] }]);
    expect(read('<workbookPr codeName="&#1114112;" date1904="1"/>')).toStrictEqual([{ name: 'a', rows: [], date1904: true }]);
  });

  test('100,000 formats and unclosed workbookPr tags stay linear', () => {
    const started = performance.now();
    const styles =
      `<styleSheet><numFmts>${Array.from({ length: 100_000 }, (_, i) => `<numFmt numFmtId="${200 + i}" formatCode="${'&quot;'.repeat(3)}${'['.repeat(20)}0%"/>`).join('')}</numFmts>` +
      `<cellXfs>${Array.from({ length: 100_000 }, (_, i) => `<xf numFmtId="${200 + i}"/>`).join('')}</cellXfs></styleSheet>`;
    expect(readWorkbook(book('<c s="1"><v>1</v></c>', styles))).toHaveLength(1);
    readWorkbook(zipSync({ 'xl/workbook.xml': strToU8('<workbookPr '.repeat(200_000)) }));
    expect(performance.now() - started).toBeLessThan(4000);
  });
});

describe('unclosed tags are read in linear time (#1051)', () => {
  const W = 'xl/worksheets/sheet1.xml';
  const crafted: Record<string, (n: number) => [string, string]> = {
    row: (n) => [W, '<row>'.repeat(n)],
    'row without ">"': (n) => [W, '<row '.repeat(n)],
    c: (n) => [W, `<row>${'<c>'.repeat(n)}</row>`],
    v: (n) => [W, `<row><c>${'<v>'.repeat(n)}</c></row>`],
    is: (n) => [W, `<row><c t="inlineStr">${'<is>'.repeat(n)}</c></row>`],
    'cell reference of digits': (n) => [W, `<row><c r="${'1'.repeat(n)}a"><v>1</v></c></row>`],
    si: (n) => ['xl/sharedStrings.xml', '<si>'.repeat(n)],
    t: (n) => ['xl/sharedStrings.xml', `<si>${'<t>'.repeat(n)}</si>`],
    rPh: (n) => ['xl/sharedStrings.xml', `<si>${'<rPh>'.repeat(n)}</si>`],
    DOCTYPE: (n) => [W, '<!DOCTYPE '.repeat(n)],
    'DOCTYPE subset': (n) => [W, '<!DOCTYPE['.repeat(n)],
    sheet: (n) => ['xl/workbook.xml', '<sheet '.repeat(n)],
    Relationship: (n) => ['xl/_rels/workbook.xml.rels', '<Relationship '.repeat(n)],
  };

  /** Best of three, in ms: the noise of a loaded machine only adds time. */
  function best(part: string, xml: string): number {
    const bytes = zipSync({ 'xl/workbook.xml': strToU8('<sheet name="S"/>'), [part]: strToU8(xml) });
    return Math.min(
      ...[0, 1, 2].map(() => {
        const started = performance.now();
        try {
          readWorkbook(bytes);
        } catch (error) {
          expect(error).toHaveProperty('reason', 'out-of-bounds');
        }
        return performance.now() - started;
      }),
    );
  }

  test.each(Object.entries(crafted))('%s: 8 times the tags takes about 8 times as long, not 64', (_name, make) => {
    // The floor keeps a sub-millisecond reading from making the ratio noise.
    const small = Math.max(best(...make(10_000)), 3);
    expect(best(...make(80_000)) / small).toBeLessThan(24);
  }, 120_000);

  test('what follows an unclosed tag is still read as before', () => {
    expect(readWorkbook(book('<c r="B1"><v>1</v><c r="C1"/><c r="D1"><v>2</v></c>'))[0]!.rows).toEqual([[null, 1]]);
    const [sheet] = readWorkbook(zipSync({
      'xl/workbook.xml': strToU8('<!DOCTYPE x [<!ENTITY a "<si>">] ><sheet name="S"/><sheet'),
      'xl/sharedStrings.xml': strToU8('<si><t>a</t><rPh><t>no</t></rPh><t/><rPh></si><si/><si><t>b</t></si><si>'),
      [W]: strToU8('<row r="1"><c t="s"><v>0</v></c><c t="s"><v>2</v></c></row><row><row r="2"/><row/>'),
    }));
    expect(sheet!.rows).toEqual([['a', 'b'], [], []]);
  });
});
