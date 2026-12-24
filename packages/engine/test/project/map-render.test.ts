/**
 * `renderMapSvg` (RM-02 §§ 2.2, 2.4, 2.6, 8.2, 11; #783) on the Hotel maps of #775: paint order,
 * names resolved from targets, the link path, the paper and theme looks, broken references, ids
 * named like `Object.prototype` members, the golden SVG, and the time bounds.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { textWidth as measured, wrapText } from '../../src/bpmn/render-svg.js';
import {
  decodeLilaArchive,
  MAP_LINKS,
  MAP_NODES,
  MapError,
  MAP_RELATIONS,
  mapOutline,
  mapRelations,
  processesOf,
  renderMapSvg,
  serializeMap,
  usageIndex,
  usageOfReadable,
  withMaps,
  withProcesses,
  type MapDocument,
  type MapLink,
  type MapNode,
  type MapRelationFact,
  type MapRelationRow,
  type MapRelations,
  type ProjectDocument,
  mapRelationLines,
  mapGeometry,
} from '../../src/project/index.js';
import { BEN_CARTER, INSIGHTS_CATALOG } from './fixtures/insights-hotel.js';
import { leakyHotelRepository } from './fixtures/insights-leaky.js';
import { APPLICATIONS_MAP_ID, DOCUMENTS_MAP_ID, mapKindsHotel } from './fixtures/map-kinds-hotel.js';
import { HOTEL_MAP_ID, hotelWithMaps } from './fixtures/maps-hotel.js';

const GOLDEN = fileURLToPath(new URL('./golden/hotel-map.paper.svg', import.meta.url));
const APPLICATIONS_GOLDEN = fileURLToPath(new URL('./golden/applications-map.paper.svg', import.meta.url));
const RELATIONS_GOLDEN = fileURLToPath(new URL('./golden/applications-map.relations.paper.svg', import.meta.url));
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const documentOf = (variant?: Parameters<typeof hotelWithMaps>[0]): ProjectDocument => decodeLilaArchive(hotelWithMaps(variant)).document;
const dom = new JSDOM('');

function parse(svg: string): Document {
  const xml = new dom.window.DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(xml.getElementsByTagName('parsererror')).toHaveLength(0);
  return xml as unknown as Document;
}

/** The `<g data-map-node="id">` of `svg`. */
function nodeOf(xml: Document, id: string): Element {
  const g = [...xml.querySelectorAll('g[data-map-node]')].find((e) => e.getAttribute('data-map-node') === id);
  if (g === undefined) throw new Error(`no node ${id}`);
  return g;
}

const rectOf = (xml: Document, id: string): Record<string, string | null> => {
  const rect = nodeOf(xml, id).querySelector('rect')!;
  return Object.fromEntries(['x', 'y', 'width', 'height', 'fill', 'stroke', 'stroke-dasharray'].map((a) => [a, rect.getAttribute(a)]));
};
const textOf = (xml: Document, id: string): string => [...nodeOf(xml, id).querySelectorAll('tspan')].map((t) => t.textContent).join(' ');
const textFill = (xml: Document, id: string): string | null | undefined => nodeOf(xml, id).querySelector('text')?.getAttribute('fill');

