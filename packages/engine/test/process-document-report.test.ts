/** The report blocks of the document writer (#984): contents, links, landscape pages, person-free names. */
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';

import { annotateElement, parseBpmn, readAnnotations, readElementLabels, type Refs } from '../src/bpmn/index.js';
import { messages, type Locale } from '../src/messages/index.js';
import {
  build,
  buildProcessDocument,
  catalogName,
  indexCatalog,
  toDocx,
  toHtml,
  type ProcessDocument,
  type ProcessDocumentInput,
} from '../src/process-document.js';
import { processesOf, type CatalogObject, type ProjectDocument } from '../src/project/index.js';
import { version } from '../src/version.js';
import { BEN_CARTER, DANA_KOWAL } from './project/fixtures/insights-hotel.js';
import { leakyHotelRepository, manualHotelRepository } from './project/fixtures/manual-hotel.js';

/** A grey PNG of any size. */
function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const sizes = Buffer.alloc(8);
    sizes.writeUInt32BE(data.length, 0);
    sizes.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([sizes.subarray(0, 4), body, sizes.subarray(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height, 200))),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

const REPORT: ProcessDocument = {
  locale: 'en',
  title: 'Manual',
  charts: [{ png: png(2000, 500) }],
  blocks: [
    { kind: 'title', text: 'Manual' },
    { kind: 'contents' },
    { kind: 'heading', level: 1, text: 'First chapter', anchor: 'person-ben-carter', pageBreakBefore: true },
    { kind: 'paragraph', text: 'Before the wide pages.' },
    { kind: 'heading', level: 1, text: 'Wide chapter', pageBreakBefore: true, landscape: true },
    { kind: 'image', alt: 'Diagram of Wide chapter', chart: 0, landscape: true },
    { kind: 'table', headers: ['Name', 'Kind', 'Where'], rows: [['Deposit', 'check', 'desk']], rowAnchors: ['constructor'], landscape: true },
    { kind: 'heading', level: 2, text: 'After them' },
    { kind: 'heading', level: 3, text: 'Third level' },
    {
      kind: 'table',
      headers: ['Object', 'Note'],
      rows: [['Deposit', 'the first chapter'], ['No link', 'none']],
      links: [['constructor', 'person-ben-carter'], ['toString']],
    },
  ],
};

const partsOf = (doc: ProcessDocument): Record<string, string> =>
  Object.fromEntries(Object.entries(unzipSync(toDocx(doc))).map(([name, bytes]) => [name, strFromU8(bytes)]));

const all = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((m) => m[1]!);

function expectWellFormed(xml: string): void {
  const parsed = new new JSDOM('').window.DOMParser().parseFromString(xml, 'application/xml');
  expect(parsed.getElementsByTagName('parsererror')).toHaveLength(0);
}

