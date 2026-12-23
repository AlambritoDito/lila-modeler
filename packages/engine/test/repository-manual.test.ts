/** The repository manual (#985): one chapter per chosen process, in Word and HTML. */
import { crc32, deflateSync } from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';

import { syntheticOrgLila } from '../bench/synthetic-org-lila.js';
import { REF_KINDS } from '../src/bpmn/annotate.js';
import { annotateElement } from '../src/bpmn/index.js';
import { autoLayout } from '../src/bpmn/layout.js';
import { agentToolMessages, messages, type Locale } from '../src/messages/index.js';
import { buildProcessDocument, pictureScale, toDocx, toHtml } from '../src/process-document.js';
import {
  decodeLilaArchive,
  kpiReadings,
  measurementPath,
  processesOf,
  usageIndex,
  withProcesses,
  type CatalogObject,
  type KpiReading,
  type ProjectDocument,
} from '../src/project/index.js';
import { buildRepositoryManual, type RepositoryManualOptions } from '../src/repository-manual.js';
import { buildRiskReport } from '../src/risk-report.js';
import { BEN_CARTER, DANA_KOWAL } from './project/fixtures/insights-hotel.js';
import {
  CHECK_IN_TIME,
  CHECK_IN_TIME_SIMULATED,
  CHECK_IN_COST_SIMULATED,
  CHECK_IN_SCENARIO,
  GUEST_SATISFACTION,
  KPI_CATALOG,
  KPI_OBJECTS,
  kpiHotelRepository,
  kpiHotelSimulated,
} from './project/fixtures/kpi-hotel.js';
import { CHECK_IN, TIME, TIME_ENTRY } from './project/fixtures/measurements-hotel.js';
import { leakyHotelRepository, manualHotelRepository } from './project/fixtures/manual-hotel.js';
import { FRONT_OFFICE, RECEPTION_DESK } from './project/fixtures/hotel.js';
import { OVERBOOKING, RECONCILIATION } from './project/fixtures/risk-hotel.js';
import { versionsHotel } from './project/fixtures/versions-hotel.js';

/** A PNG of any size, padded to `bytes`. */
function png(width: number, height: number, bytes = 0): Uint8Array {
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
  const file = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc(16))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return new Uint8Array(Buffer.concat([file, Buffer.alloc(Math.max(0, bytes - file.length))]));
}

const options = (more: Partial<RepositoryManualOptions> = {}): RepositoryManualOptions => ({ date: '2026-12-22', locale: 'en', format: 'html', ...more });

async function html(document: ProjectDocument, more: Partial<RepositoryManualOptions> = {}) {
  const manual = await buildRepositoryManual(document, options(more));
  const text = toHtml(manual.doc);
  return { ...manual, text, dom: new JSDOM(text).window.document };
}

async function docx(document: ProjectDocument, more: Partial<RepositoryManualOptions> = {}) {
  const manual = await buildRepositoryManual(document, options({ format: 'docx', ...more }));
  const zip = unzipSync(toDocx(manual.doc));
  const xml = strFromU8(zip['word/document.xml']!);
  return { ...manual, zip, xml };
}

const texts = (dom: Document, selector: string): string[] => [...dom.querySelectorAll(selector)].map((e) => e.textContent!);

/** The elements of the chapter headed `name`, up to the next chapter. */
function chapter(dom: Document, name: string): Element[] {
  const all = [...dom.querySelectorAll('h1, h2, h3, h4, p, img, table')];
  const from = all.findIndex((e) => e.tagName === 'H2' && e.textContent === name);
  const to = all.findIndex((e, at) => at > from && e.tagName === 'H2');
  return all.slice(from, to === -1 ? undefined : to);
}

async function withXml(document: ProjectDocument, slug: string, change: (xml: string) => string | Promise<string>, name?: string): Promise<ProjectDocument> {
  const processes = await Promise.all(processesOf(document).map(async (p) =>
    p.slug === slug ? { ...p, name: name ?? p.name, model: { ...p.model, xml: await change(p.model.xml) } } : p));
  return withProcesses(document, processes, { repository: true });
}

/** A process of `count` tasks in one column, with its DI. */
function column(count: number): string {
  const ids = ['s', ...Array.from({ length: count }, (_, i) => `t${i}`), 'e'];
  const node = (id: string, at: number): string => (at === 0 ? `<startEvent id="${id}"/>` : at === ids.length - 1 ? `<endEvent id="${id}"/>` : `<task id="${id}" name="Step ${at}"/>`);
  return (
    '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" ' +
    'xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="d" targetNamespace="x">' +
    `<process id="Process_long" isExecutable="true">${ids.map(node).join('')}` +
    ids.slice(1).map((id, i) => `<sequenceFlow id="f${i}" sourceRef="${ids[i]}" targetRef="${id}"/>`).join('') +
    '</process><bpmndi:BPMNDiagram id="D"><bpmndi:BPMNPlane id="P" bpmnElement="Process_long">' +
    ids.map((id, i) => `<bpmndi:BPMNShape id="di_${id}" bpmnElement="${id}"><dc:Bounds x="100" y="${i * 140}" width="100" height="80"/></bpmndi:BPMNShape>`).join('') +
    '</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></definitions>'
  );
}

const CHAPTERS = ['Check-in', 'Billing', 'Check-out', 'Archive'];
/** The annex headings of the manual hotel (#986), in their order. */
const ANNEXES = ['Roles', 'Units', 'Positions', 'Systems', 'Documents', 'Risks', 'Controls'];

/** The cells of the «Calls between processes» tables. */
const callCells = (dom: Document): Element[] =>
  [...dom.querySelectorAll('h3')].filter((h) => h.textContent === 'Calls between processes').flatMap((h) => [...h.nextElementSibling!.querySelectorAll('td')]);