describe('renderMapSvg on the Hotel map', () => {
  const document = documentOf();
  const svg = renderMapSvg(document, HOTEL_MAP_ID);
  const xml = parse(svg);

  it('is XML with square rectangles, nodes in paint order, then links', () => {
    expect(svg).not.toMatch(/\brx=|\bry=/);
    expect([...xml.querySelectorAll('g[data-map-node]')].map((g) => g.getAttribute('data-map-node'))).toEqual([
      'node-m4n4g3m3nt01', 'node-pl4nn1ng0001', 'node-c0r3gr0up001', 'node-ch3ck1n00001', 'node-ch3ck0ut0001',
      'node-supp0rt00001', 'node-b1ll1ng00001', 'node-arch1v300001', 'node-b4ck0ff1c301', 'node-n0t3l4b3l001',
    ]);
    const groups = [...xml.querySelectorAll('g[data-map-node], g[data-map-link]')];
    expect(groups.at(-1)!.getAttribute('data-map-link')).toBe('link-1n2out000001');
    expect(xml.querySelectorAll('g[data-map-link]')).toHaveLength(1);
    expect(rectOf(xml, 'node-ch3ck1n00001')).toMatchObject({ x: '80', y: '240', width: '160', height: '60' });
  });

  it('shows the current names of targets, its own name, and a placeholder name', () => {
    expect(textOf(xml, 'node-ch3ck1n00001')).toBe('Check-in');
    expect(textOf(xml, 'node-ch3ck0ut0001')).toBe('Check-out');
    expect(textOf(xml, 'node-b1ll1ng00001')).toBe('Billing');
    expect(textOf(xml, 'node-arch1v300001')).toBe('Archive');
    expect(textOf(xml, 'node-b4ck0ff1c301')).toBe('Back office');
    expect(textOf(xml, 'node-pl4nn1ng0001')).toBe('Plan the season');
    expect(textOf(xml, 'node-n0t3l4b3l001')).toBe('Draft for the 2027 season');
    expect(svg).not.toContain('stroke-dasharray');
  });

  it('follows a rename of the process; the map itself does not change', () => {
    const renamed = withProcesses(document, processesOf(document).map((p) => (p.id === 'process-h1chk1n0a2b3' ? { ...p, name: 'Arrival' } : p)));
    const after = parse(renderMapSvg(renamed, HOTEL_MAP_ID));
    expect(textOf(after, 'node-ch3ck1n00001')).toBe('Arrival');
    const map = (d: ProjectDocument): MapDocument => d.maps!.find((m) => m.id === HOTEL_MAP_ID)!;
    expect(serializeMap(map(renamed))).toBe(serializeMap(map(document)));
  });

  it('draws the link from border to border with an arrowhead into E and its name at the middle', () => {
    const link = xml.querySelector('g[data-map-link]')!;
    expect(link.querySelector('polyline')!.getAttribute('points')).toBe('240,270 320,270');
    expect(link.querySelector('polygon')!.getAttribute('points')!.startsWith('320,270 ')).toBe(true);
    const name = link.querySelector('tspan')!;
    expect(name.textContent).toBe('guest stays');
    expect(Number(name.getAttribute('x'))).toBe(280);
    expect(Math.abs(Number(name.getAttribute('y')) - 270)).toBeLessThan(20);
  });

  it('paper look: palette entries for coloured nodes, white and black for the others', () => {
    expect(rectOf(xml, 'node-c0r3gr0up001')).toMatchObject({ fill: '#BBDEFB', stroke: '#0D4372' });
    expect(rectOf(xml, 'node-arch1v300001')).toMatchObject({ fill: '#C8E6C9', stroke: '#205022' });
    expect(rectOf(xml, 'node-supp0rt00001')).toMatchObject({ fill: '#E0E0E0', stroke: '#424242' });
    expect(rectOf(xml, 'node-ch3ck1n00001')).toMatchObject({ fill: '#FFFFFF', stroke: '#000000' });
    expect(textFill(xml, 'node-ch3ck1n00001')).toBe('#000000');
  });

  it('theme look on a dark canvas: the theme tokens, the palette fill, dark stroke and text', () => {
    const dark = parse(renderMapSvg(document, HOTEL_MAP_ID, { look: 'theme', canvas: 'dark', colors: { fill: '#1E1E1E', stroke: '#DDDDDD', label: '#EEEEEE' } }));
    expect(rectOf(dark, 'node-c0r3gr0up001')).toMatchObject({ fill: '#BBDEFB', stroke: '#64B5F6' });
    expect(textFill(dark, 'node-c0r3gr0up001')).toBe('#0D4372');
    expect(rectOf(dark, 'node-ch3ck1n00001')).toMatchObject({ fill: '#1E1E1E', stroke: '#DDDDDD' });
    expect(textFill(dark, 'node-ch3ck1n00001')).toBe('#EEEEEE');
    const light = parse(renderMapSvg(document, HOTEL_MAP_ID, { look: 'theme', colors: { fill: '#FAFAFA', stroke: '#222222', label: '#111111' } }));
    expect(rectOf(light, 'node-c0r3gr0up001')).toMatchObject({ fill: '#BBDEFB', stroke: '#0D4372' });
  });

  it('an unknown colour token is drawn as absent', () => {
    const values = parse(renderMapSvg(documentOf('values'), HOTEL_MAP_ID));
    expect(rectOf(values, 'node-arch1v300001')).toMatchObject({ fill: '#FFFFFF', stroke: '#000000' });
  });

  it('the viewBox holds every drawn node, and width and height are set', () => {
    const root = xml.documentElement;
    const [x, y, w, h] = root.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
    expect(x <= 40 && y <= 40 && x + w >= 800 && y + h >= 564).toBe(true);
    expect(Number(root.getAttribute('width'))).toBe(w);
    expect(Number(root.getAttribute('height'))).toBe(h);
  });

  it('draws a group name 8 units in from the top-left corner and a label from its corner', () => {
    const group = nodeOf(xml, 'node-m4n4g3m3nt01').querySelector('tspan')!;
    expect(group.getAttribute('x')).toBe('48');
    expect(Number(group.getAttribute('y'))).toBeGreaterThan(48);
    expect(nodeOf(xml, 'node-n0t3l4b3l001').querySelector('tspan')!.getAttribute('x')).toBe('40');
  });

  it('keeps fractions as read (Back office, hand-formatted)', () => {
    const backOffice = parse(renderMapSvg(document, 'map-b4ck0ff1c3x9'));
    expect(rectOf(backOffice, 'node-b1ll1ng00002').x).toBe('80.5');
    expect(textOf(backOffice, 'node-b1ll1ng00002')).toBe('Billing');
  });

  it('matches the golden SVG byte for byte (LILA_UPDATE_GOLDEN=1 rewrites it)', () => {
    if (process.env['LILA_UPDATE_GOLDEN'] === '1') {
      mkdirSync(fileURLToPath(new URL('./golden/', import.meta.url)), { recursive: true });
      writeFileSync(GOLDEN, svg);
    }
    expect(sha(svg)).toBe(sha(readFileSync(GOLDEN, 'utf8')));
  });
});