describe('report blocks in Word (#984)', () => {
  const parts = partsOf(REPORT);
  const document = parts['word/document.xml']!;

  test('every part is XML, with no docProps', () => {
    for (const [name, xml] of Object.entries(parts)) if (/\.(xml|rels)$/.test(name)) expectWellFormed(xml);
    expect(Object.keys(parts).filter((name) => name.startsWith('docProps/'))).toEqual([]);
  });

  test('the contents is a TOC field with a cached, linked result and no update prompt', () => {
    expect(document).toContain('<w:instrText xml:space="preserve"> TOC \\o "1-1" \\h </w:instrText>');
    expect(all(document, /w:fldCharType="(\w+)"/g)).toEqual(['begin', 'separate', 'end']);
    expect(all(document, /<w:pStyle w:val="TOC1"\/><\/w:pPr>.*?<w:hyperlink [^>]*><w:r><w:t xml:space="preserve">([^<]*)/g))
      .toEqual(['First chapter', 'Wide chapter']);
    expect(Object.values(parts).join('')).not.toContain('updateFields');
  });

  test('every link names a bookmark, and names and ids are unique', () => {
    const names = all(document, /<w:bookmarkStart w:id="\d+" w:name="([^"]*)"/g);
    const ids = all(document, /<w:bookmarkStart w:id="(\d+)"/g);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(ids).size).toBe(ids.length);
    expect(all(document, /<w:bookmarkEnd w:id="(\d+)"/g)).toEqual(ids);
    for (const name of names) expect(name).toMatch(/^_Toc\d+$/);
    const links = all(document, /<w:hyperlink w:anchor="([^"]*)"/g);
    // Two entries of the contents and the two cells whose anchor exists.
    expect(links).toHaveLength(4);
    for (const link of links) expect(names).toContain(link);
    expect(document).not.toContain('person-ben-carter');
  });

  test('a landscape run is a section of its own, with a wider picture and table', () => {
    const sections = document.match(/<w:sectPr>.*?<\/w:sectPr>/g)!;
    expect(sections).toHaveLength(3);
    expect(sections.filter((s) => s.includes('w:orient="landscape"'))).toEqual([sections[1]]);
    expect(sections[1]).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>');
    expect(document).toContain('<wp:extent cx="8863330" cy="2215833"/>');
    const grid = all(all(document, /<w:tblGrid>(.*?)<\/w:tblGrid>/g)[0]!, /w:w="(\d+)"/g).map(Number);
    const sum = grid.reduce((a, b) => a + b);
    expect(sum).toBeLessThanOrEqual(13958);
    expect(sum).toBeGreaterThan(9026);
    // The first section has its own page breaks; the block that opens a section needs none.
    expect(document.match(/<w:pageBreakBefore\/>/g)).toHaveLength(1);
  });

  test('rows do not split, pictures are stored, and every embed has its relationship and part', () => {
    expect(document.match(/<w:tr>/g)!.length).toBe(document.match(/<w:cantSplit\/>/g)!.length);
    expect(document.match(/<w:tblHeader\/>/g)).toHaveLength(2);
    expect(parts['word/styles.xml']).toContain('<w:name w:val="heading 3"/>');
    const rels = parts['word/_rels/document.xml.rels']!;
    for (const rid of all(document, /r:embed="([^"]*)"/g)) {
      const target = new RegExp(`Id="${rid}" [^>]*Target="([^"]*)"`).exec(rels)![1]!;
      expect(parts[`word/${target}`]).toBeDefined();
    }
    // Stored: the zip is at least as long as the picture itself.
    const big = png(2000, 2000);
    expect(toDocx({ ...REPORT, charts: [{ png: big }] }).length).toBeGreaterThan(big.length);
  });

  test('a contents block with no heading writes no field', () => {
    const empty = partsOf({ locale: 'en', title: 't', blocks: [{ kind: 'title', text: 't' }, { kind: 'contents' }] });
    expect(empty['word/document.xml']).not.toContain('fldChar');
  });
});

describe('report blocks in HTML (#984)', () => {
  const html = toHtml(REPORT);

  test('links resolve, one h1, no level skipped, pictures described, nothing fetched', () => {
    const ids = all(html, / id="([^"]*)"/g);
    expect(new Set(ids).size).toBe(ids.length);
    const links = all(html, /href="#([^"]*)"/g);
    expect(links).toHaveLength(4);
    for (const link of links) expect(ids).toContain(link);
    const levels = all(html, /<h([1-6])[ >]/g).map(Number);
    expect(levels.filter((l) => l === 1)).toHaveLength(1);
    levels.forEach((level, at) => expect(level).toBeLessThanOrEqual((levels[at - 1] ?? 0) + 1));
    for (const image of html.match(/<img [^>]*>/g)!) expect(image).toMatch(/ alt="[^"]+"/);
    expect(html).not.toMatch(/src="https?:|<link/);
    expect(html).not.toContain('person-ben-carter');
  });

  test('main, nav, scoped headers and one wide wrapper', () => {
    expect(html).toContain('<body>\n<main>\n');
    expect(html).toContain('<nav aria-label="Contents"><ol><li><a href="#_Toc1">First chapter</a></li>');
    expect(html).toContain('<th scope="col">Name</th>');
    expect(html.match(/<div class="wide">/g)).toHaveLength(1);
    expect(html).toContain('@page wide{size:A4 landscape}');
    expect(html).toContain('<h2 id="_Toc2" class="pb">Wide chapter</h2>');
    expect(toHtml({ ...REPORT, locale: 'es' })).toContain('<nav aria-label="Contenido">');
  });
});