describe('the repository manual (#985)', () => {
  test('HTML: cover, contents, a chapter per process, diagrams, landscape pages, the missing one said', async () => {
    const { dom, notes, text } = await html(await manualHotelRepository());
    expect(texts(dom, 'nav li a')).toEqual([...CHAPTERS, ...ANNEXES]);
    expect(texts(dom, 'h2')).toEqual([...CHAPTERS, ...ANNEXES]);
    const images = [...dom.querySelectorAll('img')];
    expect(images.map((i) => i.alt)).toEqual(['Diagram of Check-in', 'Diagram of Billing', 'Diagram of Check-out']);
    expect(images.map((i) => i.closest('.wide') !== null)).toEqual([true, false, true]);
    // The heading and the diagram of Check-in are in one run, and no chapter holds only its heading.
    const heading = [...dom.querySelectorAll('h2')][0]!;
    expect(heading.parentElement).toBe(images[0]!.parentElement);
    for (const name of CHAPTERS) expect(chapter(dom, name).length).toBeGreaterThan(2);
    expect(chapter(dom, 'Archive').map((e) => e.textContent)).toContain('This process has no diagram.');
    expect(notes).toEqual(['Archive: This process has no diagram.']);
    expect(dom.querySelector('h1')!.textContent).toBe((await manualHotelRepository()).name);
    expect(text).toContain('Processes included: 4 of 4 in the repository.');
  });

  test('each chapter has the headings of the process document, one level lower, and no scenario', async () => {
    const repository = await manualHotelRepository();
    const { doc } = await buildRepositoryManual(repository, options());
    const headings = doc.blocks.flatMap((b) => (b.kind === 'heading' ? [`${b.level} ${b.text}`] : []));
    let from = 0;
    const tree = new Set(doc.blocks.flatMap((b, at) => (b.kind === 'heading' && b.text === 'Calls between processes'
      ? [processesOf(repository)[doc.blocks.slice(0, at).filter((h) => h.kind === 'heading' && h.level === 1).length - 1]!.slug]
      : [])));
    for (const [at, process] of processesOf(repository).entries()) {
      const { xml } = process.model;
      const { parseBpmn, readAnnotations } = await import('../src/bpmn/index.js');
      const parsed = await parseBpmn(xml);
      const today = buildProcessDocument({ ...parsed, annotations: await readAnnotations(xml), title: process.name, date: '2026-12-22', catalog: repository.catalog, withoutPersons: true })
        .blocks.flatMap((b) => (b.kind === 'heading' && !/_\d+$/.test(b.text) ? [`${b.level + 1} ${b.text}`] : []));
      if (tree.has(process.slug)) today.unshift('2 Calls between processes');
      // #986: the catalog table comes after the diagram, before what the process document says.
      today.splice(tree.has(process.slug) ? 1 : 0, 0, '2 Catalog objects of this process');
      const start = headings.indexOf(`1 ${CHAPTERS[at]}`, from);
      from = start + 1 + today.length;
      expect(headings.slice(start + 1, from)).toEqual(today);
    }
    expect(headings.slice(from)).toEqual(ANNEXES.map((name) => `1 ${name}`));
    expect(headings.join('\n')).not.toMatch(/Scenario|Results/);
  });

  test('a choice of processes: project order, links only between the included ones', async () => {
    const repository = await manualHotelRepository();
    const one = await html(repository, { processes: ['check-in'] });
    expect(texts(one.dom, 'h2').filter((h) => !ANNEXES.includes(h))).toEqual(['Check-in']);
    expect(callCells(one.dom).map((e) => e.textContent)).toContain('Billing');
    expect(callCells(one.dom).filter((td) => td.querySelector('a') !== null)).toHaveLength(0);
    const two = await html(repository, { processes: ['billing', 'check-in'] });
    expect(texts(two.dom, 'h2').filter((h) => !ANNEXES.includes(h))).toEqual(['Check-in', 'Billing']);
    const links = callCells(two.dom).flatMap((td) => [...td.querySelectorAll('a')]);
    expect(links.map((a) => a.textContent)).toEqual(['Billing', 'Check-in']);
    for (const link of links) expect(two.dom.getElementById(link.getAttribute('href')!.slice(1))!.textContent).toBe(link.textContent);
    await expect(html(repository, { processes: ['nope'] })).rejects.toThrow('"nope"');
    await expect(html(repository, { processes: [] })).rejects.toThrow(messages('en').cli.manualNoProcess());
  });

  test('Word: a picture per diagram within the limits; none without a rasteriser, said on the cover', async () => {
    const repository = await manualHotelRepository();
    const asked: [number, number][] = [];
    const with_ = await docx(repository, { rasterize: async (_svg, w, h) => (asked.push([w, h]), png(w, h)) });
    expect(asked).toHaveLength(3);
    for (const [w, h] of asked) {
      expect(Math.max(w, h)).toBeLessThanOrEqual(8192);
      expect(w * h).toBeLessThanOrEqual(16_000_000);
    }
    expect(Object.keys(with_.zip).filter((n) => n.startsWith('word/media/'))).toHaveLength(3);
    // The pictures are 2x: they are placed by the size of the diagram, not of the PNG.
    expect(Number(/<wp:extent cx="(\d+)"/.exec(with_.xml)![1])).toBeLessThanOrEqual((asked[0]![0] / 2) * 9525);
    // Each landscape section runs from a chapter's heading to its diagram: the picture's paragraph closes it.
    const closing = [...with_.xml.matchAll(/<w:sectPr><w:pgSz [^>]*w:orient="landscape".*?<\/w:sectPr><\/w:pPr><w:r><w:drawing>/g)];
    expect(closing).toHaveLength(2);
    for (const { index } of closing) {
      const section = with_.xml.slice(with_.xml.lastIndexOf('</w:sectPr>', index), index);
      expect(section).toContain('<w:pStyle w:val="Heading1"/>');
    }
    const without = await docx(repository);
    expect(Object.keys(without.zip).filter((n) => n.startsWith('word/media/'))).toEqual([]);
    expect(without.xml).toContain(messages('en').cli.manualNoRasterizer());
    // No chapter is landscape without pictures; the wide annexes after them are.
    expect(without.doc.blocks.slice(0, without.doc.blocks.findIndex((b) => b.kind === 'heading' && b.text === 'Roles')).some((b) => b.landscape === true)).toBe(false);
    expect(without.notes.filter((n) => n === messages('en').cli.manualNoRasterizer())).toHaveLength(1);
  });

  test('pictures past 48 MB are left out and said; a failing rasteriser does not fail the manual', async () => {
    const repository = await manualHotelRepository();
    const heavy = await docx(repository, { rasterize: async (_svg, w, h) => png(w, h, 20_000_000) });
    expect(Object.keys(heavy.zip).filter((n) => n.startsWith('word/media/'))).toHaveLength(2);
    expect(heavy.notes).toContain(`Check-out: ${messages('en').cli.manualTooLarge()}`);
    let calls = 0;
    const broken = await docx(repository, { rasterize: async (_svg, w, h) => { if (++calls === 2) throw new Error('canvas'); return png(w, h); } });
    expect(Object.keys(broken.zip).filter((n) => n.startsWith('word/media/'))).toHaveLength(2);
    expect(broken.notes).toContain(`Billing: ${messages('en').cli.manualRasterFailed()} canvas`);
  });

  test('a very long diagram: within the canvas limit, and the percentage said is the one in the file', async () => {
    const repository = await withXml(await manualHotelRepository(), 'billing', () => column(200));
    const asked: [number, number][] = [];
    const rasterize = async (_svg: string, w: number, h: number) => (asked.push([w, h]), png(w, h));
    const { xml, doc } = await docx(repository, { rasterize });
    expect(Math.max(...asked.flat())).toBeLessThanOrEqual(8192);
    // Portrait (billing), landscape (check-out widened) and very tall: the sentence equals the extent.
    const extents = [...xml.matchAll(/<wp:extent cx="(\d+)"/g)].map((m) => Number(m[1]));
    const images = doc.blocks.flatMap((b) => (b.kind === 'image' ? [b] : []));
    let said = 0;
    for (const [at, image] of images.entries()) {
      const chart = doc.charts![image.chart!]!;
      const scale = pictureScale(chart.size!, image.landscape === true, image.room);
      expect(extents[at]).toBe(Math.round(chart.size![0] * 9525 * scale));
      if (scale < 0.4) said++;
    }
    const percents = [...xml.matchAll(/The diagram is printed at (\d+) % of its size/g)].map((m) => Number(m[1]));
    expect(percents).toHaveLength(said);
    const tall = pictureScale(doc.charts![1]!.size!, false, images[1]!.room);
    expect(percents).toContain(Math.floor(tall * 100));
    // And a very wide one, on a landscape page.
    const wide = await docx(await withXml(await manualHotelRepository(), 'billing', () => column(40).replaceAll(/x="100" y="(\d+)"/g, 'x="$1" y="0"')), { rasterize });
    const chart = wide.doc.charts![1]!;
    const scale = pictureScale(chart.size!, true, wide.doc.blocks.flatMap((b) => (b.kind === 'image' ? [b.room] : []))[1]);
    expect(wide.xml).toContain(`printed at ${Math.floor(scale * 100)} % of its size`);
    expect(wide.xml).toContain(`<wp:extent cx="${Math.round(chart.size![0] * 9525 * scale)}"`);
  });

  /** A model whose drawing is exactly `width` × `height`: two tasks in opposite corners, 20 px of margin. */
  const sized = (width: number, height: number): string =>
    column(1).replace(/<bpmndi:BPMNShape[\s\S]*<\/bpmndi:BPMNShape>/, [['s', 0, 0], ['t0', width - 140, height - 120], ['e', 0, 0]]
      .map(([id, x, y]) => `<bpmndi:BPMNShape id="di_${id}" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="100" height="80"/></bpmndi:BPMNShape>`).join(''));

  test.each([
    ['wide and short', 1800, 200, true, undefined],
    ['wide and tall', 1800, 2340, false, 33],
    ['just wide enough for landscape', 1000, 830, true, undefined],
    ['just too tall for landscape', 1000, 850, false, undefined],
  ] as const)('%s: landscape only when the diagram is shown larger there', async (_name, width, height, landscape, percent) => {
    const repository = await withXml(await manualHotelRepository(), 'billing', () => sized(width, height));
    const { doc, xml } = await docx(repository, { processes: ['billing'], rasterize: async (_svg, w, h) => png(w, h) });
    const image = doc.blocks.flatMap((b) => (b.kind === 'image' ? [b] : []))[0]!;
    expect(doc.charts![0]!.size).toEqual([width, height]);
    expect(image.landscape === true).toBe(landscape);
    const scale = pictureScale([width, height], landscape, image.room);
    expect(scale).toBeGreaterThanOrEqual(pictureScale([width, height], !landscape, image.room));
    expect(xml).toContain(`<wp:extent cx="${Math.round(width * 9525 * scale)}"`);
    if (percent === undefined) expect(xml).not.toContain('of its size');
    else expect(xml).toContain(`printed at ${percent} % of its size`);
    expect(Math.floor(scale * 100)).toBe(percent ?? Math.floor(scale * 100));
  });

  test('an unreadable process: its chapter says so, the others are written, no parser message in the file', async () => {
    const repository = await withXml(await manualHotelRepository(), 'billing', (xml) => xml.replace('</bpmn:process>', '</bpmn:oops>'));
    const { dom, notes, text } = await html(repository);
    expect(texts(dom, 'h2').slice(0, 4)).toEqual(CHAPTERS);
    expect(chapter(dom, 'Billing').map((e) => e.textContent)).toContain('This process could not be read.');
    const note = notes.find((n) => n.startsWith('Billing: This process could not be read.'))!;
    const parser = note.slice('Billing: This process could not be read.'.length).trim();
    expect(parser.length).toBeGreaterThan(5);
    expect(text).not.toContain(parser.split('\n')[0]);
    expect((await docx(repository)).xml).not.toContain('oops');
  });

  test('cancel: a rejecting pause rejects after at most one more process', async () => {
    const seen: number[] = [];
    let calls = 0;
    const reason = new Error('cancelled');
    await expect(
      buildRepositoryManual(await manualHotelRepository(), options({
        pause: () => (++calls >= 2 ? Promise.reject(reason) : Promise.resolve()),
        onProgress: (done) => seen.push(done),
      })),
    ).rejects.toBe(reason);
    expect(seen).toEqual([1]);
  });

  test.each(['en', 'es'] as const)('persons off and on, %s', async (locale: Locale) => {
    const repository = await leakyHotelRepository();
    const M = messages(locale).cli;
    const word = await docx(repository, { locale, rasterize: async (_svg, w, h) => png(w, h) });
    const page = await html(repository, { locale });
    const svgs = [...page.text.matchAll(/data:image\/svg\+xml;base64,([^"]+)/g)].map((m) => Buffer.from(m[1]!, 'base64').toString('utf8'));
    const written = [page.text, ...svgs, ...page.notes, ...word.notes, ...Object.values(word.zip).map((b) => strFromU8(b))].join('\n');
    for (const leak of ['Ben Carter', 'Dana Kowal', BEN_CARTER, DANA_KOWAL]) expect(written).not.toContain(leak);
    for (const text of [page.text, word.xml]) expect(text).toContain(M.manualPersonsLeftOut());
    const on = await html(repository, { locale, persons: true });
    const onWord = await docx(repository, { locale, persons: true });
    for (const text of [on.text, onWord.xml]) {
      expect(text).not.toContain(M.manualPersonsLeftOut());
      expect(text).toContain(`R: ${M.docNotInCatalog(DANA_KOWAL)}`);
    }
  });

  test('same names get the slug; `constructor` as slug and ids never throws', async () => {
    const twins = await withXml(await manualHotelRepository(), 'billing', (xml) => xml, 'Check-in');
    expect(texts((await html(twins)).dom, 'h2').slice(0, 4)).toEqual(['Check-in (check-in)', 'Check-in (billing)', 'Check-out', 'Archive']);
    const repository = await manualHotelRepository();
    const xml = column(1).replaceAll('t0', 'constructor').replace('name="Step 1"/>', 'name="Step 1"><documentation>Built by hand</documentation></task>');
    const processes = processesOf(repository).map((p) => (p.slug === 'billing' ? { ...p, slug: 'constructor', model: { ...p.model, xml } } : p));
    const odd = await html(withProcesses(repository, processes, { repository: true }));
    expect(texts(odd.dom, 'h2').slice(0, 4)).toEqual(CHAPTERS);
    const said = chapter(odd.dom, 'Billing').map((e) => e.textContent).join(' ');
    expect(said).toContain('Built by hand');
  });

  test('Spanish', async () => {
    const { dom, text } = await html(await manualHotelRepository(), { locale: 'es' });
    expect(text).toContain('Procesos incluidos: 4 de 4 del repositorio.');
    expect([...dom.querySelectorAll('img')].map((i) => i.alt)[0]).toBe('Diagrama de Check-in');
  });
});

describe('the manual reads for a person, not a parser (#985)', () => {
  test.each(['en', 'es'] as const)('every reference kind has its word, never its tag, and no id line: %s', async (locale: Locale) => {
    const refs = Object.fromEntries(REF_KINDS.map((kind) => [kind, [`x-${kind.toLowerCase()}`]]));
    const repository = await withXml(await manualHotelRepository(), 'check-in', (xml) => annotateElement(xml, 'Task_Verify', { refs }));
    const { text, dom } = await html(repository, { locale });
    const C = messages(locale).cli;
    const labels = texts(dom, 'p.l strong');
    for (const kind of REF_KINDS) expect(labels).toContain(`${C.manualRefKind(kind)}:`);
    expect(dom.body.textContent).not.toMatch(/lila:|Start_1|End_1|Task_Verify/);
    expect(labels).not.toContain(`${C.docId()}:`);
    expect(labels).not.toContain(`${C.docLane()}:`);
    expect(dom.body.textContent).toContain(C.manualUnlisted(2));
    expect(text).toContain('h1,h2,h3,h4,p,th,td,nav a{overflow-wrap:anywhere}');
  });

  test('an unnamed element with something to say is headed by its type; the others are counted, with no id', async () => {
    const xml = column(1)
      .replace('<startEvent id="s"/>', '<startEvent id="s"><documentation>When the guest arrives</documentation></startEvent>')
      .replace('<task id="t0" name="Step 1"/>', '<callActivity id="t0" calledElement="nowhere"/>');
    const { dom } = await html(await withXml(await manualHotelRepository(), 'billing', () => xml), { processes: ['billing'] });
    expect(texts(dom, 'h4')).toEqual(['Start event']);
    expect(texts(dom, 'td')).toContain('Call activity: no process of this repository');
    expect(dom.body.textContent).toContain(messages('en').cli.manualUnlisted(2));
    expect(dom.body.textContent).not.toMatch(/\bt0\b|nowhere/);
  });

  test('the calls table has a heading and sits above the diagram', async () => {
    const { dom } = await html(await manualHotelRepository());
    const first = chapter(dom, 'Check-in').map((e) => (e.tagName === 'P' ? 'P' : e.tagName));
    expect(first.slice(0, 4)).toEqual(['H2', 'H3', 'TABLE', 'IMG']);
    expect(texts(dom, 'h3')[0]).toBe('Calls between processes');
  });

  test('only black-box pools: the diagram, no «Elements» and nothing said to be unreadable', async () => {
    const xml = column(1)
      .replace(/<process [\s\S]*<\/process>/, '<collaboration id="c"><participant id="Guest" name="Guest"/></collaboration>')
      .replace(/<bpmndi:BPMNPlane[\s\S]*<\/bpmndi:BPMNPlane>/,
        '<bpmndi:BPMNPlane id="P" bpmnElement="c"><bpmndi:BPMNShape id="di_g" bpmnElement="Guest" isHorizontal="true"><dc:Bounds x="0" y="0" width="400" height="60"/></bpmndi:BPMNShape></bpmndi:BPMNPlane>');
    const { dom, notes } = await html(await withXml(await manualHotelRepository(), 'billing', () => xml), { processes: ['billing'] });
    expect(dom.querySelectorAll('img')).toHaveLength(1);
    expect(texts(dom, 'h3')).not.toContain('Elements');
    expect(dom.body.textContent).not.toContain(messages('en').cli.manualUnreadable());
    expect(notes).toEqual([]);
  });

  test.each([1080, 20_000])('a name of %d characters: the picture keeps a box, in Word and in print', async (length) => {
    const repository = await withXml(await manualHotelRepository(), 'billing', (xml) => xml, 'Check in '.repeat(length / 9));
    const rasterize = async (_svg: string, w: number, h: number) => png(w, h);
    const word = await docx(repository, { rasterize });
    for (const [, value] of word.xml.matchAll(/ c[xy]="(-?\d+)"/g)) expect(Number(value)).toBeGreaterThan(0);
    for (const [, value] of (await html(repository)).text.matchAll(/--h:(-?[\d.]+)mm/g)) expect(Number(value)).toBeGreaterThanOrEqual(50);
  });
});

/**
 * A model in which nothing has a name, with something to say in every place the manual writes: two
 * pools, nested lanes, a sub-process in a sub-process, boundary events, a call, flows, a data store,
 * notes, references and attributes. Every id holds `zq7`; every reference to nothing, `gone`.
 */
function nameless(lane = 'zq7_lane'): string {
  const lila = (body: string): string => `<extensionElements>${body}</extensionElements>`;
  const risks = `<lila:riskRef ref="${OVERBOOKING}"/><lila:riskRef ref="risk-gone"/><lila:controlRef ref="control-gone"/>`;
  const every = REF_KINDS.map((kind) => `<lila:${kind} ref="${kind}-gone"/>`).join('') + '<lila:responsibility type="R" roleRef="role-gone"/>';
  const note = (id: string, on: string): string =>
    `<textAnnotation id="zq7_n${id}"><text>Remark ${id}</text></textAnnotation><association id="zq7_a${id}" sourceRef="${on}" targetRef="zq7_n${id}"/>`;
  const definition = (id: string, appliesTo: string): string => `<lila:attributeDefinition id="zq7_${id}" name="" type="text" appliesTo="${appliesTo}"/>`;
  const value = '<lila:attributeValue ref="zq7_d1" value="Blue"/><lila:attributeValue ref="zq7_lost" value="Green"/>';
  const flows = [['s', 'sub'], ['sub', 't1'], ['t1', 'call'], ['call', 'e'], ['b1', 'e2'], ['b2', 'e3']];
  const shapes = ['s', 'sub', 't1', 'call', 'e', 'e2', 'e3', 'b1', 'b2'];
  return (
    '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:lila="https://lila-modeler.org/schema/bpmn/1" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" ' +
    'xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="zq7_defs" targetNamespace="x">' +
    `<collaboration id="zq7_col">${lila(definition('d1', 'task') + definition('d2', 'lane'))}` +
    `<participant id="zq7_pool" processRef="zq7_proc">${lila('<lila:attributeValue ref="zq7_d2" value="Red"/>')}</participant>` +
    `<participant id="zq7_other">${lila(risks)}</participant>` +
    `<messageFlow id="zq7_mf" sourceRef="zq7_t1" targetRef="zq7_other">${lila(risks)}</messageFlow></collaboration>` +
    `<process id="zq7_proc" isExecutable="true">${lila(every)}` +
    `<laneSet id="zq7_ls"><lane id="${lane}">${lila(risks + '<lila:attributeValue ref="zq7_d2" value="Pink"/>')}<flowNodeRef>zq7_s</flowNodeRef><childLaneSet id="zq7_cls">` +
    '<lane id="zq7_c1"><flowNodeRef>zq7_sub</flowNodeRef><flowNodeRef>zq7_t1</flowNodeRef><flowNodeRef>zq7_b1</flowNodeRef><flowNodeRef>zq7_b2</flowNodeRef></lane>' +
    '<lane id="zq7_c2"><flowNodeRef>zq7_call</flowNodeRef><flowNodeRef>zq7_e</flowNodeRef></lane></childLaneSet></lane></laneSet>' +
    `<startEvent id="zq7_s">${lila(risks)}</startEvent>` +
    `<subProcess id="zq7_sub">${lila(every)}<startEvent id="zq7_is"/><subProcess id="zq7_in"><startEvent id="zq7_js"/><task id="zq7_jt">${lila(every)}</task><endEvent id="zq7_je"/>` +
    '<sequenceFlow id="zq7_j1" sourceRef="zq7_js" targetRef="zq7_jt"/><sequenceFlow id="zq7_j2" sourceRef="zq7_jt" targetRef="zq7_je"/></subProcess><endEvent id="zq7_ie"/>' +
    '<sequenceFlow id="zq7_i1" sourceRef="zq7_is" targetRef="zq7_in"/><sequenceFlow id="zq7_i2" sourceRef="zq7_in" targetRef="zq7_ie"/></subProcess>' +
    `<userTask id="zq7_t1">${lila(every + value)}</userTask>` +
    `<callActivity id="zq7_call" calledElement="zq7_nowhere">${lila(risks)}</callActivity>` +
    `<boundaryEvent id="zq7_b1" attachedToRef="zq7_t1">${lila(risks)}<timerEventDefinition id="zq7_td1"/></boundaryEvent>` +
    `<boundaryEvent id="zq7_b2" attachedToRef="zq7_sub">${lila(risks)}<timerEventDefinition id="zq7_td2"/></boundaryEvent>` +
    '<endEvent id="zq7_e"/><endEvent id="zq7_e2"/><endEvent id="zq7_e3"/>' +
    `<dataStoreReference id="zq7_ds">${lila(risks)}</dataStoreReference>` +
    flows.map(([from, to], at) => `<sequenceFlow id="zq7_f${at}" sourceRef="zq7_${from}" targetRef="zq7_${to}">${at === 1 ? lila(risks) : ''}</sequenceFlow>`).join('') +
    note('1', 'zq7_t1') + note('2', 'zq7_f2') + note('3', 'zq7_ds') + note('4', 'zq7_c1') + note('5', 'zq7_proc') + note('6', 'zq7_mf') +
    '</process><bpmndi:BPMNDiagram id="zq7_D"><bpmndi:BPMNPlane id="zq7_P" bpmnElement="zq7_col">' +
    shapes.map((id, at) => `<bpmndi:BPMNShape id="zq7_di_${id}" bpmnElement="zq7_${id}"><dc:Bounds x="${at * 150}" y="0" width="100" height="80"/></bpmndi:BPMNShape>`).join('') +
    '</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></definitions>'
  );
}

describe('no id reaches the reader (#985)', () => {
  const rasterize = async (_svg: string, w: number, h: number) => png(w, h);
  const unnamed = async (xml: string): Promise<ProjectDocument> => {
    const repository = { ...(await manualHotelRepository()), name: ' ' };
    const processes = processesOf(repository).map((p) => (p.slug === 'billing' || p.slug === 'archive' ? { ...p, name: '', model: { ...p.model, xml } } : p));
    return withProcesses(repository, processes, { repository: true });
  };
  /** Everything a reader, a screen reader or a search in either file can find. */
  const everything = async (repository: ProjectDocument, locale: Locale): Promise<string[]> => {
    const word = await docx(repository, { locale, rasterize });
    const page = await html(repository, { locale });
    const svgs = [...page.text.matchAll(/data:image\/svg\+xml;base64,([^"]+)/g)].map((m) => Buffer.from(m[1]!, 'base64').toString('utf8'));
    expect(svgs.length).toBeGreaterThan(0);
    return [page.text.replaceAll(/base64,[^"]+/g, ''), ...svgs, ...Object.entries(word.zip).filter(([name]) => !name.endsWith('.png')).map(([, bytes]) => strFromU8(bytes))];
  };

  // The second lane id is not an XML name: `parseBpmn` gives the lane another one.
  test.each([['en', 'zq7_lane'], ['es', 'zq7_lane'], ['en', '7 zq7 lane'], ['es', '7 zq7 lane']] as const)('nothing has a name: %s, lane %s', async (locale, lane) => {
    const repository = await unnamed(nameless(lane));
    const says = messages(locale).cli.docNotInCatalog('');
    for (const part of await everything(repository, locale)) {
      expect(part).not.toMatch(/zq7/);
      for (const { index } of part.matchAll(/gone/g)) expect(part.slice(index + 4, index + 4 + says.length)).toBe(says);
    }
    const { dom } = await html(repository, { locale });
    for (const text of texts(dom, 'h1, h2, h3, h4, nav a, p strong')) expect(text.trim()).not.toBe('');
  });

  test('without a catalog, or without a risk, a control or a KPI in it, a reference still says so', async () => {
    const repository = await unnamed(nameless());
    for (const document of [{ ...repository, catalog: [] }, { ...repository, catalog: undefined, formatVersion: undefined }] as unknown as ProjectDocument[]) {
      const { dom } = await html(document, { processes: ['billing'] });
      expect(dom.body.textContent).toContain('kpiRef-gone (not in catalog)');
      for (const text of texts(dom, 'p, td')) expect(text.replaceAll(/\S+ \(not in catalog\)/g, '')).not.toMatch(/gone|zq7/);
    }
  });

  test('what it reads instead', async () => {
    const repository = await unnamed(nameless());
    const { dom } = await html(repository, { processes: ['billing'] });
    const said = texts(dom, 'p');
    expect(texts(dom, 'h1')).toEqual(['Repository manual']);
    expect(texts(dom, 'h2')[0]).toBe('Process without a name');
    expect(texts(dom, 'h2').slice(1).filter((h) => !ANNEXES.concat('KPIs').includes(h))).toEqual([]);
    expect(texts(dom, 'h3')).toEqual(expect.arrayContaining(['Lane', 'Lane / Lane (1)', 'Lane / Lane (2)']));
    expect(texts(dom, 'h4')).toEqual(expect.arrayContaining(['Pool', 'Sub-process', 'User task', 'Boundary event (1)', 'Data store', 'an unnamed element (User task) → an unnamed element (Pool)']));
    for (const line of [
      'Attached to: an unnamed element (User task)',
      'Attached to: an unnamed element (Sub-process)',
      'Sub-process: an unnamed element (Sub-process)',
      'Note: Remark 1',
      'Note: Remark 2 (an unnamed element (User task) → an unnamed element (Call activity))',
      'Note: Remark 3 (an unnamed element (Data store))',
      'Note: Remark 5',
      'Attribute without a name: Blue',
      'Attribute without a name: Green',
    ]) expect(said).toContain(line);
    const both = await html(repository);
    expect(texts(both.dom, 'nav a').slice(0, 4)).toEqual(['Check-in', 'Process without a name (billing)', 'Check-out', 'Process without a name (archive)']);
  });

  test('a name equal to its id is a name; two catalog objects of one name keep their ids, to tell them apart', async () => {
    const xml = nameless().replace('<lane id="zq7_lane">', '<lane id="zq7_lane" name="zq7_lane">').replace('risk-gone', 'risk-twin');
    const base = await unnamed(xml);
    const twin = { ...base.catalog!.find((o) => o.id === OVERBOOKING)!, id: 'risk-twin' };
    const { dom } = await html({ ...base, catalog: [...base.catalog!, twin] }, { processes: ['billing'] });
    expect(texts(dom, 'h3')).toContain('zq7_lane');
    expect(texts(dom, 'td')).toEqual(expect.arrayContaining([`${twin.name} (${OVERBOOKING})`, `${twin.name} (risk-twin)`]));
  });
});

/** The rows of the annex headed `name`, as cell texts; `[]` without that annex. */
function annex(dom: Document, name: string): string[][] {
  const all = [...dom.querySelectorAll('h2, table')];
  const at = all.findIndex((e) => e.tagName === 'H2' && e.textContent === name);
  return at === -1 ? [] : [...all[at + 1]!.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!));
}
const headers = (dom: Document, name: string): string[] => {
  const all = [...dom.querySelectorAll('h2, table')];
  return texts(all[all.findIndex((e) => e.tagName === 'H2' && e.textContent === name) + 1] as unknown as Document, 'th');
};
const names = (dom: Document, name: string): string[] => annex(dom, name).map((row) => row[0]!).sort();
/** Under the annex `name`, the column `header` of the row of `object`. */
const cellOf = (dom: Document, name: string, object: string, header: string): string | undefined =>
  annex(dom, name).find((row) => row[0] === object)?.[headers(dom, name).indexOf(header)];
/** The paragraphs under the first annex heading. */
const opening = (dom: Document): string[] => {
  const all = [...dom.querySelectorAll('h2, p, table')];
  const from = all.findIndex((e) => e.tagName === 'H2' && ANNEXES.includes(e.textContent!));
  return all.slice(from + 1, all.findIndex((e, at) => at > from && e.tagName === 'TABLE')).map((e) => e.textContent!);
};
const resolves = (dom: Document): void => {
  const links = [...dom.querySelectorAll('a[href^="#"]')];
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) expect(dom.getElementById(link.getAttribute('href')!.slice(1))).not.toBeNull();
};
const withCatalog = (document: ProjectDocument, changes: Record<string, Record<string, unknown>>, more: readonly CatalogObject[] = []): ProjectDocument =>
  ({ ...document, catalog: [...document.catalog!.map((o) => ({ ...o, ...(Object.hasOwn(changes, o.name) ? changes[o.name] : {}) }) as CatalogObject), ...more] });

describe('the catalog annexes (#986)', () => {
  const ALL: Record<string, string[]> = {
    Roles: ['Receptionist', 'Shift supervisor', 'Billing clerk', 'Auditor'],
    Units: ['Operations', 'Front office', 'Reception desk', 'Finance'],
    Positions: ['Receptionist (day)'],
    Systems: ['Property system'],
    Documents: ['Registration card', 'Invoice template', 'Night audit report'],
    Risks: ['Overbooking', 'Card fraud at the desk', 'Lost key cards', 'Guest data leak', 'Archived records lost'],
    Controls: ['Daily booking reconciliation', 'Deposit check at booking', 'Card tokenisation'],
  };
  const sorted = (sets: Record<string, string[]>): [string, string[]][] => Object.entries(sets).map(([name, list]) => [name, [...list].sort()]);
  const written = (dom: Document): [string, string[]][] =>
    texts(dom, 'h2').filter((h) => !CHAPTERS.includes(h)).map((name) => [name, names(dom, name)]);

  test('all processes: exactly what they reach, and the rest counted', async () => {
    const { dom, text } = await html(await manualHotelRepository());
    expect(written(dom)).toEqual(sorted(ALL));
    expect(text).not.toMatch(/Key card audit|Fax gateway|ana-rivera-cv/);
    expect(opening(dom)).toEqual(['Left out because no included process reaches them: 1 system, 1 risk, 1 control.']);
    resolves(dom);
    expect(cellOf(dom, 'Documents', 'Registration card', 'File')).toBe('Attached file: application/pdf, 1234 bytes');
    expect(cellOf(dom, 'Positions', 'Receptionist (day)', 'Roles')).toBe('Receptionist');
    expect(cellOf(dom, 'Positions', 'Receptionist (day)', 'Heads its unit')).toBe('no');
    expect(cellOf(dom, 'Units', 'Reception desk', 'Parent unit')).toBe('Front office');
    expect(cellOf(dom, 'Systems', 'Property system', 'Used in')).toBe('Check-in');
    expect(cellOf(dom, 'Risks', 'Overbooking', 'Inherent')).toBe('4 Likely × 3 Moderate = 12 (High)');
    expect(cellOf(dom, 'Risks', 'Overbooking', 'Controls')).toBe('Daily booking reconciliation');
    expect(headers(dom, 'Controls')).toEqual(expect.arrayContaining(['Kind', 'Method', 'Frequency', 'Key', 'Evidence']));
    // A column with nothing in it is not written.
    expect(headers(dom, 'Systems')).toEqual(['Name', 'Owner', 'Used in']);
  });

  test.each([
    ['check-in', {
      Roles: ALL.Roles!, Units: ALL.Units!, Positions: ALL.Positions!, Systems: ['Property system'],
      Documents: ['Registration card', 'Night audit report'], Risks: ['Overbooking', 'Card fraud at the desk'], Controls: ALL.Controls!,
    }],
    ['archive', { Roles: ['Auditor'], Risks: ['Archived records lost'] }],
  ] as [string, Record<string, string[]>][])('%s alone', async (slug, sets) => {
    const { dom } = await html(await manualHotelRepository(), { processes: [slug] });
    expect(written(dom).filter(([name]) => Object.hasOwn(ALL, name))).toEqual(sorted(sets));
    resolves(dom);
  });

  test('«Used in» links the included processes and counts the others', async () => {
    const { dom } = await html(await manualHotelRepository(), { processes: ['check-out'] });
    expect(cellOf(dom, 'Roles', 'Receptionist', 'Used in')).toBe('Check-out, 1 other process');
    resolves(dom);
  });

  test('each chapter lists what its process references, linked to the annex rows, in Word too', async () => {
    const { dom } = await html(await manualHotelRepository());
    const at = chapter(dom, 'Check-in').findIndex((e) => e.textContent === 'Catalog objects of this process');
    expect(chapter(dom, 'Check-in')[at - 1]!.tagName).toBe('IMG');
    const table = chapter(dom, 'Check-in')[at + 1]!;
    for (const tr of table.querySelectorAll('tbody tr')) {
      const link = tr.querySelector('a')!;
      expect(dom.getElementById(link.getAttribute('href')!.slice(1))!.querySelector('td')!.textContent).toBe(link.textContent);
    }
    expect(texts(table as unknown as Document, 'td')).toEqual(expect.arrayContaining(['Role', 'Receptionist', 'System', 'Property system', 'Risk', 'Overbooking']));
    const { xml } = await docx(await manualHotelRepository());
    const marks = new Set([...xml.matchAll(/w:name="(_Toc\d+)"/g)].map((m) => m[1]));
    const used = [...xml.matchAll(/w:anchor="(_Toc\d+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(30);
    for (const anchor of used) expect(marks).toContain(anchor);
    expect(xml).not.toContain('ana-rivera-cv');
  });

  test.each(['en', 'es'] as const)('persons, %s: off, no part has one; on, People and «Held by»', async (locale: Locale) => {
    const M = messages(locale).cli;
    const kpi: CatalogObject = { type: 'kpi', id: 'kpi-h0m1nut3s000', name: 'Minutes to check in', revision: 1, ownerRef: BEN_CARTER, unit: 'min', target: 5, direction: 'lower', frequency: 'daily', source: 'manual' };
    const leaky = await withXml(await leakyHotelRepository(), 'check-in', (xml) => annotateElement(xml, 'Task_Verify', { refs: { kpiRef: [kpi.id] } }));
    const repository = withCatalog(leaky, { 'Property system': { ownerRef: DANA_KOWAL }, 'Daily booking reconciliation': { ownerRef: BEN_CARTER } }, [kpi]);
    const word = await docx(repository, { locale });
    const page = await html(repository, { locale });
    const parts = [page.text, ...page.notes, ...word.notes, ...Object.values(word.zip).map((b) => strFromU8(b))].join('\n');
    for (const leak of ['Ben Carter', 'Dana Kowal', BEN_CARTER, DANA_KOWAL, M.manualColumn('heldBy'), `>${M.manualAnnex('person')}<`]) expect(parts).not.toContain(leak);
    for (const [type, object] of [['kpi', 'Minutes to check in'], ['system', 'Property system'], ['control', 'Daily booking reconciliation']] as const) {
      expect(cellOf(page.dom, M.manualAnnex(type), object, M.docRiskOwner())).toBe(M.docPersonOmitted());
    }
    const on = await html(repository, { locale, persons: true });
    const people = M.manualAnnex('person');
    expect(annex(on.dom, people).map((row) => row.slice(0, 2))).toEqual([['Ben Carter', BEN_CARTER], ['Dana Kowal', DANA_KOWAL]]);
    expect(annex(on.dom, people)[1]![2]).toContain('Receptionist (day)');
    expect(cellOf(on.dom, M.manualAnnex('position'), 'Receptionist (day)', M.manualColumn('heldBy'))).toBe('Ben Carter, Dana Kowal');
    resolves(on.dom);
  });

  test('`constructor` as an id, a missing owner and a cycle of units', async () => {
    const repository = withCatalog(await manualHotelRepository(), { 'Property system': { ownerRef: 'role-gone' }, Operations: { parentRef: RECEPTION_DESK } });
    const { dom } = await html(repository, { processes: ['check-in', 'archive'] });
    expect(names(dom, 'Units')).toEqual([...ALL.Units!].sort());
    expect(cellOf(dom, 'Systems', 'Property system', 'Owner')).toBe(messages('en').cli.docNotInCatalog('role-gone'));
    expect(cellOf(dom, 'Risks', 'Archived records lost', 'Used in')).toBe('Archive');
    resolves(dom);
  });

  test('a model that cannot be read: annexes, said to be incomplete, with no parser message', async () => {
    const repository = await withXml(await manualHotelRepository(), 'billing', (xml) => xml.replace('</bpmn:process>', '</bpmn:oops>'));
    const { dom, text, notes } = await html(repository);
    expect(opening(dom)[1]).toBe(messages('en').cli.manualIncomplete('Billing'));
    expect(annex(dom, 'Roles').length).toBeGreaterThan(0);
    expect(notes.some((n) => n.startsWith(`Billing: ${messages('en').cli.manualIncomplete('Billing')} `))).toBe(true);
    expect(text).not.toContain('oops');
  });

  test('no catalog: no annex and no chapter table, and the cover says why', async () => {
    const repository = await manualHotelRepository();
    for (const document of [{ ...repository, catalog: [] }, { ...repository, catalog: undefined, formatVersion: undefined }] as unknown as ProjectDocument[]) {
      const { dom } = await html(document);
      expect(texts(dom, 'h2')).toEqual(CHAPTERS);
      expect(texts(dom, 'h3')).not.toContain('Catalog objects of this process');
      expect(texts(dom, 'p')).toContain(messages('en').cli.manualNoCatalog());
    }
  });

  test('a very long cell continues on more rows, with all its text and one anchor', async () => {
    const description = Array.from({ length: 4000 }, (_, i) => `word${i}`).join(' ');
    const attributes = Array.from({ length: 200 }, (_, i) => ({ name: `a${i}`, value: 'x' }));
    const { dom } = await html(withCatalog(await manualHotelRepository(), { 'Property system': { description, attributes } }));
    const rows = annex(dom, 'Systems');
    expect(rows.length).toBeGreaterThan(5);
    const column = (header: string): string => rows.map((row) => row[headers(dom, 'Systems').indexOf(header)]).join('');
    expect(column('Description').replace(/\s/g, '')).toBe(description.replace(/\s/g, ''));
    for (const { name } of attributes) expect(column('Attributes')).toContain(`${name}: x`);
    expect(rows.filter((row) => row[0] !== '')).toHaveLength(1);
    resolves(dom);
  });
});

describe('KPI values in the manual (#989)', () => {
  const MEASUREMENTS = JSON.parse(TIME) as NonNullable<ProjectDocument['measurements']>[number];
  /** The KPI Hotel with one stored run of check-in and the measurements of «Check-in time». */
  const measured = async (
    measurements: readonly Record<string, unknown>[] = MEASUREMENTS.measurements,
    catalog: readonly CatalogObject[] = KPI_CATALOG,
    scenario: Readonly<Record<string, unknown>> = CHECK_IN_SCENARIO,
  ): Promise<ProjectDocument> => ({
    ...(await kpiHotelSimulated(catalog, scenario)),
    measurements: [{ ...MEASUREMENTS, measurements: measurements as unknown as typeof MEASUREMENTS.measurements }],
  });
  const nameOf = (id: string): string => KPI_OBJECTS.find((o) => o.id === id)!.name;
  /** The rows of the table after the `level` heading `name`, as cell texts by header. */
  const rows = (nodes: readonly Element[], name: string): Record<string, string>[] => {
    const at = nodes.findIndex((e) => e.textContent === name);
    const table = nodes.slice(at + 1).find((e) => e.tagName === 'TABLE');
    if (at === -1 || table === undefined) return [];
    const head = [...table.querySelectorAll('th')].map((e) => e.textContent!);
    return [...table.querySelectorAll('tbody tr')].map((tr) =>
      Object.fromEntries([...tr.querySelectorAll('td')].map((td, i) => [head[i]!, td.textContent!])));
  };
  const annexValues = (dom: Document, date: string, locale: Locale = 'en') =>
    rows([...dom.querySelectorAll('h3, table')], messages(locale).cli.manualKpiValues(date));
  const chapterValues = (dom: Document, name: string, locale: Locale = 'en') => rows(chapter(dom, name), messages(locale).cli.manualKpiHeading());

  /** What a row says must be what the reading says. */
  const same = (row: Record<string, string>, reading: KpiReading, locale: Locale): void => {
    const M = messages(locale).cli;
    const T = agentToolMessages(locale);
    const [kpi, value, status, source, date] = [M.manualObjectType('kpi'), ...(['value', 'status', 'source', 'date'] as const).map((c) => M.manualColumn(c))];
    expect(row[kpi!]).toBe(nameOf(reading.kpi));
    if (reading.value === null) {
      expect(row[value!]).toBe(T.kpiNoValue(T.kpiReasons()[reading.reason!]!));
      expect([row[status!] ?? '', row[source!] ?? '', row[date!] ?? '']).toEqual(['', '', '']);
      return;
    }
    expect(row[value!]).toBe(`${reading.value.value} ${reading.value.unit}`);
    expect(row[status!]).toBe([reading.status === null ? T.kpiNoStatus(T.kpiReasons()[reading.reason!]!) : T.kpiStatusWord(reading.status),
      ...(reading.old === null ? [] : [T.kpiOld(reading.old)])].join('; '));
    expect(row[source!]!.startsWith(M.manualKpiSource(reading.value.source))).toBe(true);
    if (reading.value.origin !== undefined) expect(row[source!]).toContain(reading.value.origin);
    expect(row[date!]).toBe(reading.value.date ?? M.manualKpiUndated());
  };

  test.each([['en', '2026-12-22'], ['es', '2027-06-01']] as const)(
    '%s, %s: annex and chapter say what `kpiReadings` says for the date of the manual',
    async (locale, date) => {
      const document = await measured();
      const index = await usageIndex(document);
      const { dom } = await html(document, { locale, date });
      // `constructor` has no value and is linked from nowhere in the fixture: the manual leaves it out.
      const all = (await kpiReadings(document, index, { today: date })).filter((r) => r.kpi !== GUEST_SATISFACTION);
      const annexRows = annexValues(dom, date, locale);
      expect(annexRows.length).toBe(all.length);
      all.forEach((reading, i) => same(annexRows[i]!, reading, locale));
      const own = await kpiReadings(document, index, { today: date, process: CHECK_IN });
      const chapterRows = chapterValues(dom, 'Check-in', locale);
      expect(chapterRows.length).toBe(own.length);
      own.forEach((reading, i) => same(chapterRows[i]!, reading, locale));
      expect(chapterValues(dom, 'Billing', locale)).toEqual([]);
      resolves(dom);
      // Old by age on the later date only.
      expect(chapterRows.some((row) => Object.values(row).some((cell) => cell.includes(agentToolMessages(locale).kpiOld('age'))))).toBe(date === '2027-06-01');
    },
  );

  test('the place by name, the run of a simulated value, and no 0 for what is missing', async () => {
    const { dom } = await html(await measured([]));
    const M = messages('en').cli;
    const T = agentToolMessages('en');
    const mine = chapterValues(dom, 'Check-in');
    const satisfaction = annexValues(dom, '2026-12-22').find((row) => row.KPI === nameOf(GUEST_SATISFACTION));
    // Without a value and not linked anywhere, so not listed.
    expect(satisfaction).toBeUndefined();
    for (const row of mine.filter((r) => r.KPI === nameOf(CHECK_IN_TIME))) {
      expect(row.Value).toBe(T.kpiNoValue(T.kpiReasons()['no-measurement']!));
    }
    expect(mine.map((row) => row.Value)).not.toContain('0 min');
    expect(mine.find((row) => row.KPI === nameOf(CHECK_IN_TIME_SIMULATED))!.Source).toBe(`${M.manualKpiSource('simulated')}, ${M.manualKpiRun('AS-IS', 1)}`);
    expect(mine.map((row) => row.Where)).toContain('Verify booking');
    const five = await html(await measured([], KPI_CATALOG, { ...CHECK_IN_SCENARIO, run: { ...CHECK_IN_SCENARIO.run, replications: 5 } }), { locale: 'es' });
    expect(chapterValues(five.dom, 'Check-in', 'es').some((row) => row.Fuente!.includes('escenario AS-IS, 5 réplicas'))).toBe(true);
  });

  test('`constructor`, a real 0, a place of a process left out and a damaged file', async () => {
    const zero = await measured();
    const linked = await withXml(
      { ...zero, measurements: [...zero.measurements!, { ...MEASUREMENTS, id: GUEST_SATISFACTION, measurements: [{ date: '2026-12-01', value: 0, unit: '%', source: 'manual' }] }] },
      'billing',
      (xml) => annotateElement(xml, /<bpmn:process id="([^"]+)"/.exec(xml)![1]!, { refs: { kpiRef: [GUEST_SATISFACTION] } }),
    );
    const { dom } = await html(linked);
    expect(chapterValues(dom, 'Billing')).toEqual([expect.objectContaining({ KPI: 'Guest satisfaction', Value: '0 %' })]);
    expect(annexValues(dom, '2026-12-22').map((row) => row.KPI)).toContain('Guest satisfaction');
    const some = await html(linked, { processes: ['billing'] });
    // Those with values in Check-in are listed although Billing does not use them (#989).
    expect(annexValues(some.dom, '2026-12-22').map((row) => row.KPI)).toEqual(
      [CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, CHECK_IN_COST_SIMULATED, GUEST_SATISFACTION].map(nameOf));

    const elsewhere = await html(await measured([{ process: 'process-gone', date: '2026-12-01', value: 9, unit: 'min', source: 'manual' }]));
    expect(texts(elsewhere.dom, 'p')).toContain(messages('en').cli.manualKpiElsewhere(1));
    expect(elsewhere.text).not.toContain('process-gone');

    const broken = { ...(await kpiHotelSimulated()), problems: [{ file: TIME_ENTRY, message: 'cut' }] } as ProjectDocument;
    const damaged = await html(broken);
    const T = agentToolMessages('en');
    expect(chapterValues(damaged.dom, 'Check-in').find((row) => row.KPI === nameOf(CHECK_IN_TIME))!.Value).toBe(T.kpiNoValue(T.kpiReasons().unreadable!));
  });

  test('an element of a model that cannot be read is not said to be missing from it', async () => {
    const linked = await withXml(await measured(), 'billing', (xml) =>
      annotateElement(xml, /<bpmn:process id="([^"]+)"/.exec(xml)![1]!, { refs: { kpiRef: [CHECK_IN_TIME] } }));
    const broken = await withXml(linked, 'check-in', (xml) => xml.replace('</bpmn:process>', '</bpmn:oops>'));
    const { dom, text } = await html(broken);
    expect(annexValues(dom, '2026-12-22').map((row) => row.Where)).toContain('Check-in › Element');
    expect(text).not.toContain(messages('en').cli.manualKpiNoElement());
  });

  test('a linked KPI whose values are all outside the chosen processes still has a row', async () => {
    const document = await withXml(await measured([{ process: CHECK_IN, date: '2026-12-01', value: 9, unit: 'min', source: 'manual' }]), 'billing', (xml) =>
      annotateElement(xml, /<bpmn:process id="([^"]+)"/.exec(xml)![1]!, { refs: { kpiRef: [CHECK_IN_TIME] } }));
    const { dom } = await html(document, { processes: ['billing'] });
    // The two simulated ones have values in Check-in, so they are listed too (#989).
    expect(annexValues(dom, '2026-12-22').map((row) => [row.KPI, row.Value])).toEqual(
      [CHECK_IN_TIME, CHECK_IN_TIME_SIMULATED, CHECK_IN_COST_SIMULATED].map((id) => [nameOf(id), messages('en').cli.manualKpiOnlyElsewhere()]));
    expect(texts(dom, 'p')).toContain(messages('en').cli.manualKpiElsewhere(3));
  });

  test('persons off: an origin or unit that is a person id is not written; Word has the same table', async () => {
    const person: CatalogObject = { type: 'person', id: 'person-h0ben0000000', name: 'Ben Carter', revision: 1 };
    const document = await measured([{ date: '2026-12-01', value: 3, unit: person.id, source: 'manual', origin: person.id }], [...KPI_CATALOG, person]);
    const word = await docx(document);
    const page = await html(document);
    expect(word.xml + page.text).not.toContain(person.id);
    expect(word.xml).toContain(messages('en').cli.manualKpiValues('2026-12-22'));
    expect((await html(document, { persons: true })).text).toContain(person.id);
  });

  test('a person whose id is a token or a unit of time changes nothing in either report (#988)', async () => {
    const control: CatalogObject = {
      type: 'control', id: 'ctl-count', name: 'Key count', revision: 1, kind: 'preventive', method: 'automated', frequency: 'daily',
    };
    const document = await withXml(await measured(undefined, [...KPI_CATALOG, control]), 'billing', (xml) =>
      annotateElement(xml, /<bpmn:process id="([^"]+)"/.exec(xml)![1]!, { refs: { controlRef: [control.id] } }));
    const persons = ['simulated', 'observed', 'lower', 'min', 'monthly', 'preventive', 'automated', 'daily']
      .map((id): CatalogObject => ({ type: 'person', id, name: 'Ben Carter', revision: 1 }));
    const crowded = { ...document, catalog: [...document.catalog!, ...persons] };
    const manual = { date: '2026-12-22', locale: 'en', format: 'html' } as const;
    expect((await buildRepositoryManual(crowded, manual)).doc).toEqual((await buildRepositoryManual(document, manual)).doc);
    expect((await buildRiskReport(crowded, manual)).doc).toEqual((await buildRiskReport(document, manual)).doc);
  });

  test('an unknown field nested 100,000 levels does not stop either report (#988)', async () => {
    const deep: unknown = JSON.parse('['.repeat(100_000) + ']'.repeat(100_000));
    const document = await manualHotelRepository();
    const nested = {
      ...document,
      catalog: document.catalog!.map((o): CatalogObject =>
        ({ ...o, extra: deep, ...(o.attachment === undefined ? {} : { attachment: { ...(o.attachment as object), extra: deep } }) })),
    };
    const options = { date: '2026-12-22', locale: 'en', format: 'html' } as const;
    // Compared as text: a failed `toEqual` would print the nesting.
    expect(toHtml((await buildRepositoryManual(nested, options)).doc) === toHtml((await buildRepositoryManual(document, options)).doc)).toBe(true);
    expect(toHtml((await buildRiskReport(nested, options)).doc) === toHtml((await buildRiskReport(document, options)).doc)).toBe(true);
  });

  test.each([['en'], ['es']] as const)('%s: a KPI with a value is listed although nothing refers to it, with its owner', async (locale) => {
    const owner: CatalogObject = { type: 'role', id: 'role-h9only0kp1', name: 'Quality lead', revision: 1 };
    const catalog = [...KPI_CATALOG.map((o) => (o.id === GUEST_SATISFACTION ? { ...o, ownerRef: owner.id } : o)), owner];
    const base = await measured(undefined, catalog);
    const satisfaction = { ...MEASUREMENTS, id: GUEST_SATISFACTION, measurements: [{ date: '2026-12-01', value: 90, unit: '%', source: 'manual' as const }] };
    const document = { ...base, measurements: [...base.measurements!, satisfaction] };
    const M = messages(locale).cli;
    const [reading] = await kpiReadings(document, await usageIndex(document), { today: '2026-12-22', kpi: GUEST_SATISFACTION });
    for (const processes of [undefined, ['billing']]) {
      const { dom } = await html(document, { locale, processes });
      same(annexValues(dom, '2026-12-22', locale).find((row) => row[M.manualObjectType('kpi')] === 'Guest satisfaction')!, reading!, locale);
      expect(names(dom, M.manualAnnex('kpi'))).toContain('Guest satisfaction');
      expect(names(dom, M.manualAnnex('role'))).toContain(owner.name);
      resolves(dom);
      expect((await docx(document, { locale, processes })).xml).toContain('Guest satisfaction');
    }
    // Before it had a value it was one more left out, with its owner.
    const omitted = async (given: ProjectDocument): Promise<string> =>
      texts((await html(given, { locale })).dom, 'p').find((p) => p.startsWith(M.manualOmitted('|').split('|')[0]!)) ?? '';
    expect(await omitted(base)).toContain(M.manualCount('kpi', 1));
    expect(await omitted(document)).not.toContain('KPI');
  });

  test('values of processes left out list the KPI; only future ones do not; a conflict or an unreadable file does', async () => {
    // Measured and simulated, linked from check-in only: a manual of billing lists both.
    const { dom } = await html(await measured(), { processes: ['billing'] });
    const listed = names(dom, 'KPIs');
    expect(listed).toContain(nameOf(CHECK_IN_TIME));
    expect(listed).toContain(nameOf(CHECK_IN_TIME_SIMULATED));
    expect(listed).not.toContain('Guest satisfaction');
    const M = messages('en').cli;
    expect(annexValues(dom, '2026-12-22').find((row) => row.KPI === nameOf(CHECK_IN_TIME_SIMULATED))!.Value).toBe(M.manualKpiOnlyElsewhere());
    resolves(dom);

    const document = await kpiHotelRepository();
    const value = { date: '2027-01-01', value: 90, unit: '%', source: 'manual' as const };
    const future = { ...document, measurements: [{ ...MEASUREMENTS, id: GUEST_SATISFACTION, measurements: [value] }] };
    expect(names((await html(future)).dom, 'KPIs')).not.toContain('Guest satisfaction');
    // Two entries of the newest date that differ are values, although none is the reading's.
    const two = [{ ...value, date: '2026-12-01' }, { ...value, date: '2026-12-01', value: 80 }];
    const conflicting = { ...document, measurements: [{ ...MEASUREMENTS, id: GUEST_SATISFACTION, measurements: two }] };
    expect(annexValues((await html(conflicting)).dom, '2026-12-22').find((row) => row.KPI === 'Guest satisfaction')!.Value)
      .toBe(agentToolMessages('en').kpiNoValue(agentToolMessages('en').kpiReasons().conflict!));
    const broken = { ...document, problems: [{ file: measurementPath(GUEST_SATISFACTION), message: 'cut' }] } as ProjectDocument;
    const T = agentToolMessages('en');
    expect(annexValues((await html(broken)).dom, '2026-12-22').find((row) => row.KPI === 'Guest satisfaction')!.Value)
      .toBe(T.kpiNoValue(T.kpiReasons().unreadable!));
  });

  test('without KPIs nothing of this is written', async () => {
    const { text } = await html(await manualHotelRepository());
    for (const heading of [messages('en').cli.manualKpiHeading(), messages('en').cli.manualKpiValues('2026-12-22')]) expect(text).not.toContain(heading);
  });
});

describe('equal names are told apart in the manual (#1128)', () => {
  type Refs = Parameters<typeof annotateElement>[2]['refs'];
  const kpiRef = { kpiRef: [CHECK_IN_TIME] };
  const minutes = (element: string, value: number) => ({ process: CHECK_IN, element, date: '2026-12-01', value, unit: 'min', source: 'manual' as const });

  /** Check-in as `xml` with those references and measured values of one KPI. */
  async function manual(xml: string, refs: Record<string, Refs>, values: Record<string, number>): Promise<ProjectDocument> {
    const document = {
      ...(await kpiHotelSimulated()),
      measurements: [{ ...(JSON.parse(TIME) as { id: string }), id: CHECK_IN_TIME, measurements: Object.entries(values).map(([element, value]) => minutes(element, value)) }],
    } as unknown as ProjectDocument;
    return withXml(document, 'check-in', async () => {
      let changed = xml;
      for (const [id, added] of Object.entries(refs)) changed = await annotateElement(changed, id, { refs: added! });
      return changed;
    });
  }
  /** «where: value» of the rows with a value of the table after the heading `name`. */
  const places = (nodes: readonly Element[], name: string): string[] => {
    const table = nodes.slice(nodes.findIndex((e) => e.textContent === name) + 1).find((e) => e.tagName === 'TABLE')!;
    return [...table.querySelectorAll('tbody tr')]
      .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!))
      .filter((cells) => cells[2]!.endsWith(' min'))
      .map((cells) => `${cells[1]}: ${cells[2]}`)
      .sort();
  };
  const read = async (document: ProjectDocument, locale: Locale = 'en') => {
    const { dom, text } = await html(document, { locale, processes: ['check-in'] });
    const M = messages(locale).cli;
    const mine = chapter(dom, 'Check-in');
    return {
      text,
      headings: mine.filter((e) => e.tagName === 'H4').map((e) => e.textContent!),
      lanes: mine.filter((e) => e.tagName === 'H3').map((e) => e.textContent!),
      lines: mine.filter((e) => e.tagName === 'P').map((e) => e.textContent!),
      table: places(mine, M.manualKpiHeading()),
      annex: places([...dom.querySelectorAll('h3, table')], M.manualKpiValues('2026-12-22')),
    };
  };
  const inCheckIn = (rows: readonly string[]): string[] => rows.map((row) => `Check-in › ${row}`);

  test.each(['en', 'es'] as const)('two tasks of one name, and two unnamed ones: the number of the heading, %s', async (locale) => {
    const xml = column(4).replace('name="Step 1"', 'name="Check"').replace('name="Step 2"', 'name="Check"').replace(/ name="Step [34]"/g, '');
    const all = { t0: kpiRef, t1: kpiRef, t2: kpiRef, t3: kpiRef };
    const { headings, table, annex } = await read(await manual(xml, all, { t0: 3, t1: 7, t2: 11, t3: 13 }), locale);
    const task = messages(locale).cli.manualElementType('Task');
    expect(headings).toEqual(expect.arrayContaining(['Check (1)', 'Check (2)', `${task} (1)`, `${task} (2)`]));
    expect(table).toEqual(['Check (1): 3 min', 'Check (2): 7 min', `${task} (1): 11 min`, `${task} (2): 13 min`]);
    expect(annex).toEqual(inCheckIn(table));
  });

  test('a name that already looks numbered keeps it, and the risks and the mentions use the same numbers', async () => {
    const xml = column(3).replace('name="Step 1"', 'name="Check"').replace('name="Step 2"', 'name="Check (2)"').replace('name="Step 3"', 'name="Check"')
      .replace('</process>', '<boundaryEvent id="b" name="Late" attachedToRef="t2"><timerEventDefinition/></boundaryEvent><sequenceFlow id="f9" sourceRef="b" targetRef="e"/>' +
        '<dataStoreReference id="ds" name="Check"/><textAnnotation id="n"><text>Remark</text></textAnnotation><association id="a" sourceRef="f1" targetRef="n"/></process>');
    const risk = { riskRef: [OVERBOOKING] };
    const document = await manual(xml, { t0: { ...kpiRef, ...risk }, t1: kpiRef, t2: risk, b: risk, ds: { documentRef: ['document-gone'] } }, { t0: 3, t1: 7, t2: 11 });
    const { headings, lines, table } = await read(document);
    expect(table).toEqual(['Check (1): 3 min', 'Check (2): 7 min', 'Check (3): 11 min']);
    // Sections, then «Risks and controls»; the data store has no table here and takes no number.
    expect(headings).toEqual(['Check (1)', 'Check (2)', 'Check (3)', 'Late', 'Check (1)', 'Check (3)', 'Late']);
    expect(lines).toEqual(expect.arrayContaining(['Attached to: Check (3)', 'Note: Remark (Check (1) → Check (2))']));
  });

  test('a flow whose own name looks numbered keeps it to itself', async () => {
    const xml = column(2).replace(/name="Step [12]"/g, 'name="Check"').replace('id="f1"', 'id="f1" name="Check (1)"');
    const { table } = await read(await manual(xml, { t0: kpiRef, t1: kpiRef, f1: kpiRef }, { t0: 3, t1: 7, f1: 11 }));
    expect(table).toEqual(['Check (1): 11 min', 'Check (2): 3 min', 'Check (3): 7 min']);
  });

  test('a measured element without a section, a flow and lanes are told apart too', async () => {
    const xml = column(3).replace(/ name="Step [123]"/g, '')
      .replace('<startEvent', '<laneSet id="ls"><lane id="l1" name="Desk"><flowNodeRef>s</flowNodeRef><flowNodeRef>t0</flowNodeRef></lane>' +
        '<lane id="l2" name="Desk"><flowNodeRef>t1</flowNodeRef><flowNodeRef>t2</flowNodeRef><flowNodeRef>e</flowNodeRef></lane></laneSet><startEvent');
    // t0 is listed for its link; t1 only has a value, t2 nothing.
    const document = await manual(xml, { t0: kpiRef, l1: kpiRef, l2: kpiRef }, { t0: 3, t1: 7, l1: 11, l2: 13, f1: 17, f2: 19 });
    const { headings, lanes, table } = await read(document);
    expect(lanes).toEqual(expect.arrayContaining(['Desk (1)']));
    expect(headings).toContain('Task (1)');
    expect(table).toEqual([
      'Desk (1): 11 min',
      'Desk (2): 13 min',
      'Task (1) → Task (2): 17 min',
      'Task (1): 3 min',
      'Task (2) → an unnamed element (Task): 19 min',
      'Task (2): 7 min',
    ]);
  });

  test('an unreadable model numbers nothing', async () => {
    const xml = column(2).replace(/Step [12]/g, 'Check').replace('</process>', '</oops>');
    // Linked from Billing, so that the annex lists the KPI although Check-in cannot be read.
    const document = await withXml(await manual(xml, {}, { t0: 3, t1: 7 }), 'billing', (billing) =>
      annotateElement(billing, /<bpmn:process id="([^"]+)"/.exec(billing)![1]!, { refs: kpiRef }));
    const { dom } = await html(document);
    expect(places([...dom.querySelectorAll('h3, table')], messages('en').cli.manualKpiValues('2026-12-22'))).toEqual(['Check-in › Element: 3 min', 'Check-in › Element: 7 min']);
  });
});

describe('the catalog annexes: what QA found (#986)', () => {
  const emoji = `x${'\u{1F600}'.repeat(2000)} ${'\u{20000}'.repeat(900)}`;
  test('a long cell is never cut inside a character, in HTML or Word', async () => {
    const repository = withCatalog(await manualHotelRepository(), { Receptionist: { description: emoji } });
    const { dom } = await html(repository);
    const at = headers(dom, 'Roles').indexOf('Description');
    const from = annex(dom, 'Roles').findIndex((row) => row[0] === 'Receptionist');
    const rows = annex(dom, 'Roles').slice(from);
    const pieces = rows.slice(0, 1 + rows.slice(1).findIndex((row) => row[0] !== '')).map((row) => row[at]!);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.join('').replaceAll(' ', '')).toBe(emoji.replaceAll(' ', ''));
    for (const piece of pieces) expect(piece).toBe(Buffer.from(piece, 'utf8').toString('utf8'));
    const { xml } = await docx(repository);
    expect([...xml.matchAll(/\u{1F600}/gu)]).toHaveLength(2000);
    expect([...xml.matchAll(/\u{20000}/gu)]).toHaveLength(900);
  });

  test('an unreadable process that is not in the manual: its missing from the counts is said', async () => {
    const repository = await withXml(await manualHotelRepository(), 'billing', (xml) => xml.replace('</bpmn:process>', '</bpmn:oops>'));
    const { dom, text, notes } = await html(repository, { processes: ['check-in'] });
    const line = messages('en').cli.manualUncounted('Billing');
    expect(opening(dom)).toContain(line);
    expect(opening(dom)).not.toContain(messages('en').cli.manualIncomplete('Billing'));
    expect(notes.some((n) => n.startsWith(`Billing: ${line} `))).toBe(true);
    expect(text).not.toContain('oops');
  });

  test.each([{}, { mediaType: 'application/pdf' }, { size: 3 }, { mediaType: 'application/pdf', size: 'ana-rivera-cv' }, { mediaType: '', size: 3 }])(
    'attachment metadata %j prints no half line',
    async (attachment) => {
      const { dom, text } = await html(withCatalog(await manualHotelRepository(), { 'Registration card': { attachment } }));
      expect(headers(dom, 'Documents')).not.toContain('File');
      expect(text).not.toMatch(/Attached file|ana-rivera-cv/);
    },
  );
});

describe('rows that fit on a page (#1083)', () => {
  /** The rows the role `Receptionist` takes in its annex: its pieces under «Description». */
  async function rowsOf(description: string): Promise<string[]> {
    const { dom } = await html(withCatalog(await manualHotelRepository(), { Receptionist: { description } }));
    const from = annex(dom, 'Roles').findIndex((row) => row[0] === 'Receptionist');
    const rows = annex(dom, 'Roles').slice(from);
    const next = rows.findIndex((row, at) => at > 0 && row[0] !== '');
    return rows.slice(0, next === -1 ? undefined : next).map((row) => row[headers(dom, 'Roles').indexOf('Description')]!);
  }

  // The description column of this annex holds some 40 Latin letters: 30 lines are 600 wide characters at most.
  test.each([['CJK', '漢'], ['full-width', 'Ａ'], ['emoji', '\u{1F600}']])('%s counts two: fewer characters on a row, none lost', async (_, character) => {
    const rows = await rowsOf(character.repeat(2000));
    expect(rows.join('')).toBe(character.repeat(2000));
    for (const row of rows) expect([...row].length).toBeLessThanOrEqual(600);
  });

  test('a KPI name too long for a row goes on the next ones in the tables of a chapter and of values, linked each time', async () => {
    const name = '漢'.repeat(4000);
    const base = await manualHotelRepository();
    const kpi = { type: 'kpi', id: 'kpi-long', name } as CatalogObject;
    const repository = await withXml(withCatalog(base, {}, [kpi]), 'check-in', (xml) => annotateElement(xml, 'Task_Verify', { refs: { kpiRef: [kpi.id] } }));
    const { dom } = await html(repository);
    const links = [...dom.querySelectorAll('td a')].filter((a) => a.textContent!.startsWith('漢'));
    const perTable = new Map<Element, string[]>();
    for (const a of links) perTable.set(a.closest('table')!, [...(perTable.get(a.closest('table')!) ?? []), a.textContent!]);
    const continued = [...perTable.values()].filter((parts) => parts.length > 1);
    // The values of the annex, and of the chapter both the objects and the values.
    expect(continued).toHaveLength(3);
    for (const parts of continued) expect(parts.join('')).toBe(name);
    resolves(dom);
  });

  // The same column, some 37 letters really: 30 lines of glyphs 2.5, 5 and 3.5 letters wide.
  test.each([
    ['emoji', '\u{1F600}', 450], ['symbol', '\u2714', 450], ['flag', '\u{1F1F2}\u{1F1FD}', 230],
    ['tag flag', '\u{1F3F4}\u{E0067}\u{E0062}\u{E007F}', 330], ['family', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', 150],
  ])('%s: no more on a row than it is wide', async (_, glyph, most) => {
    const rows = await rowsOf(glyph.repeat(2000));
    expect(rows.join('')).toBe(glyph.repeat(2000));
    for (const row of rows) expect(row.length / glyph.length).toBeLessThanOrEqual(most);
  });

  test('a row is not cut inside a combining sequence or a joined emoji', async () => {
    for (const cluster of ['x\u0301\u0302', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}', '\u{1F1F2}\u{1F1FD}']) {
      const rows = await rowsOf(`z${cluster.repeat(3000)}`);
      expect(rows.length).toBeGreaterThan(1);
      expect(rows.join('')).toBe(`z${cluster.repeat(3000)}`);
      for (const row of rows) expect(row.replaceAll(cluster, '').replace(/^z/, '')).toBe('');
    }
  });
});

describe('the repository manual at size (#985)', () => {
  const sized = async (size: 's' | 'l') => {
    const decoded = await decodeLilaArchive(await syntheticOrgLila(size));
    const document = 'document' in decoded ? decoded.document : decoded;
    let done = 0;
    const start = performance.now();
    const { doc } = await buildRepositoryManual(document as ProjectDocument, options({ onProgress: (n) => (done = n) }));
    const text = toHtml(doc);
    const seconds = (performance.now() - start) / 1000;
    console.log(`synthetic-org-${size}: ${seconds.toFixed(1)} s, ${(Buffer.byteLength(text) / 1e6).toFixed(1)} MB, ${done} processes`);
    return { seconds, bytes: Buffer.byteLength(text), done, processes: processesOf(document as ProjectDocument).length };
  };

  test('synthetic-org-s', { timeout: 60_000 }, async () => {
    const { done, processes } = await sized('s');
    expect(done).toBe(processes);
  });

  // `LILA_MANUAL_L=1`: laying out 200 diagrams takes minutes before the manual is even built.
  test.runIf(process.env.LILA_MANUAL_L === '1')('synthetic-org-l: under 20 s and 40 MB', { timeout: 900_000 }, async () => {
    const { seconds, bytes, done } = await sized('l');
    expect(done).toBe(200);
    expect(seconds).toBeLessThan(20);
    expect(bytes).toBeLessThan(40e6);
  });
});

test('the manual of a repository with versions: a line on the cover and the lines of the chapters that have one (#1230)', async () => {
  const { document, cards } = await versionsHotel();
  const manual = async (given: ProjectDocument) =>
    (await buildRepositoryManual(given, options({ date: '2027-01-01' }))).doc.blocks.flatMap((b) => (b.kind === 'heading' && b.level === 1 ? [`# ${b.text}`] : b.kind === 'paragraph' ? [b.text] : []));
  const without = await manual(document);
  const expected = [...without];
  const after = (line: string, ...more: string[]): void => void expected.splice(expected.indexOf(line) + 1, 0, ...more);
  after(expected.find((text) => text.startsWith('Generated by'))!, 'Made from the working drafts, not from saved versions.');
  after('# Check-in', 'Working draft, not a saved version.', 'Released version: "1.0".', 'Valid until 2027-12-31.');
  after('# Billing', 'Working draft, not a saved version.', 'Released version: "Billing 2026".', 'Expired: it was valid until 2026-12-31.');
  expect(await manual({ ...document, versions: cards })).toEqual(expected);
});

describe('external units in the manual (#1145)', () => {
  const marked = async (value: unknown): Promise<ProjectDocument> => {
    const base = await manualHotelRepository();
    return { ...base, catalog: base.catalog!.map((o) => (o.id === FRONT_OFFICE ? { ...o, external: value } as CatalogObject : o)) };
  };
  /** The cells of the annex headed `name`, per row. */
  const rows = (dom: Document, name: string): string[][] => {
    const heading = [...dom.querySelectorAll('h2')].find((h) => h.textContent === name)!;
    let at = heading.nextElementSibling!;
    while (at.querySelector('td') === null) at = at.nextElementSibling!;
    return [...at.querySelectorAll('tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!)).filter((r) => r.length > 0);
  };

  test.each([
    ['en', 'Units', 'Roles', 'Positions', 'external', 'external (from Front office)'],
    ['es', 'Unidades', 'Roles', 'Puestos', 'externa', 'externa (por Front office)'],
  ] as const)('%s: the Units annex and every cell that names one, HTML and Word', async (locale, units, roles, positions, own, inherited) => {
    const document = await marked(true);
    const { dom } = await html(document, { locale });
    const annex = rows(dom, units);
    expect(annex.map((r) => r[0])).toEqual(['Finance', `Front office, ${own}`, 'Operations', `Reception desk, ${inherited}`]);
    // The parent column names units too.
    expect(annex.find((r) => r[0]!.startsWith('Reception desk'))).toContain(`Front office, ${own}`);
    expect(rows(dom, roles).find((r) => r[0] === 'Shift supervisor')).toContain(`Front office, ${own}`);
    expect(rows(dom, roles).find((r) => r[0] === 'Receptionist')).toContain(`Reception desk, ${inherited}`);
    // The position itself has no mark; the unit it names keeps its own.
    expect(rows(dom, positions).find((r) => r[0] === 'Receptionist (day)')).toContain(`Reception desk, ${inherited}`);
    const { xml } = await docx(document, { locale });
    for (const said of [`Front office, ${own}`, `Reception desk, ${inherited}`]) expect(xml).toContain(said);
  });

  test('no external unit, false or a malformed value: the same bytes', async () => {
    const plain = await manualHotelRepository();
    const expected = [(await html(plain)).text, (await docx(plain)).xml];
    for (const value of [false, 'yes', 1, null]) {
      const document = await marked(value);
      expect([(await html(document)).text, (await docx(document)).xml]).toEqual(expected);
    }
  });
});

describe('rows of every table of a Word file fit on a page (#1214)', () => {
  /** Per table of the Word file, the texts of its cells by row, the header left out. */
  function tablesOf(doc: Parameters<typeof toDocx>[0]): string[][][] {
    const word = strFromU8(unzipSync(toDocx(doc))['word/document.xml']!);
    return [...word.matchAll(/<w:tbl>.*?<\/w:tbl>/g)].map(([table]) => [...table.matchAll(/<w:tr>.*?<\/w:tr>/g)].slice(1).map(([row]) =>
      [...row.matchAll(/<w:tc>.*?<\/w:tc>/g)].map(([cell]) =>
        [...cell.matchAll(/<w:t xml:space="preserve">([^<]*)<\/w:t>|<w:(tab|br)\/>/g)].map((m) => m[1] ?? (m[2] === 'tab' ? '\t' : '\n')).join(''))));
  }
  const written = (rows: readonly (readonly string[])[], column: number): string => rows.map((row) => row[column]!).join('');

  test('the risk and control tables of a chapter continue a long name, in Word only', async () => {
    const name = '\uFF21\uFF01'.repeat(300);
    const changed = withCatalog(await manualHotelRepository(), { 'Daily booking reconciliation': { name } });
    const repository = await withXml(changed, 'check-in', (xml) =>
      annotateElement(xml, 'Task_Verify', { refs: { controlRef: [RECONCILIATION] } }));
    const { doc } = await buildRepositoryManual(repository, options({ format: 'docx' }));
    // The chapter comes before the annexes: the first table that starts with the name is its own.
    const own = tablesOf(doc).find((rows) => rows[0]![0]!.startsWith('\uFF21'))!;
    expect(own.length).toBeGreaterThan(1);
    expect(written(own, 0)).toBe(name);
    // The model, and so the HTML, keeps one row.
    expect(toHtml(doc)).toContain(`<td>${name}</td>`);
  });

  test('a linked process name too long for a row of «Calls» goes on the next ones, linked each time', async () => {
    const name = '\uFF21'.repeat(4000);
    const repository = await withXml(await manualHotelRepository(), 'billing', (xml) => xml, name);
    const { doc } = await buildRepositoryManual(repository, options({ format: 'docx' }));
    const calls = tablesOf(doc).find((rows) => rows[0]![0] === messages('en').cli.manualCalls() && rows[0]![1]!.startsWith('\uFF21'))!;
    expect(calls.length).toBeGreaterThan(1);
    expect(written(calls, 1)).toBe(name);
    const word = strFromU8(unzipSync(toDocx(doc))['word/document.xml']!);
    const links = [...word.matchAll(/<w:hyperlink w:anchor="(_Toc\d+)"[^>]*>(?:(?!<\/w:hyperlink>).)*\uFF21/g)];
    expect(links.length).toBeGreaterThanOrEqual(calls.length);
  });

  test('the risk report continues a long control name', async () => {
    const name = '\uFF21'.repeat(2000);
    const repository = withCatalog(await manualHotelRepository(), { 'Daily booking reconciliation': { name } });
    const { doc } = await buildRiskReport(repository, { date: '2026-12-22' });
    const rows = tablesOf(doc).find((table) => table[0]!.length === 10)!;
    const from = rows.findIndex((row) => row[1]!.startsWith('\uFF21'));
    const next = rows.findIndex((row, at) => at > from && row[0] !== '');
    const mine = rows.slice(from, next === -1 ? undefined : next);
    expect(mine.length).toBeGreaterThan(1);
    expect(written(mine, 1)).toBe(name);
  });

  // The description column of this annex holds some 40 Latin letters.
  test.each([
    ['tabs', 'x\t'.repeat(600), /x/g, 150],
    ['lone carriage returns', 'x\r'.repeat(600), /x/g, 30],
    ['decomposed Hangul', 'a' + '\uD55C\uAE00'.normalize('NFD').repeat(1000), /[\u1100-\u115F]/g, 600],
    ['Thai SARA AM', 'a' + '\u0E01\u0E33'.repeat(2000), /\u0E01/g, 700],
  ])('%s count in the estimate of a row, and no syllable is cut', async (_, description, letter, most) => {
    const repository = withCatalog(await manualHotelRepository(), { Receptionist: { description } });
    const { doc } = await buildRepositoryManual(repository, options());
    const annexRows = tablesOf(doc).find((rows) => rows[0]![0] === 'Auditor')!;
    const from = annexRows.findIndex((row) => row[0] === 'Receptionist');
    const next = annexRows.findIndex((row, at) => at > from && row[0] !== '');
    const parts = annexRows.slice(from, next === -1 ? undefined : next).map((row) => row[1]!);
    for (const part of parts) {
      expect((part.match(letter) ?? []).length).toBeLessThanOrEqual(most);
      // Never a row that starts with what belongs to the letter before it.
      expect(part).not.toMatch(/^[\u1160-\u11FF\u0E33]/);
    }
    // A carriage return is written as a line break, which a row break stands for at a cut.
    expect(parts.join('').replace(/[^\S\t]/g, '')).toBe(description.replace(/[^\S\t]/g, ''));
  });
});