describe('renderMapSvg on broken references and odd ids', () => {
  it('draws unresolved targets broken, skips the losing copy, the label link, and paints the parent cycle as roots', () => {
    const svg = renderMapSvg(documentOf('broken'), 'map-br0k3nr3fs01');
    const xml = parse(svg);
    expect(textOf(xml, 'node-m1ss1ngpr0c1')).toContain('process-zz9m1ss1ng00');
    expect(textOf(xml, 'node-m1ss1ngpr0c1')).toContain('!');
    expect(rectOf(xml, 'node-m1ss1ngpr0c1')['stroke-dasharray']).not.toBeNull();
    expect(textOf(xml, 'node-m1ss1ngm4p01')).toContain('map-n3w3rf0rm4t1');
    expect(rectOf(xml, 'node-m1ss1ngm4p01')['stroke-dasharray']).not.toBeNull();
    expect(svg).not.toContain('Repeated id');
    expect(xml.querySelectorAll('g[data-map-link]')).toHaveLength(0);
    expect([...xml.querySelectorAll('g[data-map-node]')].map((g) => g.getAttribute('data-map-node'))).toEqual([
      'node-m1ss1ngpr0c1', 'node-m1ss1ngm4p01', 'node-gr0upa000001', 'node-ch1ld0000001', 'node-gr0upb000001', 'node-l4b3l0000001', 'node-s3lfc1rcl001',
    ]);
    // A self-target resolves: the node is not broken.
    expect(rectOf(xml, 'node-s3lfc1rcl001')['stroke-dasharray']).toBeNull();
  });

  it('ids named like Object.prototype members', () => {
    const document = documentOf('ids');
    const xml = parse(renderMapSvg(document, 'constructor'));
    expect(xml.querySelectorAll('g[data-map-node]')).toHaveLength(1);
    expect(textOf(xml, 'constructor')).toContain('constructor');
    expect(rectOf(xml, 'constructor')['stroke-dasharray']).not.toBeNull();
    for (const id of ['toString', '__proto__', 'Hotel', 'map-0utofb0unds1']) {
      expect(() => renderMapSvg(document, id)).toThrow(MapError);
      try {
        renderMapSvg(document, id);
      } catch (error) {
        expect((error as MapError).code).toBe('LILA-NO-MAP');
      }
    }
  });

  it('escapes names and ids', () => {
    const document = documentOf();
    const map = document.maps!.find((m) => m.id === HOTEL_MAP_ID)!;
    const nodes = map.nodes.map((n) => ('id' in n && n.id === 'node-pl4nn1ng0001' ? { ...(n as MapNode), name: '<b>&"x"' } : n));
    const svg = renderMapSvg(withMaps(document, [{ ...map, nodes }, ...document.maps!.filter((m) => m !== map)]), HOTEL_MAP_ID);
    expect(svg).toContain('&lt;b&gt;&amp;&quot;x&quot;');
    expect(svg).not.toContain('<b>');
    expect(textOf(parse(svg), 'node-pl4nn1ng0001')).toBe('<b>&"x"');
  });
});