describe('documents without the new blocks (#984)', () => {
  /** The hashes of the writer before #984, on a hand-built document: the engine version is taken out. */
  test('are written byte for byte as before', () => {
    // Fixed bytes: a deflate of our own could differ between machines.
    const picture = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    const doc: ProcessDocument = {
      locale: 'en',
      title: 'Golden',
      png: picture,
      charts: [{ png: picture, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"/>' }],
      blocks: [
        { kind: 'title', text: 'Golden <&>' },
        { kind: 'image', alt: 'Diagram' },
        { kind: 'heading', level: 1, text: 'One' },
        { kind: 'paragraph', label: 'Label', text: 'two\nlines\tand a tab' },
        { kind: 'heading', level: 2, text: 'Two' },
        { kind: 'image', alt: 'Chart', chart: 0 },
        { kind: 'table', headers: ['a', 'b'], rows: [['1', ''], ['2']] },
      ],
    };
    const sha = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
    // The parts, not the zip: its deflate stream is fflate's to choose.
    const docx = Object.entries(unzipSync(toDocx(doc))).map(([name, bytes]) => `${name} ${sha(bytes)}`);
    expect(sha(docx.join('\n'))).toBe('1755da4254ae3778f363c3f20467bccea2d96ad8c3af99a7f26e93598fb2554f');
    expect(sha(toHtml(doc).replaceAll(version, 'VERSION'))).toBe('f2dea2eb37ad6f1b8c856d23b04b828c713cf99a38156d8d7633f8628350e249');
  });
});

async function inputOf(document: ProjectDocument, slug: string, locale: Locale = 'en'): Promise<ProcessDocumentInput> {
  const process = processesOf(document).find((p) => p.slug === slug)!;
  const xml = process.model.xml;
  const { ir, subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types } = await parseBpmn(xml);
  return {
    ir, annotations: await readAnnotations(xml), subprocesses, lanes, nodeLanes, laneParents, pool, poolName, types,
    title: process.name, date: '2026-12-22', locale, catalog: document.catalog,
  };
}

/** Everything both formats say, the parts of the `.docx` included. */
const written = (doc: ProcessDocument): string => toHtml(doc) + Object.values(partsOf(doc)).join('');

describe('persons left out (#984)', () => {
  const LEAKS = ['Ben Carter', 'Dana Kowal', BEN_CARTER, DANA_KOWAL];

  test.each(['en', 'es'] as const)('check-in of the leaky hotel, %s', async (locale) => {
    const input = await inputOf(await leakyHotelRepository(), 'check-in', locale);
    const omitted = messages(locale).cli.docPersonOmitted();
    const without = build({ ...input, withoutPersons: true });
    const text = written(without);
    for (const leak of LEAKS) expect(text).not.toContain(leak);
    const paragraphs = without.blocks.flatMap((b) => (b.kind === 'paragraph' ? [b.text] : []));
    expect(paragraphs).toContain(`R: ${omitted}`);
    const rows = without.blocks.flatMap((b) => (b.kind === 'table' ? b.rows : []));
    expect(rows.find((row) => row[0] === 'Overbooking')![1]).toBe(omitted);
    // Without the flag, today's output: the id, as not in the catalog.
    expect(written(buildProcessDocument(input))).toContain(messages(locale).cli.docNotInCatalog(BEN_CARTER));
  });

  const withRefs = async (refs: Refs, roleRef: string, catalog: readonly CatalogObject[] | undefined) => {
    const repository = await manualHotelRepository();
    const process = processesOf(repository).find((p) => p.slug === 'check-in')!;
    const xml = await annotateElement(process.model.xml, 'Task_Verify', { refs, responsibilities: [{ type: 'R', roleRef }] });
    const input = await inputOf(repository, 'check-in');
    const blocks = build({ ...input, annotations: await readAnnotations(xml), catalog, withoutPersons: true }).blocks;
    // The lines of the annotated element's own section.
    const from = blocks.findIndex((b) => b.kind === 'heading' && b.text === 'Verify booking') + 1;
    const own = blocks.slice(from, blocks.findIndex((b, at) => at >= from && b.kind === 'heading'));
    const lines = new Map(own.flatMap((b) => (b.kind === 'paragraph' && b.label !== undefined ? [[b.label, b.text] as const] : [])));
    return { blocks, lines, text: JSON.stringify(blocks) };
  };
  const OMITTED = 'a person (name left out)';

  test('a risk ref with no risk in the catalog, and a hand-written person id no object has', async () => {
    const person: CatalogObject = { type: 'person', id: 'person-ben-carter', name: 'Ben Carter', revision: 1 };
    for (const catalog of [[person], [], undefined]) {
      const { lines, text } = await withRefs({ riskRef: ['person-ben-carter'] }, 'person-ana-rivera', catalog);
      expect(lines.get('lila:riskRef')).toBe(OMITTED);
      expect(lines.get('Responsibilities (RACI)')).toBe(`R: ${OMITTED}`);
      expect(text).not.toContain('person-');
    }
  });

  test('`constructor`: the role and the risk by their names; without the role, the person', async () => {
    const of = (type: string, name: string): CatalogObject => ({ type, id: 'constructor', name, revision: 1 });
    const a = [of('risk', 'Archived records lost'), of('role', 'Archivist'), of('person', 'Ben Carter')];
    const both = await withRefs({ riskRef: ['constructor'] }, 'constructor', a);
    expect(both.lines.get('lila:riskRef')).toBe('Archived records lost');
    expect(both.lines.get('Responsibilities (RACI)')).toBe('R: Archivist');
    const without = await withRefs({ riskRef: ['constructor'] }, 'constructor', a.filter((o) => o.type !== 'role'));
    expect(without.lines.get('Responsibilities (RACI)')).toBe(`R: ${OMITTED}`);
    expect(without.text).not.toContain('Ben Carter');
  });

  test('catalogName takes a type for the catalog fields that have no BPMN kind', () => {
    const index = indexCatalog([{ type: 'unit', id: 'u', name: 'Front office', revision: 1 }]);
    expect(catalogName(index, 'unit', 'u', 'en', true)).toBe('Front office');
    expect(catalogName(index, 'unit', 'person-x', 'en', true)).toBe(OMITTED);
    expect(catalogName(index, 'position', 'toString', 'en', true)).toBe('toString (not in catalog)');
  });

  test('chapter mode: no title, date or generated-by, headings one level down', async () => {
    const repository = await manualHotelRepository();
    const input = await inputOf(repository, 'check-in');
    const today = build(input).blocks;
    const chapter = build(input, undefined, { chapter: await readElementLabels(processesOf(repository).find((p) => p.slug === 'check-in')!.model.xml) }).blocks;
    const headings = (blocks: ProcessDocument['blocks']) => blocks.flatMap((b) => (b.kind === 'heading' ? [[b.level, b.text] as const] : []));
    // The unnamed start and end events have nothing to say: no section, one line that counts them.
    const listed = headings(today).filter(([, text]) => text !== 'Start_1' && text !== 'End_1');
    expect(headings(chapter)).toEqual(listed.map(([level, text]) => [level + 1, text]));
    expect(chapter.slice(0, 1)).toEqual([{ kind: 'heading', level: 2, text: 'Process description' }]);
    expect(chapter).toContainEqual({ kind: 'paragraph', text: '2 elements without a name or details are not listed.' });
    expect(chapter.flatMap((b) => (b.kind === 'paragraph' && b.label !== undefined ? [b.label] : []))).not.toContain('Id');
  });
});

describe('several links, picture scale and repeated pictures (#985)', () => {
  const rows = (links: NonNullable<Extract<ProcessDocument['blocks'][number], { kind: 'table' }>['links']>): ProcessDocument => ({
    locale: 'en',
    title: 't',
    blocks: [
      { kind: 'heading', level: 1, text: 'A', anchor: 'a' },
      { kind: 'heading', level: 1, text: 'B', anchor: 'b' },
      { kind: 'heading', level: 1, text: 'C', anchor: 'c' },
      { kind: 'table', headers: ['Used in'], rows: [['A, B, C']], links },
    ],
  });

  test('a cell with three links, in both formats; a list of one is written as the single link', () => {
    const three = rows([[[{ text: 'A', anchor: 'a' }, { text: 'B', anchor: 'b' }, { text: 'C', anchor: 'c' }]]]);
    expect(all(partsOf(three)['word/document.xml']!, /<w:hyperlink w:anchor="([^"]*)"/g)).toEqual(['_Toc1', '_Toc2', '_Toc3']);
    expectWellFormed(partsOf(three)['word/document.xml']!);
    expect(toHtml(three)).toContain('<td><a href="#_Toc1">A</a>, <a href="#_Toc2">B</a>, <a href="#_Toc3">C</a></td>');
    const single = rows([['a']]);
    const listed = rows([[[{ text: 'A, B, C', anchor: 'a' }]]]);
    expect(toDocx(listed)).toEqual(toDocx(single));
    expect(toHtml(listed)).toBe(toHtml(single));
  });

  test('a chart and the diagram used twice have no repeated docPr id', () => {
    const document = partsOf({
      locale: 'en',
      title: 't',
      png: png(10, 10),
      charts: [{ png: png(10, 10) }, { png: png(10, 10) }],
      blocks: [undefined, 0, 0, 1, undefined].map((chart) => ({ kind: 'image', alt: 'x', ...(chart === undefined ? {} : { chart }) })),
    })['word/document.xml']!;
    const ids = all(document, /<wp:docPr id="(\d+)"/g);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(all(document, /<pic:cNvPr id="(\d+)"/g)).toEqual(ids);
  });
});