describe('renderMapSvg on object nodes (RM-07 § 3, #1155)', () => {
  const document = mapKindsHotel();
  const svg = renderMapSvg(document, APPLICATIONS_MAP_ID);
  const xml = parse(svg);
  const linesOf = (of: Document, id: string): [string | null, string | null, string | null, string | null][] =>
    [...nodeOf(of, id).querySelectorAll('text')].map((t) => [t.getAttribute('font-size'), t.getAttribute('text-anchor'), t.querySelector('tspan')!.getAttribute('x'), t.textContent]);
  const objectMap = (...nodes: Partial<MapNode>[]): MapDocument => ({
    formatVersion: 1, id: 'map-a', name: 'A', revision: 1, links: [],
    nodes: nodes.map((node, i) => ({ id: `node-${i}`, kind: 'object', x: i * 200, y: 0, width: 180, height: 72, ...node }) as MapNode),
  });
  const system = (object: string): MapNode['target'] => ({ type: 'system', object });

  it('matches the golden SVG of the application map (LILA_UPDATE_GOLDEN=1 rewrites it)', () => {
    if (process.env.LILA_UPDATE_GOLDEN === '1') writeFileSync(APPLICATIONS_GOLDEN, svg);
    expect(svg).toBe(readFileSync(APPLICATIONS_GOLDEN, 'utf8'));
    expect(svg).toContain('viewBox="-20 -20 780 272"');
  });

  it('draws the box of a process node with a type line, none on a placeholder', () => {
    expect(rectOf(xml, 'node-pms000000001')).toMatchObject({ x: '270', y: '44', width: '180', height: '72', 'stroke-dasharray': null });
    expect(linesOf(xml, 'node-pms000000001')).toEqual([['10', null, '278', 'System'], ['12', 'middle', '360', 'Property system']]);
    expect(linesOf(xml, 'node-pay000000001')).toEqual([['10', null, '568', 'System'], ['12', 'middle', '650', 'Payment gateway']]);
    expect(linesOf(xml, 'node-l0yalty00001').map((l) => l[0])).toEqual(['12']);
    expect(textOf(xml, 'node-l0yalty00001').replaceAll(/\s+/g, ' ')).toBe('Loyalty app (not chosen yet)');
  });

  it('says the type in the language of `locale`', () => {
    const es = parse(renderMapSvg(document, APPLICATIONS_MAP_ID, { locale: 'es' }));
    expect(linesOf(es, 'node-pms000000001')[0]![3]).toBe('Sistema');
    expect(linesOf(parse(renderMapSvg(document, DOCUMENTS_MAP_ID)), 'node-r3g000000001')[0]![3]).toBe('Document');
    expect(linesOf(parse(renderMapSvg(document, DOCUMENTS_MAP_ID, { locale: 'es' })), 'node-r3g000000001')[0]![3]).toBe('Documento');
  });

  it('has the type line from 56 high; the name stays where a process node has it', () => {
    const target = system('system-h0pms00000a1');
    const name = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen';
    const map = objectMap({ target, height: 55 }, { target, height: 56 }, { target, height: 56, name }, { kind: 'process', height: 56, name });
    const of = parse(renderMapSvg(mapKindsHotel([map]), 'map-a'));
    expect(linesOf(of, 'node-0').map((l) => l[3])).toEqual(['Property system']);
    expect(linesOf(of, 'node-1').map((l) => l[3])).toEqual(['System', 'Property system']);
    const nameAt = (id: string): (string | null)[] => [...[...nodeOf(of, id).querySelectorAll('text')].at(-1)!.querySelectorAll('tspan')].map((t) => t.getAttribute('y'));
    expect(nameAt('node-2').length).toBeGreaterThan(2);
    expect(nameAt('node-2')).toEqual(nameAt('node-3'));
  });

  it('draws an unresolved target broken, and another type as a plain box that never reads the object', () => {
    const role = INSIGHTS_CATALOG.find((o) => o.type === 'role')!;
    const target = { type: 'role', object: role.id };
    const map = objectMap({ target: system('system-h0gh0st0000x') }, { target }, { target, name: 'Desk' }, { target: system('constructor') });
    const of = parse(renderMapSvg(mapKindsHotel([map]), 'map-a'));
    expect(rectOf(of, 'node-0')['stroke-dasharray']).toBe('6 4');
    expect(textOf(of, 'node-0')).toBe('System ! system-h0gh0st0000x');
    expect(rectOf(of, 'node-1')['stroke-dasharray']).toBeNull();
    expect(textOf(of, 'node-1')).toBe(role.id);
    expect(textOf(of, 'node-2')).toBe('Desk');
    expect(of.documentElement.textContent).not.toContain(role.name);
    expect(textOf(of, 'node-3')).toBe('System ! constructor');
  });

  it('escapes a name', () => {
    const escaped = renderMapSvg(mapKindsHotel([objectMap({ name: '=<script>&"' })]), 'map-a');
    expect(escaped).not.toContain('<script>');
    expect(textOf(parse(escaped), 'node-0')).toBe('=<script>&"');
  });

  it('prints no id and no name of a person, in the picture and in the text (§ 19)', async () => {
    const map = objectMap(
      { target: { type: 'person', object: BEN_CARTER } },
      { target: system('person-ben-carter') },
      { target: system('person-ben-carter'), name: 'My box' },
      { kind: 'process', target: { process: 'person-ana' } },
      // A `person` target whose id has no prefix and names no loaded object.
      { target: { type: 'person', object: 'ana-lopez' } },
    );
    const leaky = withMaps(await leakyHotelRepository(), [map]);
    const persons = leaky.catalog!.filter((o) => o.type === 'person');
    expect(persons.length).toBeGreaterThan(0);
    for (const [locale, label] of [['en', 'a person (name left out)'], ['es', 'una persona (nombre omitido)']] as const) {
      const picture = renderMapSvg(leaky, 'map-a', { locale });
      const outline = mapOutline(leaky, 'map-a', { locale });
      for (const text of [picture, JSON.stringify(outline)]) {
        for (const secret of [BEN_CARTER, 'person-ben-carter', 'ana-lopez', ...persons.map((p) => p.name)]) expect(text).not.toContain(secret);
      }
      const of = parse(picture);
      expect(textOf(of, 'node-0').replaceAll(/\s+/g, ' ')).toBe(label);
      expect(textOf(of, 'node-1').replaceAll(/\s+/g, ' ')).toBe(`${locale === 'en' ? 'System' : 'Sistema'} ! ${label}`);
      expect(textOf(of, 'node-2')).toBe(`${locale === 'en' ? 'System' : 'Sistema'} ! My box`);
      expect(outline.slice(0, 3)).toEqual([
        { kind: 'object', id: 'node-0', name: label, target: { type: 'person', id: label, resolved: false } },
        { kind: 'object', id: 'node-1', name: label, target: { type: 'system', id: label, resolved: false } },
        { kind: 'object', id: 'node-2', name: 'My box', target: { type: 'system', id: label, resolved: false } },
      ]);
      // A process node is drawn and listed as before.
      expect(textOf(of, 'node-3')).toBe('! person-ana');
      expect(outline[3]).toMatchObject({ name: 'person-ana', target: { id: 'person-ana' } });
      expect(outline[4]).toEqual({ kind: 'object', id: 'node-4', name: label, target: { type: 'person', id: label, resolved: false } });
    }
  });
});

describe('renderMapSvg with the relations (RM-07 §§ 4.2–4.5, #1160)', () => {
  const lines = (of: Document): Element[] => [...of.querySelectorAll('g[data-map-relation]')];
  const attributes = (g: Element): (string | null)[] => ['data-map-relation', 'data-from', 'data-to', 'data-both'].map((a) => g.getAttribute(a));
  const path = (g: Element): string | null => g.querySelector('polyline[stroke-dasharray]')!.getAttribute('points');
  const heads = (g: Element): number => g.querySelectorAll('polygon, polyline:not([stroke-dasharray])').length;
  const words = (g: Element): [string | null, string | null, string | null][] =>
    [...g.querySelectorAll('text')].map((t) => [t.textContent, t.querySelector('tspan')!.getAttribute('x'), t.getAttribute('text-anchor')]);
  const boxLines = (of: Document, id: string): string[] => [...nodeOf(of, id).querySelectorAll('text')].map((t) => t.textContent!);
  const withRelations = async (document: ProjectDocument, mapId: string, options: Parameters<typeof renderMapSvg>[2] = {}): Promise<string> => {
    const { index } = await usageOfReadable(document);
    return renderMapSvg(document, mapId, { relations: mapRelations(document, mapId, index, options.rows ? { rows: options.rows } : {}), ...options });
  };

  it('matches the golden SVG of the application map (LILA_UPDATE_GOLDEN=1 rewrites it)', async () => {
    const svg = await withRelations(mapKindsHotel(), APPLICATIONS_MAP_ID);
    if (process.env.LILA_UPDATE_GOLDEN === '1') writeFileSync(RELATIONS_GOLDEN, svg);
    expect(svg).toBe(readFileSync(RELATIONS_GOLDEN, 'utf8'));
  });

  it('draws `depends-on` dashed with a filled head and `uses` dotted with an open one, above the nodes', async () => {
    const of = parse(await withRelations(mapKindsHotel(), APPLICATIONS_MAP_ID));
    expect(lines(of).map(attributes)).toEqual([
      ['depends-on', 'node-pms000000001', 'node-pay000000001', null],
      ['uses', 'node-ch3ck1n00001', 'node-pms000000001', null],
    ]);
    const [depends, uses] = lines(of) as [Element, Element];
    expect(depends.querySelector('polyline')!.getAttribute('stroke-dasharray')).toBe('8 4');
    expect(depends.querySelector('polygon')!.getAttribute('points')!.startsWith('560,80 ')).toBe(true);
    expect(uses.querySelector('polyline')!.getAttribute('stroke-dasharray')).toBe('2 4');
    expect(uses.querySelector('polygon')).toBeNull();
    const [, open] = [...uses.querySelectorAll('polyline')];
    expect([open!.getAttribute('fill'), open!.getAttribute('points')]).toEqual(['none', '260,84 270,80 260,76']);
    expect([...of.documentElement.children].map((e) => e.getAttribute('data-map-node') ?? e.getAttribute('data-map-relation') ?? e.tagName).slice(-3)).toEqual(['node-l0yalty00001', 'depends-on', 'uses']);
  });

  it('says on each object box how many processes use it, at the bottom, and nothing on a placeholder', async () => {
    const document = mapKindsHotel();
    const of = parse(await withRelations(document, APPLICATIONS_MAP_ID));
    expect(boxLines(of, 'node-pms000000001')).toEqual(['System', 'Property system', 'Used by 1 process']);
    expect(boxLines(of, 'node-pay000000001')).toEqual(['System', 'Payment gateway', 'Used by no process']);
    expect(textOf(of, 'node-l0yalty00001')).not.toMatch(/Used/);
    const bottom = [...nodeOf(of, 'node-pms000000001').querySelectorAll('text')].at(-1)!;
    expect([bottom.getAttribute('font-size'), bottom.getAttribute('text-anchor'), bottom.querySelector('tspan')!.getAttribute('x'), bottom.querySelector('tspan')!.getAttribute('y')]).toEqual(['10', null, '278', '105']);
    const es = parse(await withRelations(document, APPLICATIONS_MAP_ID, { locale: 'es' }));
    expect(boxLines(es, 'node-pms000000001')[2]).toBe('Lo usa 1 proceso');
    expect(boxLines(es, 'node-pay000000001')[2]).toBe('No lo usa ningún proceso');
  });

  it('two processes, and a minimum when a process cannot be read, also for 0', async () => {
    const document = mapKindsHotel();
    const relations = mapRelations(document, APPLICATIONS_MAP_ID, await usageIndex(document));
    const key = `system/system-h0pms00000a1`;
    const two: MapRelations = { ...relations, processes: new Map(relations.processes).set(key, ['a', 'b'].map((slug) => ({ slug, relations: ['systemRef'] }))) };
    const said = (result: MapRelations, locale: 'en' | 'es', node = 'node-pms000000001'): string =>
      boxLines(parse(renderMapSvg(document, APPLICATIONS_MAP_ID, { relations: result, locale })), node).at(-1)!;
    expect([said(two, 'en'), said(two, 'es')]).toEqual(['Used by 2 processes', 'Lo usan 2 procesos']);
    const partial = { ...two, partial: true };
    expect([said(partial, 'en'), said(partial, 'es')]).toEqual(['Used by at least 2 processes', 'Lo usan al menos 2 procesos']);
    expect([said(partial, 'en', 'node-pay000000001'), said(partial, 'es', 'node-pay000000001')]).toEqual(['Used by at least 0 processes', 'Lo usan al menos 0 procesos']);
    const one = { ...relations, partial: true };
    expect([said(one, 'en'), said(one, 'es')]).toEqual(['Used by at least 1 process', 'Lo usa al menos 1 proceso']);
  });

  /** A row with labels and to itself, its facts in the field `facts` of a system. */
  const ROWS: Record<string, MapRelationRow> = {
    ...MAP_RELATIONS,
    links: { ...MAP_RELATIONS['depends-on']!, source: { field: { system: (object) => (object['facts'] ?? []) as MapRelationFact[] } }, self: true },
  };
  const facts = (to: string, ...labels: string[]): MapRelationFact[] => labels.map((label) => ({ type: 'system', id: to, label }));
  const withSystems = (a: Record<string, unknown>, b: Record<string, unknown>, ...nodes: Partial<MapNode>[]): ProjectDocument => {
    const hotel = mapKindsHotel([{
      formatVersion: 1, id: 'map-a', name: 'A', revision: 1, links: [],
      nodes: nodes.map((node, i) => ({ id: `node-${i}`, kind: 'object', x: i * 400, y: 0, width: 100, height: 60, target: { type: 'system', object: `system-${'ab'[i]}` }, ...node }) as MapNode),
    }]);
    return { ...hotel, catalog: [...hotel.catalog!, { type: 'system', id: 'system-a', name: 'A', revision: 1, ...a }, { type: 'system', id: 'system-b', name: 'B', revision: 1, ...b }] };
  };

  it('both directions are one line with two heads and each its labels; one head when one is left out', async () => {
    const document = withSystems({ facts: facts('system-b', 'a', 'b', 'c', 'd', 'e', 'f', 'g') }, { facts: facts('system-a', '<back> & "forth"') }, {}, {});
    const svg = await withRelations(document, 'map-a', { rows: ROWS });
    expect(svg).not.toContain('<back>');
    const [line, ...rest] = lines(parse(svg));
    expect(rest).toEqual([]);
    expect(attributes(line!)).toEqual(['links', 'node-0', 'node-1', 'true']);
    expect([path(line!), heads(line!)]).toEqual(['100,30 400,30', 2]);
    expect(words(line!)).toEqual([['a, b, c, d, e +2', '200', 'middle'], ['<back> & "forth"', '300', 'middle']]);
    const relations = mapRelations(document, 'map-a', { uses: {} }, { rows: ROWS });
    const alone = lines(parse(renderMapSvg(document, 'map-a', { relations: { ...relations, relations: relations.relations.slice(0, 1), notListed: 1 }, rows: ROWS })));
    expect([attributes(alone[0]!), heads(alone[0]!)]).toEqual([['links', 'node-0', 'node-1', null], 1]);
  });

  it('moves a further row 8 units, to the right as seen from the first node, also with two heads', async () => {
    const both = { dependsOnRefs: ['system-b'], facts: facts('system-b', 'x') };
    const back = { dependsOnRefs: ['system-a'], facts: facts('system-a', 'y') };
    // Eastwards from the first node: right is down.
    const east = lines(parse(await withRelations(withSystems(both, back, {}, {}), 'map-a', { rows: ROWS })));
    expect(east.map((g) => [...attributes(g), path(g), heads(g)])).toEqual([
      ['depends-on', 'node-0', 'node-1', 'true', '100,30 400,30', 2],
      ['links', 'node-0', 'node-1', 'true', '100,38 400,38', 2],
    ]);
    // The same when only the second node has the relations: seen from the first, not from `from`.
    const west = lines(parse(await withRelations(withSystems({}, back, {}, {}), 'map-a', { rows: ROWS })));
    expect(west.map((g) => [attributes(g)[0], path(g)])).toEqual([['depends-on', '400,30 100,30'], ['links', '400,38 100,38']]);
  });

  it('a thing related to itself is a loop at the right edge, 16 out, its label to the right', async () => {
    const document = withSystems({ facts: facts('system-a', 'manager') }, {}, {});
    const svg = await withRelations(document, 'map-a', { rows: ROWS });
    const [loop] = lines(parse(svg));
    expect(attributes(loop!)).toEqual(['links', 'node-0', 'node-0', null]);
    expect(path(loop!)).toBe('100,20 116,20 116,40 100,40');
    expect(loop!.querySelector('polygon')!.getAttribute('points')!.startsWith('100,40 ')).toBe(true);
    expect(words(loop!)).toEqual([['manager', '120', null]]);
    const [x, , width] = parse(svg).documentElement.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number];
    expect(x + width).toBeGreaterThan(160);
  });

  it('boxes that overlap have no line', async () => {
    const document = withSystems({ dependsOnRefs: ['system-b'] }, {}, {}, { x: 10 });
    expect(await withRelations(document, 'map-a')).not.toContain('data-map-relation');
  });

  it('over the limit: 4,000 lines and, below the last box and inside the viewBox, the sentence', () => {
    const nodes = Array.from({ length: 2000 }, (_, i): MapNode => ({
      id: `node-${i}`, kind: 'object', x: (i % 50) * 200, y: Math.floor(i / 50) * 100, width: 180, height: 72,
      target: { type: 'system', object: i < 1000 ? 'system-a' : 'system-b' },
    }));
    const hotel = mapKindsHotel([{ formatVersion: 1, id: 'map-a', name: 'A', revision: 1, links: [], nodes }]);
    const document = { ...hotel, catalog: [...hotel.catalog!, { type: 'system', id: 'system-a', name: 'A', revision: 1, dependsOnRefs: ['system-b'] }, { type: 'system', id: 'system-b', name: 'B', revision: 1 }] };
    const relations = mapRelations(document, 'map-a', { uses: {} });
    for (const [locale, sentence] of [['en', '996000 relations are left out (limit 4,000).'], ['es', '996000 relaciones quedan fuera (límite 4000).']] as const) {
      const svg = renderMapSvg(document, 'map-a', { relations, locale });
      expect(svg.split('<g data-map-relation=').length - 1).toBe(4000);
      const text = svg.slice(svg.lastIndexOf('<text'));
      expect(text).toContain(sentence);
      const [x, y, width, height] = /viewBox="([^"]*)"/.exec(svg)![1]!.split(' ').map(Number) as [number, number, number, number];
      const at = [Number(/<tspan x="([^"]*)"/.exec(text)![1]), Number(/ y="([^"]*)"/.exec(text)![1])] as const;
      expect(at[0] >= x && at[0] + 200 <= x + width).toBe(true);
      // The last box ends at 39 × 100 + 72.
      expect(at[1] - 12 > 3972 && at[1] < y + height).toBe(true);
    }
  });

  it('without the relations, or with nothing to say, the bytes are those of before (§ 18)', async () => {
    const document = documentOf();
    const { index } = await usageOfReadable(document);
    expect(renderMapSvg(document, HOTEL_MAP_ID, { relations: mapRelations(document, HOTEL_MAP_ID, index) })).toBe(readFileSync(GOLDEN, 'utf8'));
    expect(renderMapSvg(mapKindsHotel(), APPLICATIONS_MAP_ID, {})).toBe(readFileSync(APPLICATIONS_GOLDEN, 'utf8'));
  });
});

describe('renderMapSvg time bounds', () => {
  const base = documentOf();
  const render = (map: MapDocument): { svg: string; ms: number } => {
    const started = performance.now();
    const svg = renderMapSvg(withMaps(base, [map]), map.id);
    return { svg, ms: performance.now() - started };
  };
  const mapOf = (nodes: MapNode[], links: MapLink[] = []): MapDocument => ({ formatVersion: 1, id: 'map-b0unds000001', name: 'Bounds', revision: 1, nodes, links });

  it('a 500-node grid renders in under 1 s', () => {
    const nodes: MapNode[] = Array.from({ length: 500 }, (_, i) => ({
      id: `node-g${i}`,
      kind: 'process',
      name: `Process number ${i} of the grid`,
      x: (i % 25) * 200,
      y: Math.floor(i / 25) * 100,
      width: 160,
      height: 60,
      ...(i % 3 === 0 ? { target: { process: 'process-h1chk1n0a2b3' } } : {}),
    }));
    const links: MapLink[] = Array.from({ length: 499 }, (_, i) => ({ id: `link-g${i}`, kind: 'flow', from: `node-g${i}`, to: `node-g${i + 1}`, name: 'next' }));
    const { svg, ms } = render(mapOf(nodes, links));
    expect(ms).toBeLessThan(1000);
    parse(svg);
  });

  it('2,000 nodes and 4,000 links with long names, inside 2 MiB, render in under 5 s', () => {
    const name = `${'word '.repeat(80)}${'x'.repeat(200)}`; // ~600 characters each
    const nodes: MapNode[] = Array.from({ length: MAP_NODES }, (_, i) => ({
      id: `node-b${i}`,
      kind: i % 10 === 0 ? 'group' : 'process',
      name,
      x: (i % 50) * 200,
      y: Math.floor(i / 50) * 100,
      width: 160,
      height: 60,
      ...(i % 10 === 0 || i === 1 ? {} : { parent: `node-b${i - (i % 10)}` }),
    }));
    const links: MapLink[] = Array.from({ length: MAP_LINKS }, (_, i) => ({
      id: `link-b${i}`,
      kind: 'flow',
      from: `node-b${i % MAP_NODES}`,
      to: `node-b${(i * 7 + 3) % MAP_NODES}`,
      name: 'feeds',
      waypoints: [{ x: -500, y: i }],
    }));
    const { ms } = render(mapOf(nodes, links));
    expect(ms).toBeLessThan(5000);
  });

  it('a name of thousands of lines keeps every line, one under the other (#1186)', () => {
    const words = Array.from({ length: 2001 }, (_, i) => `w${i}`);
    const { svg } = render(mapOf([{ id: 'node-l1nes0000001', kind: 'process', name: words.join(' '), x: 0, y: 0, width: 1, height: 60 }]));
    // Each word is wider than the box, so it is cut: the lines are its characters.
    const lines = [...svg.matchAll(/<tspan x="[^"]*" y="([^"]*)">([^<]*)<\/tspan>/g)];
    expect(lines.map((line) => line[2]).join('')).toBe(words.join(''));
    lines.forEach((line, i) => expect(Number(line[1]) - Number(lines[0]![1]), `line ${i}`).toBeCloseTo(i * 14.4, 1));
  });

  it('one name of 2 million characters, in a narrow box and in the widest one, renders in under 5 s', () => {
    for (const [word, width] of [['i'.repeat(2_000_000), 1_000_000], ['m'.repeat(2_000_000), 1], [`${'ab '.repeat(660_000)}`, 1_000_000]] as const) {
      const { ms } = render(mapOf([{ id: 'node-l0ng00000001', kind: 'process', name: word, x: 0, y: 0, width, height: 60 }]));
      expect(ms, `${word.slice(0, 3)} in ${width}`).toBeLessThan(5000);
    }
  }, 20_000); // three drawings of up to 5 s each: vitest's own 5 s are for the whole test (#1186)
});

/** `wrapText` as it was before #783 made it linear: the reference it must still agree with. */
function charWidth(ch: string): number {
  if (/[ilj.,:;'|!()[\]{} ]/.test(ch)) return 0.3;
  if (/[mwMW@]/.test(ch)) return 0.85;
  if (/[A-Z0-9#%&]/.test(ch)) return 0.65;
  return 0.53;
}
function textWidth(text: string, size: number): number {
  let width = 0;
  for (const ch of text) width += charWidth(ch);
  return width * size;
}
function wrapTextBefore(text: string, max: number, size: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter((w) => w !== '')) {
      const candidate = line === '' ? word : `${line} ${word}`;
      if (textWidth(candidate, size) <= max || line === '' && textWidth(word, size) <= max) {
        line = candidate;
        continue;
      }
      if (line !== '') lines.push(line);
      line = '';
      let rest = word;
      while (textWidth(rest, size) > max && rest.length > 1) {
        let cut = 1;
        while (cut < rest.length && textWidth(rest.slice(0, cut + 1), size) <= max) cut++;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    if (line !== '') lines.push(line);
  }
  return lines;
}

describe('wrapText, made linear, wraps exactly as before', () => {
  it('gives every character the advance it had (#1186)', () => {
    for (let code = 0; code <= 0x17f; code++) {
      const ch = String.fromCharCode(code);
      expect(measured(ch, 1), `U+${code.toString(16)}`).toBe(charWidth(ch));
    }
    expect(measured('😀', 1)).toBe(charWidth('😀'));
  });

  it('agrees with the previous implementation on 20,000 random texts', () => {
    // A fixed linear congruential generator: the same texts on every run.
    let seed = 783;
    const random = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
    const alphabet = ['a', 'i', 'm', 'W', 'Q', '0', '.', ' ', ' ', ' ', '\n', '\r\n', '\t', 'é', '😀', '\uD83D', '\uDE00', 'ñ', '&', '@'];
    for (let run = 0; run < 20_000; run++) {
      const length = Math.floor(random() * 60);
      let text = '';
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(random() * alphabet.length)];
      const size = [11, 12, 13.5][run % 3]!;
      const max = Math.max(random() * 120, size);
      expect(wrapText(text, max, size), JSON.stringify([text, max, size])).toEqual(wrapTextBefore(text, max, size));
    }
  });
});

describe('mapRelationLines (#1167)', () => {
  it('are the lines `renderMapSvg` draws, in its order and colours', async () => {
    const hotel = mapKindsHotel();
    const map = hotel.maps!.find((m) => m.id === APPLICATIONS_MAP_ID)!;
    const relations = mapRelations(hotel, map.id, await usageIndex(hotel));
    const options = { look: 'theme', colors: { fill: '#111111', stroke: '#222222', label: '#333333' } } as const;
    const lines = mapRelationLines(relations.relations, mapGeometry(map).nodes, options);
    expect(lines).toHaveLength(2);
    expect(renderMapSvg(hotel, map.id, { ...options, relations })).toContain(lines.join(''));
  });
});
